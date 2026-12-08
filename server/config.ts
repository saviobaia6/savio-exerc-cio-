import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

interface FirebaseAppletConfig {
  projectId?: string;
}

function readFirebaseProjectIdFallback(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    return parsed.projectId?.trim() || 'gen-lang-client-0334744481';
  } catch {
    return 'gen-lang-client-0334744481';
  }
}

const pick = <T extends string>(v: string | undefined, allowed: readonly T[], def: T): T =>
  allowed.includes(v as T) ? (v as T) : def;

const cacheMb = (() => {
  const n = Number.parseInt(process.env.MEDIA_CACHE_MB ?? '', 10);
  return Number.isInteger(n) && n >= 50 && n <= 2000 ? n : 200;
})();

export function resolveSigningSecret(nodeEnv: string, rawSecret?: string): string {
  const envSecret = (rawSecret ?? '').trim();
  if (nodeEnv === 'production') {
    if (envSecret.length < 32) {
      throw new Error(
        'MEDIA_SIGNING_SECRET obrigatório em produção com pelo menos 32 caracteres para manter assinaturas persistentes.'
      );
    }
    return envSecret;
  }
  if (envSecret && envSecret.length < 32) {
    console.warn('MEDIA_SIGNING_SECRET fraco ignorado');
  }
  return envSecret.length >= 32 ? envSecret : crypto.randomBytes(32).toString('hex');
}

const currentNodeEnv = process.env.NODE_ENV?.trim() || 'development';
const signingSecret = resolveSigningSecret(currentNodeEnv, process.env.MEDIA_SIGNING_SECRET);

export interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  [key: string]: unknown;
}

export function parseServiceAccount(b64?: string): ServiceAccountCredentials | null {
  if (!b64 || b64.trim() === '' || b64.trim() === 'e30=') return null;
  try {
    const parsed = JSON.parse(Buffer.from(b64.trim(), 'base64').toString('utf8')) as Record<string, unknown>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.trim() !== '' &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.trim() !== ''
    ) {
      return parsed as ServiceAccountCredentials;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveWritableDataDir(): string {
  const candidates = [
    process.env.DATA_DIR?.trim(),
    '/tmp/data',
    path.resolve(process.cwd(), 'data'),
  ].filter((d): d is string => Boolean(d));

  for (const dir of candidates) {
    try {
      fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Try next fallback
    }
  }
  return path.resolve(process.cwd(), 'data');
}

const dataDir = resolveWritableDataDir();

const adminEmails = (process.env.ADMIN_EMAILS ?? '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

export const config = z
  .object({
    driveFolderId: z.string().regex(/^[A-Za-z0-9_-]{10,}$/),
    firebaseProjectId: z.string().min(1),
    mediaMode: z.enum(['auto', 'proxy', 'embed']),
    mediaCacheMb: z.number().int().min(50).max(2000),
    classifyWithImage: z.enum(['auto', 'true', 'false']),
    dataDir: z.string().min(1),
    geminiModel: z.string().min(1),
    nodeEnv: z.string().default('development'),
    disableHmr: z.boolean().default(false),
    port: z.number().int().min(1).max(65535).default(3000),
    adminEmails: z.array(z.string()),
  })
  .parse({
    driveFolderId: process.env.DRIVE_DEFAULT_FOLDER_ID?.trim() || '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX',
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID?.trim() || readFirebaseProjectIdFallback(),
    mediaMode: pick(process.env.MEDIA_MODE?.trim().toLowerCase(), ['auto', 'proxy', 'embed'] as const, 'auto'),
    mediaCacheMb: cacheMb,
    classifyWithImage: pick(
      process.env.CLASSIFY_WITH_IMAGE?.trim().toLowerCase(),
      ['auto', 'true', 'false'] as const,
      'auto'
    ),
    dataDir,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
    nodeEnv: currentNodeEnv,
    disableHmr: process.env.DISABLE_HMR === 'true',
    port: Number(process.env.PORT) || 3000,
    adminEmails,
  });

export type DriveAuthMode = 'service_account' | 'api_key' | 'none';

export function getServiceAccountCredentials(): ServiceAccountCredentials | null {
  return parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64);
}

export function getDriveApiKey(): string | null {
  const raw = (process.env.GOOGLE_API_KEY ?? '').trim();
  const key = raw.replace(/^["']|["']$/g, '').trim();
  return key || null;
}

export function getDriveAuthMode(): DriveAuthMode {
  if (getServiceAccountCredentials()) return 'service_account';
  if (getDriveApiKey()) return 'api_key';
  return 'none';
}

export function getGeminiApiKey(): string | null {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  return key || null;
}

export const secrets = {
  get serviceAccount() {
    return getServiceAccountCredentials();
  },
  get apiKey() {
    return getDriveApiKey();
  },
  signingSecret,
};
