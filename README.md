# Biblioteca Inteligente de Exercícios

Aplicação **mobile-first** e **PWA instalável** para importação, classificação por IA (Gemini), validação humana e montagem de fichas de treino a partir de pastas do Google Drive, **sem que o usuário final precise abrir o Google Drive** e projetada para operar com **custo zero**.

---

## 1. Arquitetura e Fluxo de Acesso

- **Backend (`Express` + `SQLite`)**:
  - **Configuração Mínima (`server/config.ts`)**: somente as credenciais são segredos. Todas as demais variáveis possuem valores padrão validados via `zod`; se `MEDIA_SIGNING_SECRET` estiver ausente ou for fraco (< 32 caracteres), um segredo aleatório de 32 bytes é gerado em memória automaticamente.
  - Autenticação centralizada com o Google Drive no servidor por **dois modos** somente leitura: **Conta de Serviço** (`GOOGLE_SERVICE_ACCOUNT_JSON_B64`, escopo `drive.readonly`, rejeitando vazio/`e30=`) ou, alternativamente, **Chave de API** (`GOOGLE_API_KEY`) para pastas compartilhadas como "qualquer pessoa com o link". Nenhuma chave ou token do Google Drive trafega pelo navegador e `key=` é removida de mensagens de erro e logs.
  - **Custo Zero de Armazenamento**: nenhum bucket pago (Cloud Storage, Firebase Storage, S3) é utilizado. Os vídeos e imagens permanecem exclusivamente no Google Drive.
  - Migrações versionadas (`PRAGMA user_version`) em `server/db/migrations.ts`, armazenando o banco SQLite, backups automáticos (`DATA_DIR/backups/latest-backup.json`) e caches em `DATA_DIR` (`/tmp/data` por padrão, com fallback para `./data`).
  - Sincronização incremental em segundo plano (`server/drive/sync.ts`) com detecção por `md5Checksum`, `modifiedTime` e `public_link` (permissões `anyone`), lotes de 200 itens por transação, normalização de nomes (`server/drive/naming.ts`), sugestão inicial de categoria pela subpasta, marcação de duplicatas (`duplicate_of`, ocultas por padrão com filtro `"Mostrar duplicadas"`) e marcação não destrutiva de ausentes (`availability = 'removido'`).
  - Classificação biomecânica real via `@google/genai` (`GEMINI_MODEL`) com `CLASSIFY_WITH_IMAGE="auto"` (padrão): arquivos com nome descritivo (ex.: GIFs) usam apenas o nome limpo e a subpasta (traduzindo termos em inglês para PT-BR e preservando `original_filename`); arquivos com nome genérico (ex.: `Treinos (528).mp4`) enviam um único quadro de 480 px (nunca o vídeo inteiro). Fila concorrente limitada e tratamento gracioso de cota (itens restantes permanecem em `Aguardando identificação` sem gerar erro 500).
- **Modos de Mídia (`MEDIA_MODE`)**:
  - `auto` (padrão): quando a Conta de Serviço está ativa, prefere `proxy` com cache LRU e `Range`; quando em modo `api_key` com arquivos públicos (`public_link = 1`), usa `embed` para MP4 (`<iframe>`) e `proxy` (`<img>`) para GIFs animados (respeitando `prefers-reduced-motion`).
  - `proxy`: o servidor transmite por `/api/media/:fileId` com suporte a `HTTP Range` e cache LRU em disco limitado por `MEDIA_CACHE_MB` (padrão `200` MB).
  - `embed`: nenhum byte de vídeo passa pelo servidor (`<iframe src="https://drive.google.com/file/d/{ID}/preview">` e miniaturas `https://drive.google.com/thumbnail?id={ID}&sz=w480`), ideal para pastas com link público.
- **Segurança de Rotas e Mídia**:
  - Todas as rotas `/api/*` exigem **Firebase ID Token** (`Authorization: Bearer <idToken>`) validado no servidor via `firebase-admin`.
  - **Escolha para `/api/media/:fileId` e `/api/thumb/:fileId`:** Como elementos nativos `<video src>` e `<img src>` não enviam cabeçalhos `Authorization` e iframes de preview podem bloquear cookies de terceiros, o backend emite parâmetros assinados por **HMAC-SHA256 de curta duração** (`GET /api/auth/media-signature` → `?uid=...&exp=...&sig=...`).
- **Backup de Dados do Usuário (Validações, Edições e Treinos)**:
  - O catálogo de exercícios é reconstruído pela sincronização do Drive; validações, edições manuais e fichas são salvas automaticamente em `DATA_DIR/backups/latest-backup.json` e podem ser exportadas/importadas via **Exportar JSON** e **Importar backup** na aba **Fontes**.

---

## 2. Configuração Única da Conta de Serviço (Google Drive)

1. No **Google Cloud Console**, no mesmo projeto (`gen-lang-client-0334744481`), ative a **Google Drive API**.
2. Em **IAM e administrador → Contas de serviço**, crie uma conta (ex.: `biblioteca-exercicios`) e gere uma **chave JSON**.
3. Converta o JSON para base64 sem quebras de linha:
   ```bash
   base64 -w0 chave.json
   ```
4. No Google Drive, abra a pasta desejada (padrão: `1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX`), clique em **Compartilhar** e adicione o e-mail da conta de serviço (`...@...iam.gserviceaccount.com`) como **Leitor**.

---

## 3. Variáveis de Ambiente

Consulte `.env.example` (somente as credenciais são obrigatórias; todo o restante possui padrão em `server/config.ts`):

- `GOOGLE_SERVICE_ACCOUNT_JSON_B64`: Conteúdo da chave JSON da Conta de Serviço em Base64 (modo prioritário).
- `GOOGLE_API_KEY`: Chave da Google Drive API usada no servidor quando `GOOGLE_SERVICE_ACCOUNT_JSON_B64` não está configurado (para pastas com link aberto).
- `GEMINI_API_KEY`: Chave da API Gemini.
- `DRIVE_DEFAULT_FOLDER_ID`: Opcional — ID padrão da pasta do Google Drive (`1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX`).
- `MEDIA_MODE`: Opcional — `auto` (padrão), `proxy` ou `embed`.
- `MEDIA_CACHE_MB`: Opcional — Limite em MB do cache LRU em disco para mídias em modo proxy (padrão `200`).
- `GEMINI_MODEL`: Opcional — Modelo Gemini utilizado no servidor (padrão `gemini-4-hydrogen`).
- `CLASSIFY_WITH_IMAGE`: Opcional — `auto` (padrão, envia quadro só para nomes genéricos), `true` ou `false`.
- `FIREBASE_PROJECT_ID`: Opcional — ID do projeto Firebase (padrão lido de `firebase-applet-config.json`).
- `DATA_DIR`: Opcional — Diretório para SQLite, backups e cache (padrão `/tmp/data`, fallback `./data`).
- `MEDIA_SIGNING_SECRET`: Opcional — Aceito somente se tiver 32+ caracteres; caso contrário, um segredo aleatório é gerado em memória.

---

## 4. Hospedagem Gratuita e Limites

- **Opção gratuita recomendada**: **Render (Web Service Free)** ou **Koyeb / Fly.io (plano gratuito)** com `MEDIA_MODE=auto` ou `MEDIA_MODE=embed` para manter o tráfego de saída (egress) próximo de zero.
- **Limites típicos do plano gratuito**:
  - **Hibernação (sleep)**: instâncias gratuitas hibernam após ~15 minutos sem uso; a primeira abertura pode levar de 30 a 50 segundos para acordar o servidor.
  - **Memória e CPU**: ~512 MB de RAM (por isso o stream usa `pipe` direto e cache LRU limitado por `MEDIA_CACHE_MB`).
  - **Disco temporário**: se o provedor não montar volume persistente em `DATA_DIR`, utilize **Exportar JSON** na aba **Fontes** para guardar validações e treinos e restaurá-los com **Importar backup** após reinicializações.

---

## 5. Comandos e Verificação

```bash
# Instalar dependências
npm install

# Rodar testes unitários (extractFolderId, sync incremental, proxy Range, cota 429, backup JSON)
npm test

# Validar tipagem estrita (strict: true) e build de produção
npm run build

# Iniciar servidor (porta 3000)
npm run dev
```
