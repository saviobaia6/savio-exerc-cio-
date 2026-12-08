import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Readable } from 'stream';
import { Router, type Request, type Response } from 'express';
import sharp from 'sharp';
import { config } from '../config.ts';
import { db, THUMB_CACHE_DIR, MEDIA_CACHE_DIR } from '../db/index.ts';
import { setAppMeta } from '../db/backup.ts';
import { openMedia, getDriveFileThumbnailLink, fetchDriveThumbnail, getDriveAuthMode } from '../drive/client.ts';
import { requireMediaAuth } from '../middleware/auth.ts';

const execFileAsync = promisify(execFile);

export const mediaRouter = Router();

const NEUTRAL_VIDEO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#0f172a"/>
  <rect x="200" y="95" width="80" height="80" rx="16" fill="#1e293b" stroke="#334155" stroke-width="2"/>
  <polygon points="230,118 230,152 258,135" fill="#38bdf8"/>
</svg>`;

const NEUTRAL_IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#0f172a"/>
  <rect x="200" y="95" width="80" height="80" rx="16" fill="#1e293b" stroke="#334155" stroke-width="2"/>
  <circle cx="226" cy="121" r="7" fill="#a855f7"/>
  <path d="M212 158 L234 134 L248 148 L256 140 L268 158 Z" fill="#a855f7"/>
</svg>`;

const NEUTRAL_PDF_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#0f172a"/>
  <rect x="195" y="88" width="90" height="94" rx="14" fill="#1e293b" stroke="#334155" stroke-width="2"/>
  <text x="240" y="143" text-anchor="middle" font-family="system-ui,sans-serif" font-size="24" font-weight="700" fill="#f43f5e">PDF</text>
</svg>`;

function safeCacheKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function getMaxMediaCacheBytes(): number {
  return config.mediaCacheMb * 1024 * 1024;
}

export function enforceMediaCacheLimit(dir: string = MEDIA_CACHE_DIR, maxBytes: number = getMaxMediaCacheBytes()): void {
  try {
    if (!fs.existsSync(dir)) return;
    const entries = fs
      .readdirSync(dir)
      .map((name) => {
        const full = path.join(dir, name);
        try {
          const st = fs.statSync(full);
          return st.isFile() ? { full, size: st.size, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; size: number; mtimeMs: number } => x !== null);

    let total = entries.reduce((acc, e) => acc + e.size, 0);
    if (total <= maxBytes) return;

    // Sort oldest accessed/modified first (LRU eviction)
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of entries) {
      if (total <= maxBytes) break;
      try {
        fs.unlinkSync(entry.full);
        total -= entry.size;
      } catch {
        // Ignore individual unlink failures
      }
    }
  } catch {
    // Non-fatal
  }
}

export interface MediaHandlerDeps {
  database?: import('better-sqlite3').Database;
  openMediaFn?: typeof openMedia;
}

export function createMediaStreamHandler(deps: MediaHandlerDeps = {}) {
  const database = deps.database ?? db;
  const openMediaFn = deps.openMediaFn ?? openMedia;

  return async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    const row = database
      .prepare(
        `SELECT drive_mime_type, drive_md5, drive_size FROM exercises WHERE drive_file_id = ? AND availability != 'removido'`
      )
      .get(fileId) as { drive_mime_type: string | null; drive_md5: string | null; drive_size: number | null } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Mídia não encontrada no catálogo.' });
    }

    const cacheName = safeCacheKey(`${fileId}-${row.drive_md5 || 'nomd5'}`);
    const cachedFilePath = path.join(MEDIA_CACHE_DIR, cacheName);
    if (fs.existsSync(cachedFilePath)) {
      try {
        const now = new Date();
        fs.utimesSync(cachedFilePath, now, now);
      } catch {
        // Ignore utimes failure
      }
      if (row.drive_mime_type) {
        res.setHeader('Content-Type', row.drive_mime_type);
      }
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.sendFile(cachedFilePath);
    }

    let upstream: globalThis.Response;
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    try {
      upstream = await openMediaFn(fileId, rangeHeader);
    } catch {
      return res.status(502).json({ error: 'Erro temporário ao acessar mídia no Google Drive.' });
    }

    if (upstream.status === 403 || upstream.status === 429) {
      const quotaMsg = 'Mídia temporariamente indisponível (limite do Google). Tente novamente mais tarde.';
      try {
        setAppMeta(database, 'drive_last_quota_error', `${quotaMsg} (HTTP ${upstream.status})`);
      } catch {
        // Ignore meta write error if test DB lacks table
      }
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: quotaMsg });
    }

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status === 404 ? 404 : 502).end();
    }

    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (!upstream.headers.get('content-type') && row.drive_mime_type) {
      res.setHeader('Content-Type', row.drive_mime_type);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (!upstream.body) {
      return res.status(502).end();
    }

    const body = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    req.on('close', () => {
      body.destroy();
    });

    // Optionally persist full non-ranged files <= 20MB to disk cache with LRU eviction
    const contentLen = Number(upstream.headers.get('content-length') || row.drive_size || 0);
    const shouldCache = !rangeHeader && upstream.status === 200 && contentLen > 0 && contentLen <= 20 * 1024 * 1024;
    if (shouldCache) {
      const tmpPath = `${cachedFilePath}.tmp-${Date.now()}`;
      try {
        const fileStream = fs.createWriteStream(tmpPath);
        body.on('data', (chunk) => fileStream.write(chunk));
        body.on('end', () => {
          fileStream.end(() => {
            try {
              fs.renameSync(tmpPath, cachedFilePath);
              enforceMediaCacheLimit();
            } catch {
              try {
                fs.unlinkSync(tmpPath);
              } catch {
                // ignore
              }
            }
          });
        });
        body.on('error', () => {
          fileStream.destroy();
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // ignore
          }
        });
      } catch {
        // Proceed streaming without caching
      }
    }

    body.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    body.pipe(res);
  };
}

mediaRouter.get('/media/:fileId', requireMediaAuth, createMediaStreamHandler());

mediaRouter.get('/thumb/:fileId', requireMediaAuth, async (req: Request, res: Response) => {
  const fileId = String(req.params.fileId || '');
  const row = db
    .prepare(
      `SELECT media_type, drive_md5, drive_mime_type FROM exercises WHERE drive_file_id = ? AND availability != 'removido'`
    )
    .get(fileId) as { media_type: string; drive_md5: string | null; drive_mime_type: string | null } | undefined;

  if (!row) {
    return res.status(404).end();
  }

  const cacheKey = safeCacheKey(row.drive_md5 || fileId);
  const thumbPath = path.join(THUMB_CACHE_DIR, `${cacheKey}.jpg`);

  if (fs.existsSync(thumbPath)) {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=604800');
    return res.sendFile(thumbPath);
  }

  try {
    let rawImgBuf: Buffer | null = null;

    if (row.media_type === 'image') {
      const imgRes = await openMedia(fileId);
      if (imgRes.status === 403 || imgRes.status === 429) {
        setAppMeta(db, 'drive_last_quota_error', `Limite do Google ao gerar miniatura (HTTP ${imgRes.status}).`);
      } else if (imgRes.ok) {
        rawImgBuf = Buffer.from(await imgRes.arrayBuffer());
      }
    } else {
      if (getDriveAuthMode() === 'service_account') {
        const thumbLink = await getDriveFileThumbnailLink(fileId);
        if (thumbLink) {
          const hiResLink = thumbLink.replace(/=s\d+$/, '=s480');
          const tRes = await fetchDriveThumbnail(hiResLink);
          if (tRes.ok) {
            rawImgBuf = Buffer.from(await tRes.arrayBuffer());
          }
        }
      }

      if (!rawImgBuf) {
        const pubRes = await fetch(
          `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w480`
        );
        if (pubRes.ok && (pubRes.headers.get('content-type') || '').startsWith('image/')) {
          rawImgBuf = Buffer.from(await pubRes.arrayBuffer());
        }
      }

      if (!rawImgBuf && row.media_type === 'video') {
        try {
          const tempVideo = path.join(THUMB_CACHE_DIR, `${cacheKey}_tmp_vid`);
          const vidRes = await openMedia(fileId, 'bytes=0-4194303');
          if (vidRes.ok || vidRes.status === 206) {
            fs.writeFileSync(tempVideo, Buffer.from(await vidRes.arrayBuffer()));
            await execFileAsync('ffmpeg', [
              '-y',
              '-ss',
              '1',
              '-i',
              tempVideo,
              '-vf',
              'scale=480:-2',
              '-frames:v',
              '1',
              '-q:v',
              '3',
              thumbPath,
            ]);
            fs.unlinkSync(tempVideo);
            if (fs.existsSync(thumbPath)) {
              res.setHeader('Content-Type', 'image/jpeg');
              res.setHeader('Cache-Control', 'private, max-age=604800');
              return res.sendFile(thumbPath);
            }
          }
        } catch {
          // ffmpeg not available or failed; fall through to SVG placeholder
        }
      }
    }

    if (rawImgBuf && rawImgBuf.length > 0) {
      const processed = await sharp(rawImgBuf)
        .resize({ width: 480, withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();

      fs.writeFileSync(thumbPath, processed);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=604800');
      return res.send(processed);
    }
  } catch {
    // Fall through to neutral SVG placeholder
  }

  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.send(
    row.media_type === 'pdf'
      ? NEUTRAL_PDF_SVG
      : row.media_type === 'image'
      ? NEUTRAL_IMAGE_SVG
      : NEUTRAL_VIDEO_SVG
  );
});
