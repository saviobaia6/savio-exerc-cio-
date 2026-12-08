import { GoogleAuth } from 'google-auth-library';

const FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,}$/;

export function extractFolderId(input: string): string {
  const m = input.match(/folders\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : input.trim();
  if (!FOLDER_ID_RE.test(id)) {
    throw new Error('ID de pasta do Google Drive inválido.');
  }
  return id;
}

interface ServiceAccountCredentials {
  client_email?: string;
  private_key?: string;
  [key: string]: unknown;
}

function parseServiceAccountCredentials(): ServiceAccountCredentials | null {
  const b64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim();
  if (!b64) return null;
  try {
    const raw = Buffer.from(b64, 'base64').toString('utf8');
    const parsed = JSON.parse(raw) as ServiceAccountCredentials;
    if (!parsed.client_email || !parsed.private_key) return null;
    return parsed;
  } catch {
    return null;
  }
}

let cachedAuth: GoogleAuth | null = null;
let cachedCreds: ServiceAccountCredentials | null | undefined = undefined;

function getCredentials(): ServiceAccountCredentials | null {
  if (cachedCreds === undefined) {
    cachedCreds = parseServiceAccountCredentials();
  }
  return cachedCreds;
}

export function getServiceAccountInfo(): { configured: boolean; clientEmail: string | null } {
  const creds = getCredentials();
  return {
    configured: Boolean(creds),
    clientEmail: creds?.client_email ?? null,
  };
}

function getAuthClient(): GoogleAuth {
  const creds = getCredentials();
  if (!creds) {
    throw new DriveError(
      503,
      'Conta de serviço não configurada. Defina GOOGLE_SERVICE_ACCOUNT_JSON_B64 nas variáveis de ambiente.'
    );
  }
  if (!cachedAuth) {
    cachedAuth = new GoogleAuth({
      credentials: creds,
      scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    });
  }
  return cachedAuth;
}

export class DriveError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function driveToken(): Promise<string> {
  const auth = getAuthClient();
  const token = await auth.getAccessToken();
  if (!token) {
    throw new DriveError(401, 'Não foi possível obter token da conta de serviço.');
  }
  return token;
}

export async function driveGet(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await driveToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
  videoMediaMetadata?: { durationMillis?: string; width?: number; height?: number };
  imageMediaMetadata?: { width?: number; height?: number };
};

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export type FolderAccessResult =
  | { status: 'Conectado'; name: string; shared: boolean; ownedByMe: boolean }
  | { status: 'Sem permissão' | 'Erro de acesso'; message: string };

/** Valida o acesso EFETIVO à pasta pela API do Google Drive (não basta ter o link). */
export async function checkFolderAccess(folderId: string): Promise<FolderAccessResult> {
  const info = getServiceAccountInfo();
  if (!info.configured) {
    return {
      status: 'Erro de acesso',
      message: 'Conta de serviço não configurada no servidor (GOOGLE_SERVICE_ACCOUNT_JSON_B64).',
    };
  }

  let res: Response;
  try {
    res = await driveGet(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}` +
        `?fields=id,name,mimeType,shared,ownedByMe,capabilities(canListChildren)&supportsAllDrives=true`
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Falha de rede ao acessar Google Drive.';
    return { status: 'Erro de acesso', message: msg };
  }

  if (res.status === 401) {
    return { status: 'Erro de acesso', message: 'Credencial de conta de serviço inválida ou expirada.' };
  }
  if (res.status === 403 || res.status === 404) {
    const emailHint = info.clientEmail ? ` (${info.clientEmail})` : '';
    return {
      status: 'Sem permissão',
      message: `Sem acesso à pasta. Peça ao proprietário para compartilhar a pasta com o e-mail da conta de serviço${emailHint} como Leitor.`,
    };
  }
  if (!res.ok) {
    return { status: 'Erro de acesso', message: `Google Drive respondeu HTTP ${res.status}.` };
  }

  const f = (await res.json()) as {
    name: string;
    mimeType: string;
    shared?: boolean;
    ownedByMe?: boolean;
    capabilities?: { canListChildren?: boolean };
  };

  if (f.mimeType !== FOLDER_MIME) {
    return { status: 'Erro de acesso', message: 'O ID informado não é uma pasta do Google Drive.' };
  }
  if (!f.capabilities?.canListChildren) {
    return { status: 'Sem permissão', message: 'Sem permissão para listar arquivos desta pasta.' };
  }

  return {
    status: 'Conectado',
    name: f.name,
    shared: Boolean(f.shared),
    ownedByMe: Boolean(f.ownedByMe),
  };
}

const FIELDS =
  'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,thumbnailLink,webViewLink,' +
  'shortcutDetails(targetId,targetMimeType),videoMediaMetadata(durationMillis,width,height),imageMediaMetadata(width,height))';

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
    if (!res.ok) {
      throw new DriveError(res.status, `Falha ao listar pasta ${folderId} (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { nextPageToken?: string; files?: DriveFile[] };
    for (const f of data.files ?? []) {
      yield f;
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
}

/** Percorre a pasta e TODAS as subpastas recursivamente, devolvendo vídeos e imagens. */
export async function* walkMedia(rootId: string): AsyncGenerator<DriveFile & { path: string }> {
  const stack: Array<{ id: string; path: string }> = [{ id: rootId, path: '' }];
  const visited = new Set<string>();

  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);

    for await (const f of listChildren(cur.id)) {
      let targetId = f.id;
      let targetMime = f.mimeType;

      if (f.mimeType === 'application/vnd.google-apps.shortcut' && f.shortcutDetails?.targetId) {
        targetId = f.shortcutDetails.targetId;
        targetMime = f.shortcutDetails.targetMimeType || f.mimeType;
      }

      if (targetMime === FOLDER_MIME) {
        if (!visited.has(targetId)) {
          stack.push({ id: targetId, path: cur.path ? `${cur.path}/${f.name}` : f.name });
        }
      } else if (targetMime.startsWith('video/') || targetMime.startsWith('image/')) {
        yield { ...f, id: targetId, mimeType: targetMime, path: cur.path };
      }
    }
  }
}

/** Busca metadados atualizados (ex.: thumbnailLink) de um arquivo. */
export async function getDriveFileThumbnailLink(fileId: string): Promise<string | null> {
  const res = await driveGet(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink&supportsAllDrives=true`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { thumbnailLink?: string };
  return data.thumbnailLink ?? null;
}

/** Baixa ou faz stream de mídia (com suporte a Range) para servir pelo app. */
export async function openMedia(fileId: string, range?: string): Promise<Response> {
  return driveGet(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    range ? { headers: { Range: range } } : {}
  );
}
