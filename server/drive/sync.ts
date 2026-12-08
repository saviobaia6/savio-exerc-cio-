import crypto from 'crypto';
import type Database from 'better-sqlite3';
import {
  walkMedia as defaultWalkMedia,
  checkFolderAccess as defaultCheckFolderAccess,
  isPublicLink,
  redactDriveKeyFromText,
  type DriveFile,
  type FolderAccessResult,
} from './client';
import { setAppMeta } from '../db/backup';

export interface SourceRecord {
  id: string;
  name: string;
  folder_id: string;
  url: string;
}

export interface SyncDeps {
  checkFolderAccess?: (folderId: string) => Promise<FolderAccessResult>;
  walkMedia?: (rootId: string) => AsyncGenerator<DriveFile & { path: string }>;
}

export function startSync(db: Database.Database, source: SourceRecord, deps?: SyncDeps): string {
  const runId = crypto.randomUUID();
  db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(runId, source.id);
  void runSync(db, source, runId, deps);
  return runId;
}

export async function runSync(
  db: Database.Database,
  source: SourceRecord,
  runId: string,
  deps: SyncDeps = {}
) {
  const checkAccess = deps.checkFolderAccess ?? defaultCheckFolderAccess;
  const walk = deps.walkMedia ?? defaultWalkMedia;
  const counters = { total: 0, novos: 0, alterados: 0, removidos: 0 };

  try {
    const access = await checkAccess(source.folder_id);
    if (access.status !== 'Conectado') {
      db.prepare(`UPDATE sources SET status = ?, last_error = ? WHERE id = ?`).run(
        access.status,
        access.message ?? null,
        source.id
      );
      throw new Error(access.message ?? access.status);
    }

    const visibility = access.shared ? 'Compartilhada' : 'Privada / Conta de Serviço';
    db.prepare(`UPDATE sources SET status = 'Conectado', visibility = ?, last_error = NULL WHERE id = ?`).run(
      visibility,
      source.id
    );

    const findByDriveId = db.prepare(
      `SELECT id, drive_md5, drive_modified_time, availability, public_link FROM exercises WHERE drive_file_id = ?`
    );

    const insert = db.prepare(`
      INSERT INTO exercises (
        id, name, slug, category, primary_muscle, equipment, media_type,
        drive_file_id, drive_file_url, source_id, drive_md5, drive_size,
        drive_modified_time, drive_mime_type, drive_path, duration_ms,
        width, height, public_link, availability, last_seen_run,
        identification_status, validation_status, ai_confidence
      ) VALUES (
        @id, @name, @slug, 'Não classificado', 'Não identificado', 'Não identificado', @media_type,
        @drive_file_id, @drive_file_url, @source_id, @md5, @size,
        @modified, @mime, @path, @duration,
        @width, @height, @publicLink, 'disponivel', @run,
        'Aguardando identificação', 'Aguardando validação', 0
      )
    `);

    const touch = db.prepare(`
      UPDATE exercises SET last_seen_run = ?, public_link = ?, availability = 'disponivel' WHERE id = ?
    `);

    const updateChanged = db.prepare(`
      UPDATE exercises SET
        drive_md5 = @md5,
        drive_size = @size,
        drive_modified_time = @modified,
        drive_mime_type = @mime,
        drive_path = @path,
        duration_ms = @duration,
        width = @width,
        height = @height,
        public_link = @publicLink,
        availability = 'alterado',
        last_seen_run = @run,
        identification_status = CASE
          WHEN validation_status = 'Validado' THEN identification_status
          ELSE 'Aguardando identificação'
        END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = @id
    `);

    let batch: Array<DriveFile & { path: string }> = [];
    const flush = db.transaction((items: Array<DriveFile & { path: string }>) => {
      for (const f of items) {
        const row = findByDriveId.get(f.id) as
          | {
              id: string;
              drive_md5: string | null;
              drive_modified_time: string | null;
              availability: string;
              public_link: number | null;
            }
          | undefined;

        const meta = {
          md5: f.md5Checksum ?? null,
          size: f.size ? Number(f.size) : null,
          modified: f.modifiedTime ?? null,
          mime: f.mimeType,
          path: f.path,
          duration: f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : null,
          width: f.videoMediaMetadata?.width ?? f.imageMediaMetadata?.width ?? null,
          height: f.videoMediaMetadata?.height ?? f.imageMediaMetadata?.height ?? null,
          publicLink: isPublicLink(f) ? 1 : 0,
          run: runId,
        };

        if (!row) {
          const cleanName = f.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || f.name;
          const slug =
            cleanName
              .toLowerCase()
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || 'exercicio';

          insert.run({
            id: crypto.randomUUID(),
            name: cleanName,
            slug,
            media_type: f.mimeType.startsWith('image/') ? 'image' : 'video',
            drive_file_id: f.id,
            drive_file_url: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view`,
            source_id: source.id,
            ...meta,
          });
          counters.novos++;
        } else if (row.drive_md5 !== meta.md5 || row.drive_modified_time !== meta.modified) {
          updateChanged.run({ id: row.id, ...meta });
          counters.alterados++;
        } else {
          touch.run(runId, meta.publicLink, row.id);
        }
      }
    });

    for await (const f of walk(source.folder_id)) {
      counters.total++;
      batch.push(f);
      if (batch.length >= 200) {
        flush(batch);
        batch = [];
      }
    }
    if (batch.length > 0) flush(batch);

    // Somente após percorrer com sucesso: marca itens ausentes como 'removido' sem apagar registros
    const removed = db
      .prepare(
        `UPDATE exercises SET availability = 'removido', updated_at = CURRENT_TIMESTAMP
         WHERE source_id = ? AND (last_seen_run IS NULL OR last_seen_run != ?) AND availability != 'removido'`
      )
      .run(source.id, runId);
    counters.removidos = removed.changes;

    db.prepare(
      `UPDATE sources SET
         status = 'Sincronizado',
         last_error = NULL,
         last_run_id = ?,
         file_count = (SELECT COUNT(*) FROM exercises WHERE source_id = ? AND availability != 'removido'),
         last_synced_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(runId, source.id, source.id);

    db.prepare(
      `UPDATE sync_runs SET
         status = 'concluido',
         total = ?, novos = ?, alterados = ?, removidos = ?,
         finished_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(counters.total, counters.novos, counters.alterados, counters.removidos, runId);

    setAppMeta(db, 'drive_last_quota_error', null);
  } catch (e: unknown) {
    const rawMsg = e instanceof Error ? e.message : String(e);
    const errMsg = redactDriveKeyFromText(rawMsg);
    if (/429|quota|rate.?limit|limite de uso/i.test(errMsg)) {
      setAppMeta(db, 'drive_last_quota_error', errMsg);
    }
    db.prepare(
      `UPDATE sync_runs SET
         status = 'erro', error = ?,
         total = ?, novos = ?, alterados = ?, removidos = ?,
         finished_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(errMsg, counters.total, counters.novos, counters.alterados, counters.removidos, runId);
  }
}
