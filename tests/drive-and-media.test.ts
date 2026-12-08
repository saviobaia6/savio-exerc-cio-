import crypto from 'crypto';
import { EventEmitter } from 'events';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../server/db/migrations';
import { extractFolderId, type DriveFile } from '../server/drive/client';
import { runSync, type SourceRecord } from '../server/drive/sync';
import { createMediaStreamHandler } from '../server/routes/media';

function createTestDb(): { db: Database.Database; source: SourceRecord } {
  const db = new Database(':memory:');
  runMigrations(db);
  const source: SourceRecord = {
    id: 'src-test',
    name: 'Pasta Teste',
    folder_id: '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX',
    url: 'https://drive.google.com/drive/folders/1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX',
  };
  db.prepare(`DELETE FROM sources`).run();
  db.prepare(`INSERT INTO sources (id, name, folder_id, url, status, active) VALUES (?, ?, ?, ?, 'Conectado', 1)`).run(
    source.id,
    source.name,
    source.folder_id,
    source.url
  );
  return { db, source };
}

async function* mockWalk(files: Array<DriveFile & { path: string }>): AsyncGenerator<DriveFile & { path: string }> {
  for (const f of files) {
    yield f;
  }
}

describe('extractFolderId', () => {
  it('extrai o ID de uma URL completa do Google Drive com query string', () => {
    expect(
      extractFolderId('https://drive.google.com/drive/folders/1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX?usp=sharing')
    ).toBe('1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX');
  });

  it('aceita um ID de pasta bruto válido', () => {
    expect(extractFolderId('1ik-ZPox4l7U4sCYK_wloN6HFStKegv-g')).toBe('1ik-ZPox4l7U4sCYK_wloN6HFStKegv-g');
  });

  it('rejeita entradas inválidas ou curtas', () => {
    expect(() => extractFolderId('abc')).toThrow();
    expect(() => extractFolderId('https://example.com/no-folder-here')).toThrow();
  });
});

describe('runSync (sincronização incremental)', () => {
  const sampleFiles: Array<DriveFile & { path: string }> = [
    {
      id: 'file-video-1',
      name: 'Supino_Reto.mp4',
      mimeType: 'video/mp4',
      size: '1024000',
      md5Checksum: 'md5-v1',
      modifiedTime: '2026-01-01T10:00:00.000Z',
      videoMediaMetadata: { durationMillis: '12000', width: 1280, height: 720 },
      path: 'Peito',
    },
    {
      id: 'file-img-2',
      name: 'Agachamento.png',
      mimeType: 'image/png',
      size: '256000',
      md5Checksum: 'md5-i1',
      modifiedTime: '2026-01-01T10:05:00.000Z',
      imageMediaMetadata: { width: 800, height: 600 },
      path: 'Pernas',
    },
  ];

  it('insere novos arquivos na primeira execução e não duplica nem rebaixa na segunda', async () => {
    const { db, source } = createTestDb();

    const run1 = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(run1, source.id);
    await runSync(db, source, run1, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: () => mockWalk(sampleFiles),
    });

    const summary1 = db.prepare(`SELECT * FROM sync_runs WHERE id = ?`).get(run1) as Record<string, unknown>;
    expect(summary1.status).toBe('concluido');
    expect(summary1.total).toBe(2);
    expect(summary1.novos).toBe(2);
    expect(summary1.alterados).toBe(0);
    expect(summary1.removidos).toBe(0);

    // Segunda sincronização idêntica
    const run2 = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(run2, source.id);
    await runSync(db, source, run2, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: () => mockWalk(sampleFiles),
    });

    const summary2 = db.prepare(`SELECT * FROM sync_runs WHERE id = ?`).get(run2) as Record<string, unknown>;
    expect(summary2.status).toBe('concluido');
    expect(summary2.total).toBe(2);
    expect(summary2.novos).toBe(0);
    expect(summary2.alterados).toBe(0);
    expect(summary2.removidos).toBe(0);

    const count = (db.prepare(`SELECT COUNT(*) as c FROM exercises`).get() as { c: number }).c;
    expect(count).toBe(2);
  });

  it('detecta arquivos alterados por md5/modifiedTime e marca ausentes como removido sem apagar treinos', async () => {
    const { db, source } = createTestDb();

    const run1 = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(run1, source.id);
    await runSync(db, source, run1, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: () => mockWalk(sampleFiles),
    });

    const ex2 = db.prepare(`SELECT id FROM exercises WHERE drive_file_id = 'file-img-2'`).get() as { id: string };
    db.prepare(`INSERT INTO workouts (id, name) VALUES ('w1', 'Treino A')`).run();
    db.prepare(`INSERT INTO workout_exercises (id, workout_id, exercise_id) VALUES ('we1', 'w1', ?)`).run(ex2.id);

    // Modifica o arquivo 1 e remove o arquivo 2 da listagem
    const updatedFiles = [
      {
        ...sampleFiles[0],
        md5Checksum: 'md5-v2',
        modifiedTime: '2026-01-02T12:00:00.000Z',
      },
    ];

    const run2 = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(run2, source.id);
    await runSync(db, source, run2, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: () => mockWalk(updatedFiles),
    });

    const summary2 = db.prepare(`SELECT * FROM sync_runs WHERE id = ?`).get(run2) as Record<string, unknown>;
    expect(summary2.status).toBe('concluido');
    expect(summary2.alterados).toBe(1);
    expect(summary2.removidos).toBe(1);

    const row1 = db.prepare(`SELECT availability, drive_md5 FROM exercises WHERE drive_file_id = 'file-video-1'`).get() as {
      availability: string;
      drive_md5: string;
    };
    expect(row1.availability).toBe('alterado');
    expect(row1.drive_md5).toBe('md5-v2');

    const row2 = db.prepare(`SELECT availability FROM exercises WHERE drive_file_id = 'file-img-2'`).get() as {
      availability: string;
    };
    expect(row2.availability).toBe('removido');

    // Treino que referencia o exercício removido continua íntegro
    const workoutRefs = (db.prepare(`SELECT COUNT(*) as c FROM workout_exercises WHERE workout_id = 'w1'`).get() as { c: number }).c;
    expect(workoutRefs).toBe(1);
  });

  it('em erro de rede durante listagem, grava status erro e não marca arquivos como removidos', async () => {
    const { db, source } = createTestDb();

    const run1 = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(run1, source.id);
    await runSync(db, source, run1, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: () => mockWalk(sampleFiles),
    });

    const runErr = crypto.randomUUID();
    db.prepare(`INSERT INTO sync_runs (id, source_id, status) VALUES (?, ?, 'executando')`).run(runErr, source.id);
    await runSync(db, source, runErr, {
      checkFolderAccess: async () => ({ status: 'Conectado', name: 'Raiz', shared: true, ownedByMe: false }),
      walkMedia: async function* () {
        yield sampleFiles[0];
        throw new Error('Falha de rede simulada');
      },
    });

    const errRow = db.prepare(`SELECT status, error FROM sync_runs WHERE id = ?`).get(runErr) as {
      status: string;
      error: string;
    };
    expect(errRow.status).toBe('erro');
    expect(errRow.error).toContain('Falha de rede');

    const availRows = db.prepare(`SELECT availability FROM exercises`).all() as Array<{ availability: string }>;
    expect(availRows.every((r) => r.availability !== 'removido')).toBe(true);
  });
});

describe('createMediaStreamHandler (proxy com suporte a Range)', () => {
  function createMockRes() {
    const headers: Record<string, string> = {};
    const chunks: Buffer[] = [];
    const res = new EventEmitter() as unknown as import('express').Response & {
      statusCode: number;
      bodyText: () => string;
      headersMap: Record<string, string>;
      write: (chunk: Uint8Array | string) => boolean;
      end: (chunk?: Uint8Array | string) => void;
    };
    res.statusCode = 200;
    res.headersMap = headers;
    res.status = ((code: number) => {
      res.statusCode = code;
      return res;
    }) as never;
    res.setHeader = ((k: string, v: string) => {
      headers[k.toLowerCase()] = String(v);
      return res;
    }) as never;
    res.json = ((obj: unknown) => {
      chunks.push(Buffer.from(JSON.stringify(obj)));
      return res;
    }) as never;
    res.write = ((chunk: Uint8Array | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    }) as never;
    res.end = ((chunk?: Uint8Array | string) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      res.emit('finish');
    }) as never;
    res.bodyText = () => Buffer.concat(chunks).toString('utf8');
    return res;
  }

  it('retorna 404 para arquivo fora do catálogo ou removido', async () => {
    const { db } = createTestDb();
    const handler = createMediaStreamHandler({ database: db });
    const req = Object.assign(new EventEmitter(), {
      params: { fileId: 'nao-existe' },
      headers: {},
    }) as unknown as import('express').Request;
    const res = createMockRes();

    await handler(req, res);
    expect(res.statusCode).toBe(404);
  });

  it('repassa Range header e transmite 206 Partial Content com Content-Range', async () => {
    const { db, source } = createTestDb();
    db.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, drive_mime_type, availability)
       VALUES ('ex-1', 'Supino', 'supino', 'Peitoral', 'Peitoral maior', 'Barra', 'video', 'vid-123', ?, 'video/mp4', 'disponivel')`
    ).run(source.id);

    let capturedRange: string | undefined;
    const handler = createMediaStreamHandler({
      database: db,
      openMediaFn: async (_fileId, range) => {
        capturedRange = range;
        return new Response('bytes-0-9', {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': '9',
            'Content-Range': 'bytes 0-8/100',
            'Accept-Ranges': 'bytes',
          },
        });
      },
    });

    const req = Object.assign(new EventEmitter(), {
      params: { fileId: 'vid-123' },
      headers: { range: 'bytes=0-8' },
    }) as unknown as import('express').Request;
    const res = createMockRes();

    await new Promise<void>((resolve) => {
      res.on('finish', resolve);
      void handler(req, res);
    });

    expect(capturedRange).toBe('bytes=0-8');
    expect(res.statusCode).toBe(206);
    expect(res.headersMap['content-range']).toBe('bytes 0-8/100');
    expect(res.headersMap['accept-ranges']).toBe('bytes');
    expect(res.bodyText()).toBe('bytes-0-9');
  });
});
