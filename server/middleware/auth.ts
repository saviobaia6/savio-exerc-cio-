import crypto from 'crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { Request, Response, NextFunction } from 'express';

const projectId = process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0334744481';

if (!getApps().length) {
  initializeApp({ projectId });
}

const MEDIA_SECRET =
  process.env.MEDIA_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken | { uid: string };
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

export async function requireUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Não autenticado.' });
  }
  try {
    req.user = await getAuth().verifyIdToken(token);
    return next();
  } catch {
    return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }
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
