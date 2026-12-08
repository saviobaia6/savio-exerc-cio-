# Biblioteca Inteligente de Exercícios

Aplicação **mobile-first** e **PWA instalável** para importação, classificação por IA (Gemini), validação humana e montagem de fichas de treino a partir de pastas do Google Drive, **sem que o usuário final precise abrir o Google Drive**.

---

## 1. Arquitetura e Fluxo de Acesso

- **Backend (`Express` + `SQLite`)**:
  - Autenticação centralizada com o Google Drive via **Conta de Serviço** (`GOOGLE_SERVICE_ACCOUNT_JSON_B64`, escopo estritamente somente leitura `https://www.googleapis.com/auth/drive.readonly`). Nenhum token do Google Drive trafega pelo navegador.
  - Migrações versionadas (`PRAGMA user_version`) em `server/db/migrations.ts`, armazenando o banco SQLite e caches de miniaturas/mídia em `DATA_DIR`.
  - Sincronização incremental em segundo plano (`server/drive/sync.ts`) com detecção por `md5Checksum` e `modifiedTime`, lotes de 200 itens por transação, atualização de progresso em `sync_runs` e marcação não destrutiva de ausentes (`availability = 'removido'`).
  - Classificação biomecânica real via `@google/genai` (`GEMINI_MODEL`) com fila de até 3 chamadas simultâneas e destaque de baixa confiança (`< 0.6`).
- **Segurança de Rotas e Mídia**:
  - Todas as rotas `/api/*` exigem **Firebase ID Token** (`Authorization: Bearer <idToken>`) validado no servidor via `firebase-admin`.
  - **Escolha para `/api/media/:fileId` e `/api/thumb/:fileId`:** Como elementos nativos `<video src>` e `<img src>` não enviam cabeçalhos `Authorization` e iframes de preview podem bloquear cookies de terceiros, o backend emite parâmetros assinados por **HMAC-SHA256 de curta duração** (`GET /api/auth/media-signature` → `?uid=...&exp=...&sig=...`), garantindo reprodução com suporte completo a `HTTP Range` (avançar/retroceder no celular) sem expor rotas abertas.
- **Front-end Mobile-First & PWA**:
  - Interface responsiva (360 px+) com navegação inferior fixa (`BottomNav`) no celular, `safe-area-inset` para iPhone, alvos de toque ≥ 44×44 px, modal de exercício em tela cheia com vídeo em loop sem som (`prefers-reduced-motion` respeitado) e instalação PWA (`public/manifest.webmanifest` + `public/sw.js` armazenando apenas o *app shell*, nunca `/api/*`).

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

Consulte `.env.example`:

- `GOOGLE_SERVICE_ACCOUNT_JSON_B64`: Conteúdo da chave JSON da Conta de Serviço em Base64.
- `DRIVE_DEFAULT_FOLDER_ID`: ID padrão da pasta do Google Drive (`1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX`).
- `GEMINI_API_KEY`: Chave da API Gemini para classificação e busca inteligente.
- `GEMINI_MODEL`: Modelo Gemini utilizado no servidor (padrão: `gemini-4-hydrogen`).
- `FIREBASE_PROJECT_ID`: ID do projeto Firebase para validação dos ID tokens (`gen-lang-client-0334744481`).
- `DATA_DIR`: Diretório persistente para banco SQLite e cache de miniaturas/mídia (padrão `/data`, com fallback para `./data`).
- `MEDIA_SIGNING_SECRET`: Segredo HMAC para assinatura das URLs internas de mídia/miniatura.

---

## 4. Comandos e Verificação

```bash
# Instalar dependências
npm install

# Rodar testes unitários (extractFolderId, sync incremental, proxy de mídia Range)
npm test

# Validar tipagem estrita (strict: true) e build de produção
npm run build

# Iniciar servidor (porta 3000)
npm run dev
```

### Checklist de Aceite
- **Acesso real à pasta:** Na aba **Fontes**, clique em **Testar acesso**. Sem compartilhamento com a Conta de Serviço, retorna `403` com status **Sem permissão**; após compartilhar como Leitor, retorna **Conectado**.
- **Sincronização incremental:** Clique em **Sincronizar**. A execução seguinte sem alterações na pasta deve registrar `0 novos, 0 alterados, 0 removidos`.
- **Reprodução interna:** Abra qualquer exercício na **Biblioteca** e reproduza o vídeo diretamente no modal interno, avançando a barra de progresso sem abrir o Google Drive.
- **PWA e Mobile:** Em 360 px de largura, verifique ausência de rolagem horizontal, navegação inferior fixa, modal em tela cheia e opção de instalação (`Instalar`).
