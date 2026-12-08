import type Database from 'better-sqlite3';
import crypto from 'crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { Request, Response, NextFunction } from 'express';
import { config, secrets } from '../config.ts';

if (!getApps().length) {
  initializeApp({ projectId: config.firebaseProjectId });
}

const MEDIA_SECRET = secrets.signingSecret;

export type UserRole = 'admin' | 'student';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken | AuthenticatedUser;
  userRole?: UserRole;
}

export function ensureUserRecord(
  database: Database.Database,
  user: AuthenticatedUser,
  adminEmails: string[] = config.adminEmails
): UserRole {
  const email = user.email?.trim() || null;
  const emailLower = email?.toLowerCase() ?? '';
  const isListedAdmin = Boolean(emailLower && adminEmails.includes(emailLower));

  const tx = database.transaction((): UserRole => {
    const existing = database
      .prepare('SELECT uid, role FROM users WHERE uid = ?')
      .get(user.uid) as { uid: string; role: string } | undefined;

    let resolvedRole: UserRole;
    if (!existing) {
      const adminCount = (
        database.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
      ).c;
      resolvedRole = isListedAdmin || adminCount === 0 ? 'admin' : 'student';
      database
        .prepare(
          `INSERT INTO users (uid, email, display_name, photo_url, role, created_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        )
        .run(user.uid, email, user.name?.trim() || null, user.picture?.trim() || null, resolvedRole);
    } else {
      resolvedRole = isListedAdmin ? 'admin' : existing.role === 'admin' ? 'admin' : 'student';
      database
        .prepare(
          `UPDATE users SET
             email = COALESCE(?, email),
             display_name = COALESCE(?, display_name),
             photo_url = COALESCE(?, photo_url),
             role = ?,
             last_seen_at = CURRENT_TIMESTAMP
           WHERE uid = ?`
        )
        .run(email, user.name?.trim() || null, user.picture?.trim() || null, resolvedRole, user.uid);
    }

    if (resolvedRole === 'admin') {
      database.prepare('UPDATE workouts SET user_id = ? WHERE user_id IS NULL').run(user.uid);
    }

    return resolvedRole;
  });

  return tx();
}

export function signMediaParams(uid: string, ttlMs = 3600 * 1000): { uid: string; exp: number; sig: string } {
  const exp = Date.now() + ttlMs;
  const payload = `${uid}:${exp}`;
  const sig = crypto.createHmac('sha256', MEDIA_SECRET).update(payload).digest('hex');
  return { uid, exp, sig };
}

export function verifyMediaParams(uid: string, expStr: string, sig: string): boolean {
  const exp = Number(expStr);
  if (!uid || !Number.isFinite(exp) || Date.now() > exp || !sig) {
    return false;
  }
  const expected = crypto.createHmac('sha256', MEDIA_SECRET).update(`${uid}:${exp}`).digest('hex');
  const bufSig = Buffer.from(sig, 'utf8');
  const bufExp = Buffer.from(expected, 'utf8');
  if (bufSig.length !== bufExp.length) return false;
  return crypto.timingSafeEqual(bufSig, bufExp);
}

export type TokenVerifier = (token: string) => Promise<DecodedIdToken | AuthenticatedUser>;

export function createRequireUser(
  database?: Database.Database,
  verifyTokenFn: TokenVerifier = (token) => getAuth().verifyIdToken(token)
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
    if (!token) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    try {
      const decoded = await verifyTokenFn(token);
      req.user = decoded;
      if (database) {
        req.userRole = ensureUserRecord(database, decoded);
      }
      return next();
    } catch {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
  };
}

export const requireUser = createRequireUser();

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user?.uid) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  if (req.userRole !== 'admin') {
    return res.status(403).json({ error: 'Acesso restrito a administradores.' });
  }
  return next();
}

/**
 * Protege rotas de mídia/miniatura (<video src> e <img src>):
 * aceita Authorization: Bearer <idToken> OU assinatura HMAC curta (?uid=&exp=&sig=).
 */
export async function requireMediaAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const h = req.headers.authorization ?? '';
  const bearer = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (bearer) {
    try {
      req.user = await getAuth().verifyIdToken(bearer);
      return next();
    } catch {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
  }

  const uid = typeof req.query.uid === 'string' ? req.query.uid : '';
  const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
  const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

  if (verifyMediaParams(uid, exp, sig)) {
    req.user = { uid };
    return next();
  }

  return res.status(401).json({ error: 'Autenticação necessária para acessar mídia.' });
}
