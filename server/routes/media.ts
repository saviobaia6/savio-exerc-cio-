import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Readable } from 'stream';
import { Router, type Request, type Response } from 'express';
import sharp from 'sharp';
import { db, THUMB_CACHE_DIR, MEDIA_CACHE_DIR } from '../db';
import { openMedia, getDriveFileThumbnailLink, driveToken } from '../drive/client';
import { requireMediaAuth } from '../middleware/auth';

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

function safeCacheKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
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
      .prepare(`SELECT drive_mime_type, drive_md5 FROM exercises WHERE drive_file_id = ? AND availability != 'removido'`)
      .get(fileId) as { drive_mime_type: string | null; drive_md5: string | null } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Mídia não encontrada no catálogo.' });
    }

    // Check optional local disk cache first
    const cacheName = safeCacheKey(`${fileId}-${row.drive_md5 || 'nomd5'}`);
    const cachedFilePath = path.join(MEDIA_CACHE_DIR, cacheName);
    if (fs.existsSync(cachedFilePath)) {
      if (row.drive_mime_type) {
        res.setHeader('Content-Type', row.drive_mime_type);
      }
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.sendFile(cachedFilePath);
    }

    let upstream: globalThis.Response;
    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      upstream = await openMediaFn(fileId, rangeHeader);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro ao acessar Drive.';
      return res.status(502).json({ error: msg });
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
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (!upstream.body) {
      return res.status(502).end();
    }

    const body = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    req.on('close', () => {
      body.destroy();
    });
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
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.sendFile(thumbPath);
  }

  try {
    let rawImgBuf: Buffer | null = null;

    if (row.media_type === 'image') {
      const imgRes = await openMedia(fileId);
      if (imgRes.ok) {
        rawImgBuf = Buffer.from(await imgRes.arrayBuffer());
      }
    } else {
      // Video: try official Drive thumbnailLink first
      const thumbLink = await getDriveFileThumbnailLink(fileId);
      if (thumbLink) {
        const token = await driveToken().catch(() => null);
        const tRes = await fetch(
          thumbLink,
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
        );
        if (tRes.ok) {
          rawImgBuf = Buffer.from(await tRes.arrayBuffer());
        }
      }

      // Fallback: attempt ffmpeg 1-frame extraction if ffmpeg is installed
      if (!rawImgBuf) {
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
              '-frames:v',
              '1',
              '-q:v',
              '3',
              thumbPath,
            ]);
            fs.unlinkSync(tempVideo);
            if (fs.existsSync(thumbPath)) {
              res.setHeader('Content-Type', 'image/jpeg');
              res.setHeader('Cache-Control', 'private, max-age=86400');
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
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.send(processed);
    }
  } catch {
    // Fall through to neutral SVG placeholder
  }

  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.send(row.media_type === 'image' ? NEUTRAL_IMAGE_SVG : NEUTRAL_VIDEO_SVG);
});
