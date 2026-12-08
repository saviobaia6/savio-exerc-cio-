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

export type DriveAuthMode = 'service_account' | 'api_key' | 'none';

interface ServiceAccountCredentials {
  client_email?: string;
  private_key?: string;
  [key: string]: unknown;
}

function parseServiceAccountCredentials(): ServiceAccountCredentials | null {
  const b64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim();
  if (!b64 || b64 === 'e30=') return null;
  try {
    const raw = Buffer.from(b64, 'base64').toString('utf8');
    const parsed = JSON.parse(raw) as ServiceAccountCredentials;
    if (
      typeof parsed.client_email !== 'string' ||
      !parsed.client_email.trim() ||
      typeof parsed.private_key !== 'string' ||
      !parsed.private_key.trim()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let cachedAuth: GoogleAuth | null = null;
let cachedRawB64: string | undefined = undefined;
let cachedCreds: ServiceAccountCredentials | null = null;

function getCredentials(): ServiceAccountCredentials | null {
  const rawB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim() ?? '';
  if (cachedRawB64 !== rawB64) {
    cachedRawB64 = rawB64;
    cachedCreds = parseServiceAccountCredentials();
    cachedAuth = null;
  }
  return cachedCreds;
}

function getGoogleApiKey(): string | null {
  const key = process.env.GOOGLE_API_KEY?.trim();
  return key ? key : null;
}

export function getDriveAuthMode(): DriveAuthMode {
  if (getCredentials()) return 'service_account';
  if (getGoogleApiKey()) return 'api_key';
  return 'none';
}

export function getServiceAccountInfo(): {
  configured: boolean;
  mode: DriveAuthMode;
  clientEmail: string | null;
} {
  const creds = getCredentials();
  const mode = getDriveAuthMode();
  return {
    configured: mode !== 'none',
    mode,
    clientEmail: creds?.client_email ?? null,
  };
}

export function redactDriveKeyFromText(text: string): string {
  return text.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
}

function getAuthClient(): GoogleAuth {
  const creds = getCredentials();
  if (!creds) {
    throw new DriveError(
      503,
      'Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor'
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
    super(redactDriveKeyFromText(message));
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

export async function driveGet(
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const mode = getDriveAuthMode();
  const headers = new Headers(init.headers);

  if (mode === 'service_account') {
    const token = await driveToken();
    headers.set('Authorization', `Bearer ${token}`);
    return fetchImpl(url, { ...init, headers });
  }

  if (mode === 'api_key') {
    const apiKey = getGoogleApiKey()!;
    headers.delete('Authorization');
    const parsedUrl = new URL(url);
    parsedUrl.searchParams.set('key', apiKey);
    return fetchImpl(parsedUrl.toString(), { ...init, headers });
  }

  throw new DriveError(
    503,
    'Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor'
  );
}

/** Busca uma URL de miniatura (thumbnailLink) respeitando o modo ativo, sem expor chave nem enviar Bearer no modo API Key. */
export async function fetchDriveThumbnail(thumbnailUrl: string): Promise<Response> {
  const mode = getDriveAuthMode();
  if (mode === 'service_account') {
    const token = await driveToken().catch(() => null);
    return fetch(thumbnailUrl, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
  }
  return fetch(thumbnailUrl);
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
  permissions?: Array<{ id?: string; type?: string; role?: string }>;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
  videoMediaMetadata?: { durationMillis?: string; width?: number; height?: number };
  imageMediaMetadata?: { width?: number; height?: number };
};

export type MediaMode = 'proxy' | 'embed' | 'auto';

export function getMediaMode(): MediaMode {
  const raw = (process.env.MEDIA_MODE || 'proxy').trim().toLowerCase();
  if (raw === 'embed' || raw === 'auto') return raw;
  return 'proxy';
}

export function isPublicLink(file: DriveFile): boolean {
  return Boolean(file.permissions?.some((p) => p.type === 'anyone')) || getDriveAuthMode() === 'api_key';
}

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export type FolderAccessResult =
  | { status: 'Conectado'; name: string; shared: boolean; ownedByMe: boolean }
  | { status: 'Sem permissão' | 'Erro de acesso'; httpStatus: number; message: string };

/** Valida o acesso EFETIVO à pasta pela API do Google Drive (não basta ter o link). */
export async function checkFolderAccess(
  folderId: string,
  driveGetFn: (url: string, init?: RequestInit) => Promise<Response> = driveGet
): Promise<FolderAccessResult> {
  if (!FOLDER_ID_RE.test(folderId)) {
    return {
      status: 'Erro de acesso',
      httpStatus: 400,
      message: 'ID de pasta do Google Drive inválido.',
    };
  }

  const info = getServiceAccountInfo();
  if (!info.configured && driveGetFn === driveGet) {
    return {
      status: 'Erro de acesso',
      httpStatus: 503,
      message: 'Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor',
    };
  }

  let res: Response;
  try {
    res = await driveGetFn(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}` +
        `?fields=id,name,mimeType,shared,ownedByMe,capabilities(canListChildren)&supportsAllDrives=true`
    );
  } catch {
    return {
      status: 'Erro de acesso',
      httpStatus: 502,
      message: 'Falha de comunicação com a API do Google Drive.',
    };
  }

  if (res.status === 401) {
    return {
      status: 'Erro de acesso',
      httpStatus: 401,
      message:
        info.mode === 'api_key'
          ? 'Chave de API do Google inválida ou sem acesso à Drive API.'
          : 'Credencial de conta de serviço inválida ou expirada.',
    };
  }
  if (res.status === 403 || res.status === 404) {
    const emailHint = info.clientEmail ? ` (${info.clientEmail})` : '';
    return {
      status: 'Sem permissão',
      httpStatus: res.status,
      message:
        info.mode === 'api_key'
          ? 'Sem permissão. A pasta precisa estar com o link aberto para qualquer pessoa (Leitor).'
          : `Sem permissão. Compartilhe a pasta com a conta de serviço${emailHint} ou deixe o link aberto para qualquer pessoa.`,
    };
  }
  if (res.status === 429) {
    return {
      status: 'Erro de acesso',
      httpStatus: 429,
      message: 'Limite de uso do Google atingido, tente mais tarde',
    };
  }
  if (!res.ok) {
    return {
      status: 'Erro de acesso',
      httpStatus: res.status >= 500 ? res.status : 502,
      message: `Google Drive respondeu HTTP ${res.status}.`,
    };
  }

  const f = (await res.json()) as {
    name: string;
    mimeType: string;
    shared?: boolean;
    ownedByMe?: boolean;
    capabilities?: { canListChildren?: boolean };
  };

  if (f.mimeType !== FOLDER_MIME) {
    return {
      status: 'Erro de acesso',
      httpStatus: 400,
      message: 'O ID informado não é uma pasta do Google Drive.',
    };
  }
  if (f.capabilities?.canListChildren === false || (info.mode === 'service_account' && !f.capabilities?.canListChildren)) {
    return {
      status: 'Sem permissão',
      httpStatus: 403,
      message: 'Sem permissão para listar arquivos desta pasta.',
    };
  }

  return {
    status: 'Conectado',
    name: f.name,
    shared: Boolean(f.shared),
    ownedByMe: Boolean(f.ownedByMe),
  };
}

const FIELDS =
  'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,thumbnailLink,webViewLink,permissions(type,role),' +
  'shortcutDetails(targetId,targetMimeType),videoMediaMetadata(durationMillis,width,height),imageMediaMetadata(width,height))';

async function* listChildren(folderId: string): AsyncGenerator<DriveFile> {
  if (!FOLDER_ID_RE.test(folderId)) {
    throw new DriveError(400, 'ID de pasta do Google Drive inválido.');
  }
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
    if (res.status === 429) {
      throw new DriveError(429, 'Limite de uso do Google atingido, tente mais tarde');
    }
    if (res.status === 403 || res.status === 404) {
      throw new DriveError(res.status, 'Sem permissão para listar a pasta (verifique o compartilhamento).');
    }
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
