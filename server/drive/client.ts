import { GoogleAuth } from 'google-auth-library';
import {
  config,
  getDriveApiKey,
  getDriveAuthMode,
  getServiceAccountCredentials,
  type DriveAuthMode,
  type ServiceAccountCredentials,
} from '../config.ts';

export { getDriveAuthMode, type DriveAuthMode };

const FOLDER_ID_RE = /^[A-Za-z0-9_-]{10,}$/;
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export function extractFolderId(input: string): string {
  const m = input.match(/folders\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : input.trim();
  if (!FOLDER_ID_RE.test(id)) {
    throw new Error('ID de pasta do Google Drive inválido.');
  }
  return id;
}

export function isSupportedMediaMime(mimeType: string): boolean {
  return (
    mimeType.startsWith('video/') ||
    mimeType.startsWith('image/') ||
    mimeType === 'application/pdf'
  );
}

let cachedAuth: GoogleAuth | null = null;
let cachedCredKey: string | undefined = undefined;

function getCredentials(): ServiceAccountCredentials | null {
  return getServiceAccountCredentials();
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

export type DriveStatusInfo = {
  authenticated: boolean;
  method: 'service_account' | 'api_key' | 'unconfigured';
  clientEmail: string | null;
  message: string;
};

export function getDriveStatus(): DriveStatusInfo {
  const info = getServiceAccountInfo();
  if (info.mode === 'service_account') {
    return {
      authenticated: true,
      method: 'service_account',
      clientEmail: info.clientEmail,
      message: 'Autenticado via Conta de Serviço (drive.readonly).',
    };
  }
  if (info.mode === 'api_key') {
    const apiKey = getDriveApiKey() ?? '';
    if (apiKey.startsWith('AQ.')) {
      return {
        authenticated: false,
        method: 'api_key',
        clientEmail: null,
        message:
          "A chave configurada em GOOGLE_API_KEY começa com 'AQ.' (chave do Gemini/AI Studio) e não funciona na Google Drive API. Use uma chave do Google Cloud ('AIza...') com a Google Drive API ativada ou uma Conta de Serviço.",
      };
    }
    return {
      authenticated: true,
      method: 'api_key',
      clientEmail: null,
      message: 'Autenticado via GOOGLE_API_KEY (somente leitura para pastas públicas).',
    };
  }
  return {
    authenticated: false,
    method: 'unconfigured',
    clientEmail: null,
    message: 'Configure GOOGLE_API_KEY ou GOOGLE_SERVICE_ACCOUNT_JSON_B64 no servidor.',
  };
}

export function redactDriveKeyFromText(text: string): string {
  return text.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
}

interface GoogleApiErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    errors?: Array<{ reason?: string; message?: string; domain?: string }>;
  };
}

async function parseGoogleDriveError(res: Response): Promise<{ reason: string; detail: string }> {
  try {
    const raw = await res.clone().text();
    const parsed = JSON.parse(raw) as GoogleApiErrorBody;
    const reason = parsed.error?.errors?.[0]?.reason || parsed.error?.status || '';
    const detail = redactDriveKeyFromText(parsed.error?.message || parsed.error?.errors?.[0]?.message || '');
    return { reason, detail };
  } catch {
    return { reason: '', detail: '' };
  }
}

function explainDriveAuthOrPermissionFailure(
  status: number,
  mode: DriveAuthMode,
  reason: string,
  detail: string,
  clientEmail: string | null
): string {
  const combined = `${reason} ${detail}`.toLowerCase();
  if (combined.includes('accessnotconfigured') || combined.includes('has not been used in project') || combined.includes('it is disabled')) {
    return 'A Google Drive API não está ativada no projeto desta chave. Ative "Google Drive API" em APIs e Serviços no Google Cloud Console.';
  }
  if (combined.includes('referer') || combined.includes('referrer')) {
    return 'A chave de API possui restrição por site (HTTP referer), o que bloqueia chamadas feitas pelo servidor. Remova a restrição de referenciador no Google Cloud Console.';
  }
  if (combined.includes('api_key_invalid') || combined.includes('api key not valid') || combined.includes('api keys are not supported')) {
    return 'Chave de API inválida para a Google Drive API. Gere uma chave no Google Cloud Console (prefixo AIza...) com acesso à Google Drive API ou use Conta de Serviço.';
  }
  if (status === 401) {
    return mode === 'api_key'
      ? `Chave de API do Google inválida ou sem acesso à Drive API.${detail ? ` (${detail})` : ''}`
      : `Credencial de conta de serviço inválida ou expirada.${detail ? ` (${detail})` : ''}`;
  }
  if (status === 403 || status === 404) {
    const emailHint = clientEmail ? ` (${clientEmail})` : '';
    return mode === 'api_key'
      ? `Sem permissão. A pasta precisa estar com o link aberto para qualquer pessoa (Leitor).${detail ? ` (${detail})` : ''}`
      : `Sem permissão. Compartilhe a pasta com a conta de serviço${emailHint} ou deixe o link aberto para qualquer pessoa.`;
  }
  return detail || `Google Drive respondeu HTTP ${status}.`;
}

function getAuthClient(): GoogleAuth {
  const creds = getCredentials();
  if (!creds) {
    throw new DriveError(
      503,
      'Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor'
    );
  }
  const credKey = `${creds.client_email}:${creds.private_key.slice(0, 32)}`;
  if (!cachedAuth || cachedCredKey !== credKey) {
    cachedCredKey = credKey;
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
    const apiKey = getDriveApiKey()!;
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

export interface DriveListParams {
  q: string;
  pageSize?: number;
  fields: string;
  orderBy?: string;
  pageToken?: string;
  supportsAllDrives?: boolean;
  includeItemsFromAllDrives?: boolean;
}

export interface DriveClient {
  mode: Exclude<DriveAuthMode, 'none'>;
  clientEmail: string | null;
  files: {
    list: (params: DriveListParams) => Promise<{ nextPageToken?: string; files?: DriveFile[] }>;
    getMedia: (fileId: string, range?: string) => Promise<Response>;
    getMetadata: (fileId: string, fields: string) => Promise<Response>;
  };
}

/**
 * Inicializa o cliente do Google Drive com prioridade:
 * 1) GOOGLE_SERVICE_ACCOUNT_JSON_B64 (GoogleAuth com drive.readonly)
 * 2) GOOGLE_API_KEY (Drive API v3 para pastas compartilhadas com o link)
 * Fallback: erro explícito orientando configurar uma das credenciais.
 */
export function getDriveClient(fetchImpl: typeof fetch = fetch): DriveClient {
  const mode = getDriveAuthMode();
  if (mode === 'none') {
    throw new DriveError(
      503,
      'Credencial do Google Drive não configurada. Configure GOOGLE_API_KEY ou GOOGLE_SERVICE_ACCOUNT_JSON_B64 no servidor.'
    );
  }

  const creds = mode === 'service_account' ? getCredentials() : null;

  return {
    mode,
    clientEmail: creds?.client_email ?? null,
    files: {
      async list(params: DriveListParams) {
        const search = new URLSearchParams({
          q: params.q,
          pageSize: String(params.pageSize ?? 1000),
          fields: params.fields,
          supportsAllDrives: String(params.supportsAllDrives ?? true),
          includeItemsFromAllDrives: String(params.includeItemsFromAllDrives ?? true),
        });
        if (params.orderBy) search.set('orderBy', params.orderBy);
        if (params.pageToken) search.set('pageToken', params.pageToken);

        const res = await driveGet(
          `https://www.googleapis.com/drive/v3/files?${search.toString()}`,
          {},
          fetchImpl
        );
        if (res.status === 429) {
          throw new DriveError(429, 'Limite de uso do Google atingido, tente mais tarde');
        }
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          const { reason, detail } = await parseGoogleDriveError(res);
          throw new DriveError(
            res.status,
            explainDriveAuthOrPermissionFailure(res.status, mode, reason, detail, creds?.client_email ?? null)
          );
        }
        if (!res.ok) {
          const { detail } = await parseGoogleDriveError(res);
          throw new DriveError(res.status, `Falha ao listar pasta (HTTP ${res.status})${detail ? `: ${detail}` : '.'}`);
        }
        return (await res.json()) as { nextPageToken?: string; files?: DriveFile[] };
      },
      async getMedia(fileId: string, range?: string) {
        return driveGet(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
          range ? { headers: { Range: range } } : {},
          fetchImpl
        );
      },
      async getMetadata(fileId: string, fields: string) {
        return driveGet(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`,
          {},
          fetchImpl
        );
      },
    },
  };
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

export type MediaMode = 'proxy' | 'embed' | 'auto';

export function getMediaMode(): MediaMode {
  return config.mediaMode;
}

export function isPublicLink(file: DriveFile): boolean {
  return Boolean(file.permissions?.some((p) => p.type === 'anyone')) || getDriveAuthMode() === 'api_key';
}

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

  if (info.mode === 'api_key' && driveGetFn === driveGet) {
    const apiKey = getDriveApiKey() ?? '';
    if (apiKey.startsWith('AQ.')) {
      return {
        status: 'Erro de acesso',
        httpStatus: 401,
        message:
          "A chave configurada em GOOGLE_API_KEY começa com 'AQ.' (chave do Gemini/AI Studio) e não funciona na Google Drive API. Crie uma chave de API do Google Cloud (prefixo 'AIza...') com a Google Drive API ativada ou configure GOOGLE_SERVICE_ACCOUNT_JSON_B64.",
      };
    }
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
    const { reason, detail } = await parseGoogleDriveError(res);
    return {
      status: 'Erro de acesso',
      httpStatus: 401,
      message: explainDriveAuthOrPermissionFailure(401, info.mode, reason, detail, info.clientEmail),
    };
  }
  if (res.status === 403 || res.status === 404) {
    const { reason, detail } = await parseGoogleDriveError(res);
    return {
      status: 'Sem permissão',
      httpStatus: res.status,
      message: explainDriveAuthOrPermissionFailure(res.status, info.mode, reason, detail, info.clientEmail),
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
    const { reason, detail } = await parseGoogleDriveError(res);
    return {
      status: 'Erro de acesso',
      httpStatus: res.status >= 500 ? res.status : 502,
      message: explainDriveAuthOrPermissionFailure(res.status, info.mode, reason, detail, info.clientEmail),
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

export type DriveMediaItem = DriveFile & { path: string };

/**
 * Percorre recursivamente uma pasta e todas as suas subpastas no Google Drive,
 * tratando paginação completa (nextPageToken), Drives Compartilhados, atalhos e
 * aceitando image/*, video/* e application/pdf.
 */
export async function* listFilesInFolderRecursive(
  drive: DriveClient,
  rootFolderId: string,
  currentPath = '',
  onFolderVisited?: (foldersVisited: number, folderPath: string) => void
): AsyncGenerator<DriveMediaItem> {
  if (!FOLDER_ID_RE.test(rootFolderId)) {
    throw new DriveError(400, 'ID de pasta do Google Drive inválido.');
  }

  const stack: Array<{ id: string; path: string }> = [{ id: rootFolderId, path: currentPath }];
  const visited = new Set<string>();
  let foldersVisited = 0;

  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    foldersVisited += 1;
    onFolderVisited?.(foldersVisited, cur.path);

    let pageToken: string | undefined;
    do {
      const data = await drive.files.list({
        q: `'${cur.id}' in parents and trashed = false`,
        pageSize: 1000,
        fields: FIELDS,
        orderBy: 'name',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        pageToken,
      });

      for (const f of data.files ?? []) {
        let targetId = f.id;
        let targetMime = f.mimeType;

        if (f.mimeType === SHORTCUT_MIME && f.shortcutDetails?.targetId) {
          targetId = f.shortcutDetails.targetId;
          targetMime = f.shortcutDetails.targetMimeType || f.mimeType;
        }

        if (targetMime === FOLDER_MIME) {
          if (!visited.has(targetId)) {
            stack.push({
              id: targetId,
              path: cur.path ? `${cur.path}/${f.name}` : f.name,
            });
          }
        } else if (isSupportedMediaMime(targetMime)) {
          yield { ...f, id: targetId, mimeType: targetMime, path: cur.path };
        }
      }

      pageToken = data.nextPageToken;
    } while (pageToken);
  }
}

/** Percorre a pasta e TODAS as subpastas recursivamente usando o cliente configurado no servidor. */
export async function* walkMedia(
  rootId: string,
  onFolderVisited?: (foldersVisited: number, folderPath: string) => void
): AsyncGenerator<DriveMediaItem> {
  const drive = getDriveClient();
  yield* listFilesInFolderRecursive(drive, rootId, '', onFolderVisited);
}

/** Busca metadados atualizados (ex.: thumbnailLink) de um arquivo. */
export async function getDriveFileThumbnailLink(fileId: string): Promise<string | null> {
  const drive = getDriveClient();
  const res = await drive.files.getMetadata(fileId, 'thumbnailLink');
  if (!res.ok) return null;
  const data = (await res.json()) as { thumbnailLink?: string };
  return data.thumbnailLink ?? null;
}

/** Baixa ou faz stream de mídia (com suporte a Range) para servir pelo app. */
export async function openMedia(fileId: string, range?: string): Promise<Response> {
  const drive = getDriveClient();
  return drive.files.getMedia(fileId, range);
}
