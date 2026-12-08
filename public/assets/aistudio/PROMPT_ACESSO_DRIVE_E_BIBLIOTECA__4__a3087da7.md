# PROMPT DE IMPLEMENTAÇÃO — ACESSO AO DRIVE E BIBLIOTECA SEM ABRIR O DRIVE

## 1. CONTEXTO

Este repositório (Express + Vite/React + SQLite + Gemini) já tem Fontes, Exercícios e Treinos. Faça as alterações abaixo **reaproveitando** tabelas, rotas e telas existentes, sem duplicar nada.

**Nova fonte de conteúdo (pasta de imagens e vídeos):**

- Link: https://drive.google.com/drive/folders/1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX?usp=sharing
- ID da pasta: `1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX`

**Objetivo:** o usuário final nunca precisa abrir o Drive. O backend lê a pasta pela API oficial, cataloga tudo e **serve vídeos e imagens pelo próprio app** (player e miniaturas internos).

## 2. REGRAS OBRIGATÓRIAS

1. Acesso **somente leitura** (`drive.readonly`). Nunca alterar, mover ou excluir arquivos do Drive.
2. Compartilhar o link **não** é autorização para a API. Validar o acesso real chamando `files.get` na pasta.
3. **Proibido** qualquer dado simulado: remover o fallback de arquivos falsos do `/api/drive/sync`, o `catch` que grava "Conectado" em `/api/sources/:id/test-access`, as miniaturas do Unsplash e o `ai_confidence` fixo. Em erro, devolver o status real (401, 403, 404, 5xx).
4. Nenhum token do Google trafega pelo navegador. A autenticação com o Drive é feita só no servidor.
5. Todas as rotas `/api/*` exigem usuário autenticado (ID token do Firebase verificado no servidor).
6. Validar toda entrada com `zod`. Ativar `"strict": true` no `tsconfig.json`.
7. Remover os `alert()` e usar um componente de toast.
8. A interface segue a seção **6-B (mobile-first)**, que tem prioridade sobre qualquer decisão de layout.

## 3. MODELO DE ACESSO: CONTA DE SERVIÇO OU CHAVE DE API (UMA DAS DUAS)

O app aceita **dois modos** de leitura do Drive (ver seção 3-D). A **conta de serviço** é a opção mais robusta; a **chave de API restrita à Drive API** é a mais simples e funciona porque a pasta está com "qualquer pessoa com o link". Basta configurar **uma** delas. Em ambos os modos não há OAuth por usuário.

Modo conta de serviço:  Assim o app funciona sem login no Google, sem token que expira em 1h e sem refresh token.

**Passos que o responsável pelo Drive precisa fazer uma única vez:**

1. No Google Cloud Console, no mesmo projeto, ative a **Google Drive API**.
2. Em *IAM e administrador → Contas de serviço*, crie uma conta (ex.: `biblioteca-exercicios`) e gere uma **chave JSON**.
3. No Drive, abra a pasta → *Compartilhar* → adicione o e-mail da conta de serviço (`...@...iam.gserviceaccount.com`) como **Leitor**. Se a pasta pertencer a outra pessoa, ela precisa fazer esse compartilhamento.
4. Guardar a chave como segredo (nunca no repositório):

```env
# Credencial do Drive: configure UMA das duas (a primeira válida vence)
GOOGLE_SERVICE_ACCOUNT_JSON_B64=""   # conta de serviço (JSON em base64, uma linha só)
GOOGLE_API_KEY=""                    # chave de API restrita à Google Drive API (diferente da do Gemini)

# Injetada pelo AI Studio; normalmente não precisa cadastrar
GEMINI_API_KEY=""

# TUDO ABAIXO É OPCIONAL (já tem padrão no código, ver seção 3-D)
# DRIVE_DEFAULT_FOLDER_ID="1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX"
# FIREBASE_PROJECT_ID="gen-lang-client-0334744481"
# MEDIA_MODE="auto"
# MEDIA_CACHE_MB="200"
# CLASSIFY_WITH_IMAGE="auto"
# DATA_DIR="/tmp/data"
# GEMINI_MODEL=""
# MEDIA_SIGNING_SECRET=""   # só se tiver 32+ caracteres; senão o app gera um sozinho
```

Gerar o base64: `base64 -w0 chave.json`.

Instalar: `npm i google-auth-library zod firebase-admin sharp` (e `npm i -D vitest`).

## 3-B. RESTRIÇÃO DE CUSTO ZERO (OBRIGATÓRIO)

O projeto deve funcionar **sem pagar armazenamento**. Os arquivos de mídia **continuam no Drive**; o app nunca os copia para armazenamento pago.

1. **Proibido** usar Cloud Storage, Firebase Storage, S3 ou qualquer bucket de mídia. O `storageBucket` do `firebase-applet-config.json` não deve ser usado.
2. **Drive API e conta de serviço** são o único acesso à mídia. Reduzir chamadas: sincronizar sob demanda e no máximo 1 vez ao dia, nunca a cada abertura do app, e pular arquivos cujo `md5Checksum` não mudou.
3. **Modo de mídia configurável** por variável de ambiente `MEDIA_MODE`:
   - `proxy` (padrão): o servidor entrega o arquivo pela rota `/api/media/:id` (seção 5.3), com cache em disco limitado por `MEDIA_CACHE_MB` (padrão 200, descarte LRU). Dentro do plano gratuito de hospedagem, o cache fica no disco temporário e pode ser perdido, o que não causa perda de dados porque tudo é refeito a partir do Drive.
   - `embed`: nenhum byte passa pelo servidor. O vídeo é exibido em `<iframe src="https://drive.google.com/file/d/{ID}/preview" allow="autoplay" loading="lazy">` e a miniatura vem de `https://drive.google.com/thumbnail?id={ID}&sz=w480`. Só funciona se os arquivos estiverem compartilhados como "qualquer pessoa com o link". Detectar isso na sincronização (`permissions` ou teste de acesso anônimo) e gravar `public_link` (0/1) em cada exercício. Usar `embed` automaticamente quando `public_link = 1` e `MEDIA_MODE=auto`.
4. **Escolha automática:** `MEDIA_MODE=auto` usa `embed` para arquivos públicos e `proxy` para os demais. Se o proxy receber erro 403 ou 429 do Drive, mostrar "Mídia temporariamente indisponível (limite do Google). Tente novamente mais tarde" e tentar de novo com espera crescente. Nunca exibir imagem falsa.
5. **Banco de dados sem custo e sem perder dados do usuário:**
   - O catálogo de exercícios pode ser refeito a qualquer momento pela sincronização.
   - O que **não** pode se perder: validações, edições manuais, treinos e fichas. Persistir esses dados em um serviço com plano gratuito (por exemplo **Turso/libSQL** ou **Supabase Postgres**; confirmar os limites atuais antes de adotar) ou, no mínimo, oferecer **Exportar backup (JSON)** e **Importar backup** na tela de Fontes, além de gerar backup automático a cada validação.
   - Não depender de arquivo SQLite local em hospedagem com disco temporário para esses dados.
6. **Gemini no plano gratuito:** respeitar o limite de requisições com fila de no máximo 1 a 3 chamadas simultâneas, *retry* com espera crescente e processamento de poucos itens por minuto. Usar `CLASSIFY_WITH_IMAGE=auto` (seção 3-C): enviar um quadro (miniatura) apenas quando o nome do arquivo for genérico. Se a cota acabar, deixar o item em `Aguardando identificação` e continuar no dia seguinte, sem travar a sincronização.
7. **Economia de tráfego:** miniaturas de até 480 px com cache, `preload="metadata"` nos vídeos, nada de `<video>` na grade, e `Cache-Control` longo em miniaturas.
8. **Hospedagem:** documentar no README uma opção de hospedagem gratuita e seus limites (horas, memória, tráfego de saída, hibernação). Avisar que, no plano gratuito, o servidor pode "dormir" e a primeira abertura ser mais lenta.
9. **Painel de limites** na tela de Fontes: mostrar último erro de cota do Drive, quantidade de itens aguardando identificação por cota do Gemini e o `MEDIA_MODE` ativo.

## 3-C. DIAGNÓSTICO REAL DA PASTA (usar como fato, não como suposição)

Pasta: **"Exercícios - Academia"**, ID `1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX`. O que foi observado:

- **Compartilhamento:** visibilidade "qualquer pessoa com o link" (*unlisted*). O proprietário é outra conta Google; a conta que testou tem só permissão de leitura e não pode compartilhar a pasta com terceiros.
- **Estrutura:** muitas **subpastas** (os arquivos têm pais diferentes). A recursão é obrigatória e o nome da subpasta deve alimentar a categoria sugerida.
- **Dois tipos de arquivo:**
  - `.mp4` com nomes **genéricos**, como `Treinos  (528).mp4` (1,5 a 4,4 MB cada). O nome **não diz** qual é o exercício.
  - `.gif` com nomes **descritivos**, em português e em inglês, como `Cadeira flexora (1).gif` e `cross-body-hammer-curl (1).gif` (0,2 a 1,7 MB cada).
- **Arquivos pequenos:** o tráfego de saída é baixo mesmo em modo `proxy`.
- **Pasta em povoamento:** os arquivos foram enviados há poucas horas, então a sincronização incremental precisa tolerar a pasta crescendo.
- O total de arquivos **não foi contado**; a sincronização deve calculá-lo.

### Consequências obrigatórias no código

1. **Identificação conforme o tipo de nome.** Substituir `CLASSIFY_WITH_IMAGE=false` por `CLASSIFY_WITH_IMAGE=auto` (padrão):
   - nome **descritivo** (GIFs): classificar só com nome limpo + nome da subpasta, sem enviar imagem;
   - nome **genérico** (MP4 "Treinos (N)"): enviar ao Gemini **um quadro** do vídeo (miniatura de 480 px), porque o nome não ajuda.
   ```ts
   const GENERIC = /^(treinos?|videos?|vid|img|imagem|anim\w*)\s*[-_]?\s*\(?\d+\)?$/i;

   export const baseName = (f: string) => f.replace(/\.[^/.]+$/, '').trim();
   export const isGenericName = (f: string) => GENERIC.test(baseName(f)) || /^\d+$/.test(baseName(f));

   // "cross-body-hammer-curl (1).gif" -> "cross body hammer curl"
   export const cleanName = (f: string) =>
     baseName(f).replace(/\s*\(\d+\)\s*$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

   export function needsImage(file: string, mode = process.env.CLASSIFY_WITH_IMAGE ?? 'auto') {
     if (mode === 'true') return true;
     if (mode === 'false') return false;
     return isGenericName(file);       // auto
   }
   ```
   O quadro vem do `thumbnailLink` do Drive (trocar o sufixo `=s220` por `=s480`) baixado com a credencial da conta de serviço, ou de `ffmpeg` quando existir. Nunca enviar o vídeo inteiro ao Gemini.
2. **Nome exibido ao usuário:** usar `cleanName` (sem o `(1)`, sem hífens e sem extensão), com a primeira letra maiúscula. Para MP4 genérico, usar o nome sugerido pelo Gemini e guardar o original em `original_filename`.
3. **Idioma:** nomes em inglês (`hammer curl`, `dumbbell`) devem ser traduzidos para o português do Brasil pelo Gemini, mantendo o nome original em `original_filename`.
4. **Duplicados:** o sufixo `(1)` indica possível duplicata. Detectar por `md5Checksum` igual **ou** `cleanName` igual na mesma subpasta, gravar `duplicate_of` e **ocultar duplicatas por padrão**, com um filtro "mostrar duplicadas". Nunca apagar nada no Drive.
5. **Categoria pela subpasta:** se o nome da subpasta bater com um grupo muscular conhecido (peito, costas, pernas, ombros, bíceps, tríceps, abdômen etc., com ou sem acento), usar como categoria sugerida e passar ao Gemini como contexto, que pode corrigir quando a imagem contradisser a pasta.
6. **GIF animado:** exibir com `<img>` (anima sozinho, sem controles). Para a grade, usar a **miniatura estática** de 480 px, e o GIF completo só no detalhe. Respeitar `prefers-reduced-motion` mostrando o quadro estático.
7. **Modo de mídia:** como a pasta é "qualquer pessoa com o link", `MEDIA_MODE=auto` deve usar `embed` para MP4 e `proxy` ou `<img>` direto para GIF. Se a leitura pela conta de serviço funcionar (testar), preferir `proxy` com cache, que não mostra a interface do Drive.
8. **Acesso:** se a pasta ainda não estiver compartilhada com a conta de serviço, tentar a leitura mesmo assim (arquivos de link aberto costumam ser legíveis por qualquer credencial). Se der 403 ou 404, mostrar "Peça ao proprietário da pasta para compartilhá-la com o e-mail da conta de serviço como Leitor", porque quem tem só permissão de leitura não consegue fazer esse compartilhamento.

## 3-D. CONFIGURAÇÃO MÍNIMA: PADRÕES NO CÓDIGO E SEGREDO GERADO SOZINHO (OBRIGATÓRIO)

Problema real: o painel de segredos cobrava 10 variáveis e o app dependia de todas. **Só as credenciais são segredos.** O resto é configuração comum e deve ter valor padrão. O app **nunca** deve falhar por variável ausente.

### `server/config.ts`

```ts
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

const fb = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'));

const pick = <T extends string>(v: string | undefined, allowed: readonly T[], def: T): T =>
  allowed.includes(v as T) ? (v as T) : def;

const cacheMb = (() => {
  const n = Number.parseInt(process.env.MEDIA_CACHE_MB ?? '', 10);
  return Number.isInteger(n) && n >= 50 && n <= 2000 ? n : 200;
})();

// Segredo de assinatura: aceita o da env só se for forte; senão gera um aleatório em memória.
const envSecret = process.env.MEDIA_SIGNING_SECRET ?? '';
if (envSecret && envSecret.length < 32) console.warn('MEDIA_SIGNING_SECRET fraco ignorado');
const signingSecret = envSecret.length >= 32 ? envSecret : crypto.randomBytes(32).toString('hex');

// Credencial do Drive: conta de serviço válida vence; senão chave de API; senão nenhuma.
function parseServiceAccount(b64?: string) {
  if (!b64 || b64.trim() === '' || b64.trim() === 'e30=') return null;
  try {
    const j = JSON.parse(Buffer.from(b64.trim(), 'base64').toString('utf8'));
    return j.client_email && j.private_key ? j : null;
  } catch { return null; }
}
const serviceAccount = parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64);
const apiKey = (process.env.GOOGLE_API_KEY ?? '').trim() || null;

export const driveMode = serviceAccount ? 'service_account' : apiKey ? 'api_key' : 'none';

const dataDir = process.env.DATA_DIR || '/tmp/data';
fs.mkdirSync(path.join(dataDir, 'cache'), { recursive: true });

export const config = z.object({
  driveFolderId: z.string().regex(/^[A-Za-z0-9_-]{10,}$/),
  firebaseProjectId: z.string().min(1),
  mediaMode: z.enum(['auto', 'proxy', 'embed']),
  mediaCacheMb: z.number().int(),
  classifyWithImage: z.enum(['auto', 'true', 'false']),
  dataDir: z.string().min(1),
  geminiModel: z.string().min(1),
}).parse({
  driveFolderId: process.env.DRIVE_DEFAULT_FOLDER_ID || '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX',
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID || fb.projectId,
  mediaMode: pick(process.env.MEDIA_MODE, ['auto', 'proxy', 'embed'] as const, 'auto'),
  mediaCacheMb: cacheMb,
  classifyWithImage: pick(process.env.CLASSIFY_WITH_IMAGE, ['auto', 'true', 'false'] as const, 'auto'),
  dataDir,
  geminiModel: process.env.GEMINI_MODEL || '<manter o modelo que já está no código>',
});

export const secrets = { serviceAccount, apiKey, signingSecret };
```

Regras:
- Proibido ler `process.env` fora de `config.ts`, exceto `GEMINI_API_KEY`, `GOOGLE_API_KEY` e `GOOGLE_SERVICE_ACCOUNT_JSON_B64` (que passam por `secrets`).
- `e30=`, vazio ou base64 inválido contam como **"não configurado"**.
- O segredo de assinatura é gerado ao iniciar. Ao reiniciar, as URLs assinadas antigas deixam de valer e o app gera novas sozinho; nenhum dado se perde.

### Modo chave de API em `server/drive/client.ts`

Substituir `driveToken`/`driveGet` (seção 5.1) por uma função que escolhe o modo:

```ts
import { GoogleAuth } from 'google-auth-library';
import { driveMode, secrets } from '../config';

const auth = driveMode === 'service_account'
  ? new GoogleAuth({ credentials: secrets.serviceAccount, scopes: ['https://www.googleapis.com/auth/drive.readonly'] })
  : null;

async function driveGet(url: string, init: RequestInit = {}) {
  if (driveMode === 'none') throw new DriveError(0, 'Credencial do Drive não configurada.');
  const headers: Record<string, string> = { ...(init.headers as any) };
  let finalUrl = url;
  if (driveMode === 'service_account') {
    headers.Authorization = `Bearer ${await auth!.getAccessToken()}`;
  } else {
    // chave de API: só funciona em arquivos/pastas com "qualquer pessoa com o link"
    finalUrl += (url.includes('?') ? '&' : '?') + `key=${encodeURIComponent(secrets.apiKey!)}`;
  }
  return fetch(finalUrl, { ...init, headers });
}

/** Remove a chave de qualquer texto de erro/log. */
export const redact = (t: string) => t.replace(/key=[^&\s"']+/g, 'key=***');
```

Observações:
- A chave de API **nunca** vai ao navegador: todas as chamadas ao Drive saem do servidor.
- O parâmetro `key=` só é usado no servidor e **nunca** pode aparecer em logs, mensagens de erro nem respostas da API (aplicar `redact`).
- Em modo `api_key`, miniaturas e quadros de vídeo que dependem de `thumbnailLink` autenticado podem falhar. Usar `https://drive.google.com/thumbnail?id={ID}&sz=w480` (arquivo público) como primeira opção e o placeholder SVG como último recurso.

### Estados na tela de Fontes (sem travar o app)

- Sem credencial: "Configure **GOOGLE_API_KEY** ou **GOOGLE_SERVICE_ACCOUNT_JSON_B64** no servidor". Biblioteca vazia, **sem dados falsos**.
- Com credencial: testar a pasta de verdade. 401 → "Erro de acesso (credencial inválida)"; 403 ou 404 → "Sem permissão (a pasta precisa estar com o link aberto para qualquer pessoa ou compartilhada com a conta de serviço)"; 429 → "Limite de uso do Google atingido, tente mais tarde".
- Mostrar o modo ativo: "Conta de serviço", "Chave de API" ou "Nenhum", **sem exibir nenhuma parte da chave**.
- Na primeira inicialização, se não houver fonte ativa, cadastrar "Exercícios - Academia" a partir de `config.driveFolderId`, com status "Aguardando autorização". **Não** sincronizar sozinho.

### Segurança das chaves

- A chave do **Gemini** e a chave da **Drive API** são **diferentes**. A do Drive deve ter *Restrição de API* limitada à Google Drive API.
- Nenhuma chave em repositório, em README, em prompts ou em chat. Chave exposta deve ser excluída e recriada.

## 4. BANCO DE DADOS (migração aditiva, sem apagar dados)

Criar `server/db/migrations.ts` com versionamento (`PRAGMA user_version`). Mover o caminho do banco para `DATA_DIR`. Adicionar `*.db` e `data/` ao `.gitignore`.

```sql
ALTER TABLE sources ADD COLUMN active INTEGER DEFAULT 1;
ALTER TABLE sources ADD COLUMN last_error TEXT;
ALTER TABLE sources ADD COLUMN last_run_id TEXT;

ALTER TABLE exercises ADD COLUMN drive_md5 TEXT;
ALTER TABLE exercises ADD COLUMN drive_size INTEGER;
ALTER TABLE exercises ADD COLUMN drive_modified_time TEXT;
ALTER TABLE exercises ADD COLUMN drive_mime_type TEXT;
ALTER TABLE exercises ADD COLUMN drive_path TEXT;            -- ex.: "Peito/Supino"
ALTER TABLE exercises ADD COLUMN duration_ms INTEGER;
ALTER TABLE exercises ADD COLUMN width INTEGER;
ALTER TABLE exercises ADD COLUMN height INTEGER;
ALTER TABLE exercises ADD COLUMN availability TEXT DEFAULT 'disponivel'; -- disponivel | alterado | removido
ALTER TABLE exercises ADD COLUMN last_seen_run TEXT;
ALTER TABLE exercises ADD COLUMN original_filename TEXT;
ALTER TABLE exercises ADD COLUMN duplicate_of TEXT;
ALTER TABLE exercises ADD COLUMN public_link INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  status TEXT NOT NULL,            -- executando | concluido | erro
  total INTEGER DEFAULT 0,
  novos INTEGER DEFAULT 0,
  alterados INTEGER DEFAULT 0,
  removidos INTEGER DEFAULT 0,
  error TEXT,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  finished_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_ex_source ON exercises(source_id);
CREATE INDEX IF NOT EXISTS idx_ex_avail ON exercises(availability);
CREATE INDEX IF NOT EXISTS idx_ex_cat ON exercises(category);
```

Remover do `server.ts` o seed de exercícios e fontes falsas (`drive_vid_001`, `file_count` 45 e 1300). Cadastrar a nova pasta como fonte a partir de `DRIVE_DEFAULT_FOLDER_ID` e marcar as fontes antigas como `active = 0`, sem apagar.

## 5. BACKEND — CÓDIGO

### 5.1 `server/drive/client.ts` — autenticação e listagem

> Atenção: o bloco `credentials`/`auth`/`driveToken`/`driveGet` abaixo é substituído pela versão da **seção 3-D**, que aceita conta de serviço **ou** chave de API. O restante (`checkFolderAccess`, `walkMedia`, `openMedia`) permanece e passa a usar o novo `driveGet`.

```ts
import { GoogleAuth } from 'google-auth-library';

const FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,}$/;

export function extractFolderId(input: string): string {
  const m = input.match(/folders\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : input.trim();
  if (!FOLDER_ID_RE.test(id)) throw new Error('ID de pasta inválido.');
  return id;
}

const credentials = JSON.parse(
  Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64 ?? '', 'base64').toString('utf8') || '{}'
);

const auth = new GoogleAuth({
  credentials,
  scopes: ['https://www.googleapis.com/auth/drive.readonly'],
});

export async function driveToken(): Promise<string> {
  const t = await auth.getAccessToken();
  if (!t) throw new Error('Não foi possível obter token da conta de serviço.');
  return t;
}

export class DriveError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function driveGet(url: string, init: RequestInit = {}) {
  const token = await driveToken();
  return fetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${token}` } });
}

export type DriveFile = {
  id: string; name: string; mimeType: string;
  size?: string; md5Checksum?: string; modifiedTime?: string;
  thumbnailLink?: string; webViewLink?: string;
  videoMediaMetadata?: { durationMillis?: string; width?: number; height?: number };
  imageMediaMetadata?: { width?: number; height?: number };
};

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** Valida o acesso EFETIVO à pasta (não basta ter o link). */
export async function checkFolderAccess(folderId: string) {
  const res = await driveGet(
    `https://www.googleapis.com/drive/v3/files/${folderId}` +
    `?fields=id,name,mimeType,shared,ownedByMe,capabilities(canListChildren)&supportsAllDrives=true`
  );
  if (res.status === 401) return { status: 'Erro de acesso' as const, message: 'Credencial inválida ou expirada.' };
  if (res.status === 403 || res.status === 404)
    return { status: 'Sem permissão' as const,
      message: 'Sem acesso. Peça ao proprietário para compartilhar a pasta com o e-mail da conta de serviço (Leitor).' };
  if (!res.ok) return { status: 'Erro de acesso' as const, message: `Drive respondeu ${res.status}.` };
  const f = await res.json();
  if (f.mimeType !== FOLDER_MIME) return { status: 'Erro de acesso' as const, message: 'O ID informado não é uma pasta.' };
  if (!f.capabilities?.canListChildren) return { status: 'Sem permissão' as const, message: 'Sem permissão para listar arquivos.' };
  return { status: 'Conectado' as const, name: f.name, shared: f.shared, ownedByMe: f.ownedByMe };
}

const FIELDS =
  'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,thumbnailLink,webViewLink,' +
  'videoMediaMetadata(durationMillis,width,height),imageMediaMetadata(width,height))';

async function* listChildren(folderId: string): AsyncGenerator<DriveFile> {
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      pageSize: '1000',
      fields: FIELDS,
      orderBy: 'name',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await driveGet(`https://www.googleapis.com/drive/v3/files?${params}`);
    if (!res.ok) throw new DriveError(res.status, `Falha ao listar pasta ${folderId} (${res.status}).`);
    const data = await res.json();
    for (const f of data.files ?? []) yield f as DriveFile;
    pageToken = data.nextPageToken;
  } while (pageToken);
}

/** Percorre a pasta e TODAS as subpastas, devolvendo só vídeos e imagens. */
export async function* walkMedia(rootId: string): AsyncGenerator<DriveFile & { path: string }> {
  const stack: { id: string; path: string }[] = [{ id: rootId, path: '' }];
  while (stack.length) {
    const cur = stack.pop()!;
    for await (const f of listChildren(cur.id)) {
      if (f.mimeType === FOLDER_MIME) {
        stack.push({ id: f.id, path: cur.path ? `${cur.path}/${f.name}` : f.name });
      } else if (f.mimeType.startsWith('video/') || f.mimeType.startsWith('image/')) {
        yield { ...f, path: cur.path };
      }
    }
  }
}

/** Baixa a mídia (com suporte a Range) para servir pelo app. */
export async function openMedia(fileId: string, range?: string) {
  return driveGet(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
    range ? { headers: { Range: range } } : {}
  );
}
```

### 5.2 `server/drive/sync.ts` — sincronização incremental, em segundo plano

```ts
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { walkMedia, checkFolderAccess } from './client';

export function startSync(db: Database.Database, source: any) {
  const runId = crypto.randomUUID();
  db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(runId, source.id);
  // roda em segundo plano; a rota responde na hora com o runId
  void runSync(db, source, runId);
  return runId;
}

async function runSync(db: Database.Database, source: any, runId: string) {
  const counters = { total: 0, novos: 0, alterados: 0, removidos: 0 };
  try {
    const access = await checkFolderAccess(source.folder_id);
    if (access.status !== 'Conectado') {
      db.prepare(`UPDATE sources SET status = ?, last_error = ? WHERE id = ?`)
        .run(access.status, (access as any).message ?? null, source.id);
      throw new Error((access as any).message ?? access.status);
    }

    const findByDriveId = db.prepare(`SELECT id, drive_md5, drive_modified_time FROM exercises WHERE drive_file_id = ?`);
    const insert = db.prepare(`
      INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type,
        drive_file_id, drive_file_url, source_id, drive_md5, drive_size, drive_modified_time,
        drive_mime_type, drive_path, duration_ms, width, height, availability, last_seen_run,
        identification_status, validation_status, ai_confidence)
      VALUES (@id,@name,@slug,'Não classificado','Não identificado','Não identificado',@media_type,
        @drive_file_id,@drive_file_url,@source_id,@md5,@size,@modified,@mime,@path,@duration,@width,@height,
        'disponivel',@run,'Aguardando identificação','Aguardando validação',0)`);
    const touch = db.prepare(`UPDATE exercises SET last_seen_run = ? WHERE id = ?`);
    const update = db.prepare(`
      UPDATE exercises SET drive_md5=@md5, drive_size=@size, drive_modified_time=@modified, drive_mime_type=@mime,
        drive_path=@path, duration_ms=@duration, width=@width, height=@height,
        availability='disponivel', last_seen_run=@run,
        identification_status='Aguardando identificação', updated_at=CURRENT_TIMESTAMP
      WHERE id=@id`);

    // lotes de 200 por transação (rápido e seguro)
    let batch: any[] = [];
    const flush = db.transaction((items: any[]) => {
      for (const f of items) {
        const row: any = findByDriveId.get(f.id);
        const meta = {
          md5: f.md5Checksum ?? null,
          size: f.size ? Number(f.size) : null,
          modified: f.modifiedTime ?? null,
          mime: f.mimeType,
          path: f.path,
          duration: f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : null,
          width: f.videoMediaMetadata?.width ?? f.imageMediaMetadata?.width ?? null,
          height: f.videoMediaMetadata?.height ?? f.imageMediaMetadata?.height ?? null,
          run: runId,
        };
        if (!row) {
          const name = f.name.replace(/\.[^/.]+$/, '');
          insert.run({
            id: crypto.randomUUID(), name,
            slug: name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-'),
            media_type: f.mimeType.startsWith('image/') ? 'image' : 'video',
            drive_file_id: f.id, drive_file_url: f.webViewLink ?? '',
            source_id: source.id, ...meta,
          });
          counters.novos++;
        } else if (row.drive_md5 !== meta.md5 || row.drive_modified_time !== meta.modified) {
          update.run({ id: row.id, ...meta });
          counters.alterados++;
        } else {
          touch.run(runId, row.id); // inalterado: não reprocessa nem rebaixa nada
        }
      }
    });

    for await (const f of walkMedia(source.folder_id)) {
      counters.total++;
      batch.push(f);
      if (batch.length >= 200) { flush(batch); batch = []; }
    }
    if (batch.length) flush(batch);

    // o que não foi visto nesta rodada foi removido/indisponível (sem apagar o registro)
    const removed = db.prepare(`
      UPDATE exercises SET availability='removido'
      WHERE source_id = ? AND (last_seen_run IS NULL OR last_seen_run != ?) AND availability != 'removido'`)
      .run(source.id, runId);
    counters.removidos = removed.changes;

    db.prepare(`UPDATE sources SET status='Sincronizado', last_error=NULL, last_run_id=?,
      file_count=(SELECT COUNT(*) FROM exercises WHERE source_id=? AND availability!='removido'),
      last_synced_at=CURRENT_TIMESTAMP WHERE id=?`).run(runId, source.id, source.id);
    db.prepare(`UPDATE sync_runs SET status='concluido', total=?, novos=?, alterados=?, removidos=?, finished_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(counters.total, counters.novos, counters.alterados, counters.removidos, runId);
  } catch (e: any) {
    db.prepare(`UPDATE sync_runs SET status='erro', error=?, total=?, novos=?, alterados=?, removidos=?, finished_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(String(e.message ?? e), counters.total, counters.novos, counters.alterados, counters.removidos, runId);
    // ATENÇÃO: em erro NÃO marcar removidos e NÃO inventar arquivos.
  }
}
```

Rotas (substituem as atuais, com `zod` e autenticação):

```ts
// POST /api/sources                -> { name, url }  (extractFolderId + checkFolderAccess antes de gravar)
// POST /api/sources/:id/test-access -> checkFolderAccess(source.folder_id); grava status real
// POST /api/drive/sync             -> { sourceId | 'all' }  => { runIds: string[] }  (202 Accepted)
// GET  /api/drive/sync/:runId      -> linha de sync_runs (a tela faz polling a cada 2 s e mostra progresso)
```

### 5.3 `server/routes/media.ts` — vídeos e imagens servidos pelo próprio app

```ts
import { Router } from 'express';
import { Readable } from 'stream';
import { openMedia } from '../drive/client';
import { db } from '../db';

export const media = Router();

// Só serve arquivos que existem no catálogo (nunca um proxy aberto para o Drive).
media.get('/media/:fileId', async (req, res) => {
  const row: any = db.prepare(
    `SELECT drive_mime_type FROM exercises WHERE drive_file_id = ? AND availability != 'removido'`
  ).get(req.params.fileId);
  if (!row) return res.status(404).end();

  const upstream = await openMedia(req.params.fileId, req.headers.range);
  if (!upstream.ok && upstream.status !== 206) return res.status(502).end();

  res.status(upstream.status);
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  const body = Readable.fromWeb(upstream.body as any);
  req.on('close', () => body.destroy());   // cancela o download se o usuário sair
  body.pipe(res);
});
```

Observações:

- O `<video>` do navegador usa `Range` para avançar e retroceder; o proxy repassa o cabeçalho ao Drive.
- Para as **miniaturas**, criar `GET /api/thumb/:fileId` que: (1) devolve do cache em `DATA_DIR/cache/thumbs/<md5>.jpg` se existir; (2) para imagens, baixa uma vez e gera 480 px com `sharp`; (3) para vídeos, tenta o `thumbnailLink` do Drive (com Bearer) e, se falhar, extrai um quadro com `ffmpeg` (`-ss 1 -frames:v 1`) quando disponível; (4) como último recurso, devolve um SVG de placeholder neutro (nunca foto aleatória). Gravar o arquivo no cache pelo `md5`, para só refazer quando o arquivo mudar.
- Opcional, para uso offline e mais velocidade: cache de mídia em `DATA_DIR/cache/media/<fileId>-<md5>` com limite de tamanho (LRU). Servir do disco com `res.sendFile` (que já trata `Range`).

### 5.4 `server/middleware/auth.ts` — proteger a API

```ts
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Request, Response, NextFunction } from 'express';

if (!getApps().length) initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID });

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    (req as any).user = await getAuth().verifyIdToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }
}
// app.use('/api', requireUser);
```

Como `<video src>` e `<img src>` não enviam o cabeçalho `Authorization`, para `/api/media` e `/api/thumb` use um **cookie de sessão** (`getAuth().createSessionCookie`) ou uma URL assinada de curta duração (`?exp=...&sig=HMAC`). Implementar uma das duas e documentar a escolha.

### 5.5 Identificação real com o Gemini (substitui a regex por nome de arquivo)

```ts
import { GoogleGenAI, Type } from '@google/genai';
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const schema = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING },
    category: { type: Type.STRING },
    primary_muscle: { type: Type.STRING },
    secondary_muscles: { type: Type.STRING },
    equipment: { type: Type.STRING },
    movement_pattern: { type: Type.STRING },
    description: { type: Type.STRING },
    confidence: { type: Type.NUMBER },   // 0 a 1, estimada pelo modelo
  },
  required: ['name', 'category', 'primary_muscle', 'equipment', 'confidence'],
};

export async function classify(fileName: string, folderPath: string, thumb?: { mime: string; b64: string }) {
  const parts: any[] = [{
    text:
      `Identifique o exercício de musculação. Nome do arquivo: "${fileName}". Pasta: "${folderPath}". ` +
      `Responda em português do Brasil. Se não tiver certeza, use confidence baixa.`,
  }];
  if (thumb) parts.push({ inlineData: { mimeType: thumb.mime, data: thumb.b64 } });

  const r = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL!,              // nunca fixar no código
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json', responseSchema: schema },
  });
  return JSON.parse(r.text ?? '{}');
}
```

Fila de identificação:

- Processar `identification_status = 'Aguardando identificação'` em lotes de 10, com no máximo 3 chamadas simultâneas e *retry* com espera crescente.
- Gravar o `confidence` retornado. Se for menor que 0,6, deixar `Identificado pela IA (baixa confiança)` e destacar na tela de validação.
- Todo item identificado continua `Aguardando validação` até um humano validar.

## 6. FRONT-END (`src/App.tsx`)

1. Remover o login do Google para o Drive, `accessToken`, `handleGoogleSignIn` do escopo de Drive e todo envio de token ao backend. O login do Firebase passa a servir apenas para identificar o usuário do app (enviar o ID token no `Authorization`).
2. **Player interno:** no modal do exercício, renderizar:
   ```tsx
   {ex.media_type === 'video' ? (
     <video controls playsInline preload="metadata" className="w-full rounded-xl"
            poster={`/api/thumb/${ex.drive_file_id}`} src={`/api/media/${ex.drive_file_id}`} />
   ) : (
     <img src={`/api/media/${ex.drive_file_id}`} alt={ex.name} className="w-full rounded-xl" />
   )}
   ```
3. Cards da biblioteca: `<img loading="lazy" src={`/api/thumb/${id}`} />`, com *skeleton* enquanto carrega e *fallback* de ícone se falhar.
4. Remover o link "Abrir no Drive" da experiência principal. Manter apenas na tela administrativa de Fontes, como informação.
5. **Paginação infinita** em `/api/exercises` (parâmetros `limit` e `cursor`) e busca com debounce de 300 ms.
6. Tela **Fontes de Conteúdo:** status real, último erro, botão "Testar acesso", "Sincronizar" com barra de progresso (polling de `/api/drive/sync/:runId`) e resumo "X novos, Y alterados, Z removidos".
7. Filtros: categoria, músculo, equipamento, tipo de mídia, pasta (`drive_path`), disponibilidade, validação. Itens `removido` ficam ocultos por padrão, com filtro para vê-los.
8. Tela de **Validação:** lista por confiança crescente, com ação de aprovar ou editar em um toque (otimizada para celular).
9. Dividir o `App.tsx` em componentes (`LibraryTab`, `SourcesTab`, `ValidationTab`, `WorkoutsTab`, `ExerciseModal`) e um módulo `api.ts` com cliente tipado.

## 6-B. INTERFACE MOBILE-FIRST (OBRIGATÓRIO)

A interface deve ser pensada primeiro para smartphone (360 a 430 px de largura) e depois expandir para tablet e desktop. Reaproveitar o tema escuro e as cores já existentes (slate + cyan).

### Regras de layout e acessibilidade

1. **Largura:** remover `max-w-md mx-auto md:max-w-none` do container raiz. O layout é fluido em qualquer largura, com conteúdo limitado a `max-w-7xl` apenas no desktop. Usar também o breakpoint `sm:` (≥640 px) entre celular e tablet.
2. **Altura:** trocar `min-h-screen` por `min-h-dvh`. No `index.html`:
   ```html
   <html lang="pt-BR">
   <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
   <meta name="theme-color" content="#020617" />
   <title>Biblioteca Inteligente de Exercícios</title>
   ```
3. **Safe area** (entalhe e barra inferior do iPhone) em `src/index.css`:
   ```css
   @import "tailwindcss";

   :root { --safe-top: env(safe-area-inset-top, 0px); --safe-bottom: env(safe-area-inset-bottom, 0px); }
   html, body, #root { height: 100%; }
   body { overscroll-behavior-y: none; -webkit-tap-highlight-color: transparent; }
   ```
4. **Alvos de toque:** todo botão, aba e chip com no mínimo **44 × 44 px** (`min-h-11 min-w-11`). Espaço mínimo de 8 px entre alvos vizinhos.
5. **Tipografia:** texto mínimo de **12 px** (`text-xs`). Eliminar todos os `text-[10px]` e `text-[11px]`. Corpo em 14 a 16 px. Contraste mínimo 4,5:1 (revisar `text-slate-400` sobre `bg-slate-900`).
6. **Sem dependência de hover:** os efeitos `group-hover` viram estados `active:` e `focus-visible:`. Nada essencial pode aparecer só ao passar o mouse.
7. **Sem `alert()`:** toasts no topo (`aria-live="polite"`), confirmações em *bottom sheet*.
8. **Acessibilidade:** `aria-label` em botões só com ícone, `alt` significativo nas miniaturas (nome do exercício), foco visível, respeitar `prefers-reduced-motion` (desligar animações do `motion`).

### Navegação inferior (substitui as abas do topo no celular)

Barra fixa na base com 4 destinos: **Biblioteca, Fontes, Validação, Treinos**. Com badge numérico em Validação. No desktop (`md:` ou maior) volta a ser uma barra lateral ou abas no topo.

```tsx
// src/components/BottomNav.tsx
import { Library, FolderSync, ShieldCheck, Dumbbell } from 'lucide-react';

type Tab = 'library' | 'sources' | 'validation' | 'workouts';
const items: { id: Tab; label: string; Icon: typeof Library }[] = [
  { id: 'library', label: 'Biblioteca', Icon: Library },
  { id: 'sources', label: 'Fontes', Icon: FolderSync },
  { id: 'validation', label: 'Validação', Icon: ShieldCheck },
  { id: 'workouts', label: 'Treinos', Icon: Dumbbell },
];

export function BottomNav({ active, onChange, pending }: {
  active: Tab; onChange: (t: Tab) => void; pending: number;
}) {
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur border-t border-slate-800 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <ul className="grid grid-cols-4">
        {items.map(({ id, label, Icon }) => {
          const on = active === id;
          return (
            <li key={id}>
              <button
                onClick={() => onChange(id)}
                aria-current={on ? 'page' : undefined}
                className={`relative w-full min-h-14 flex flex-col items-center justify-center gap-0.5 text-xs font-medium
                  ${on ? 'text-cyan-400' : 'text-slate-300 active:text-white'}`}
              >
                <Icon className="w-6 h-6" aria-hidden />
                {label}
                {id === 'validation' && pending > 0 && (
                  <span className="absolute top-1.5 right-[22%] min-w-5 h-5 px-1 rounded-full bg-amber-500 text-slate-950 text-xs font-bold grid place-items-center">
                    {pending > 99 ? '99+' : pending}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
```

No `main`, reservar espaço para a barra: `pb-[calc(4.5rem+var(--safe-bottom))] md:pb-6`.

### Cabeçalho enxuto (celular)

Uma linha só: logo + título curto + botão de busca + botão "Sincronizar". Cabeçalho sticky com `padding-top: var(--safe-top)`. Remover o selo "Auth Drive" e o botão "Conectar Conta Google", que deixam de existir com a conta de serviço.

### Biblioteca

- **Busca fixa no topo da lista**, campo de 44 px com botão de limpar, e a busca inteligente (IA) como segundo modo no mesmo campo (alternador "Normal | IA").
- **Filtros** em chips roláveis na horizontal (`snap-x`) e um botão "Filtros" que abre um *bottom sheet* com categoria, músculo, equipamento, tipo de mídia, pasta e status.
- **Grade:** 2 colunas no celular, 3 em `sm:`, 4 em `lg:`, 5 em `xl:`. Cards com miniatura 16:9 carregada com `loading="lazy"` e `decoding="async"`, nome em até 2 linhas e um selo de duração para vídeos.
- **Rolagem infinita** (IntersectionObserver) com *skeletons*, e contador "mostrando X de Y".
- **Painel de indicadores** (total, vídeos, imagens, aguardando identificação, aguardando validação, fontes) como carrossel horizontal de cartões compactos, não uma grade que ocupa a tela inteira.

### Detalhe do exercício (modal em tela cheia no celular)

```tsx
// Em telas < md: ocupa 100dvh e rola por dentro. Em md+: modal centralizado.
<div role="dialog" aria-modal="true" aria-label={ex.name}
     className="fixed inset-0 z-50 bg-slate-950 flex flex-col md:inset-6 md:rounded-2xl md:border md:border-slate-800">
  <header className="flex items-center gap-2 px-3 min-h-14 border-b border-slate-800"
          style={{ paddingTop: 'var(--safe-top)' }}>
    <button onClick={onClose} aria-label="Fechar" className="min-h-11 min-w-11 grid place-items-center">
      <X className="w-6 h-6" />
    </button>
    <h2 className="font-semibold text-base line-clamp-1">{ex.name}</h2>
  </header>

  <div className="flex-1 overflow-y-auto overscroll-contain">
    {ex.media_type === 'video' ? (
      <video controls playsInline loop muted preload="metadata"
             poster={`/api/thumb/${ex.drive_file_id}`} src={`/api/media/${ex.drive_file_id}`}
             className="w-full aspect-video bg-black" />
    ) : (
      <img src={`/api/media/${ex.drive_file_id}`} alt={ex.name} className="w-full max-h-[60dvh] object-contain bg-black" />
    )}
    {/* músculo principal, secundários, equipamento, padrão de movimento, descrição, confiança da IA */}
  </div>

  <footer className="grid grid-cols-2 gap-2 p-3 border-t border-slate-800"
          style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}>
    <button className="min-h-12 rounded-xl bg-slate-800 font-semibold">Editar</button>
    <button className="min-h-12 rounded-xl bg-cyan-600 font-semibold">Adicionar ao treino</button>
  </footer>
</div>
```

O vídeo deve tocar em loop e sem som por padrão (são animações de movimento). Respeitar `prefers-reduced-motion` mostrando só o poster quando ativo.

### Validação em um toque

Lista ordenada por menor confiança, em cartões grandes com miniatura, nome, categoria sugerida e dois botões de 48 px: **Aprovar** e **Corrigir**. Gesto opcional: deslizar para a direita aprova e para a esquerda abre a edição. Mostrar o progresso "12 de 340 validados".

### Treinos (fichas)

Cada ficha é uma lista vertical de exercícios com miniatura, séries, repetições e descanso editáveis por campos numéricos (`inputMode="numeric"`). Reordenar com botões "subir/descer" (sem depender de arrastar). Botão fixo "Adicionar exercício" acima da barra de navegação. Cronômetro de descanso opcional.

### PWA instalável

```json
// public/manifest.webmanifest
{
  "name": "Biblioteca Inteligente de Exercícios",
  "short_name": "Exercícios",
  "lang": "pt-BR",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#020617",
  "theme_color": "#020617",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable" }
  ]
}
```

Em `index.html`: `<link rel="manifest" href="/manifest.webmanifest" />`. Registrar um service worker que faz cache apenas do *app shell* (HTML, JS, CSS e ícones). **Nunca** colocar em cache `/api/*`, `/api/media` nem `/api/thumb`, para não expor dados nem encher o armazenamento do aparelho. Os vídeos já ganham velocidade pelo cache de disco do servidor.

### Desempenho no celular

- Miniaturas com no máximo 480 px de largura (geradas pelo `/api/thumb`) e `Cache-Control` longo, versionado pelo `md5`.
- Vídeos com `preload="metadata"`, nunca `auto` em listas. Na grade, só miniaturas, sem `<video>`.
- Dividir o código por aba com `React.lazy` e `Suspense`.
- Meta de performance: LCP abaixo de 2,5 s em 4G e rolagem a 60 fps na grade.

## 7. CRITÉRIOS DE ACEITE

- [ ] Com a pasta compartilhada com a conta de serviço, o status vira **Conectado** pela API real. Sem compartilhar, vira **Sem permissão** com a mensagem de solicitar acesso ao proprietário.
- [ ] Desligar a internet ou revogar a chave nunca resulta em "Conectado" nem em arquivos inventados.
- [ ] A sincronização lê **todas as páginas e subpastas** e o total do app bate com o total no Drive.
- [ ] Rodar a sincronização duas vezes seguidas: 0 novos, 0 alterados, nenhum arquivo rebaixado, sem duplicatas.
- [ ] Renomear ou substituir um arquivo no Drive aparece como "alterado". Excluir aparece como "removido" e o item sai da biblioteca sem apagar treinos que o usam.
- [ ] Vídeos tocam e permitem avançar no próprio app, no celular, sem abrir o Drive.
- [ ] Nenhuma rota `/api/*` responde sem autenticação.
- [ ] Em 360 px de largura não há rolagem horizontal da página. Nenhum texto abaixo de 12 px e nenhum alvo de toque abaixo de 44 px.
- [ ] A navegação inferior funciona com o polegar, respeita a safe area do iPhone e some a partir de `md`.
- [ ] O modal de exercício ocupa a tela toda no celular, o vídeo toca em loop e a ação "Adicionar ao treino" fica fixa na base.
- [ ] O app pode ser instalado na tela inicial (PWA) e abre em modo `standalone`.
- [ ] Lighthouse mobile: Acessibilidade ≥ 90 e Desempenho ≥ 80.
- [ ] Nenhum serviço pago é necessário: não há bucket de mídia, e com `MEDIA_MODE=embed` nenhum byte de vídeo passa pelo servidor.
- [ ] Reiniciar o servidor não apaga validações nem treinos (banco gratuito externo ou backup JSON restaurável).
- [ ] Estourar a cota do Gemini ou do Drive deixa itens pendentes e mostra aviso claro, sem erro 500 e sem dados falsos.
- [ ] MP4 de nome genérico (`Treinos (N).mp4`) recebe nome e categoria identificados a partir de um quadro; GIF de nome descritivo é identificado só pelo nome e pela subpasta.
- [ ] Duplicatas (`(1)`, mesmo md5) ficam ocultas por padrão e nada é apagado no Drive.
- [ ] O app inicia sem nenhuma variável preenchida e mostra o aviso de credencial do Drive.
- [ ] Preencher **só** `GOOGLE_API_KEY` (ou **só** a conta de serviço) basta para testar o acesso e sincronizar.
- [ ] Nenhuma variável além das credenciais é obrigatória; um `MEDIA_SIGNING_SECRET` fraco (ex.: só números curtos) é ignorado e substituído por um aleatório.
- [ ] Nenhuma chave aparece em logs, mensagens de erro, respostas da API ou no navegador.
- [ ] Testes (`vitest`) cobrindo `extractFolderId`, a lógica de upsert e remoção do sync, e o proxy de mídia com `Range`.

## 8. ORDEM DE ENTREGA

1. Remover mocks e fallbacks falsos e corrigir `test-access`.
2. Configuração mínima (seção 3-D), credencial do Drive (conta de serviço ou chave de API), `client.ts`, validação real de acesso e modo de custo zero (seção 3-B).
3. Migrações e sincronização incremental com progresso.
4. Rotas de mídia e miniaturas + player no front-end.
5. Autenticação das rotas.
6. Interface mobile-first (seção 6-B): navegação inferior, modal em tela cheia, safe area, PWA.
7. Identificação com o Gemini e tela de validação em um toque.
8. Modularização, testes e README.

Antes de codar, confirme o que já existe no repositório e **reaproveite**. Ao terminar, liste os arquivos alterados e como validar cada critério de aceite.
