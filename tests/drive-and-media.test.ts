import crypto from 'crypto';
import { EventEmitter } from 'events';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { buildBackupPayload, restoreBackupPayload } from '../server/db/backup';
import { runMigrations } from '../server/db/migrations';
import {
  checkFolderAccess,
  driveGet,
  extractFolderId,
  FOLDER_MIME,
  getDriveAuthMode,
  redactDriveKeyFromText,
  type DriveFile,
} from '../server/drive/client';
import { runSync, type SourceRecord } from '../server/drive/sync';
import { createMediaStreamHandler } from '../server/routes/media';
import { selectSmartSearchCandidates, smartSearchExercises } from '../server/ai/classifier';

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
      permissions: [{ type: 'anyone', role: 'reader' }],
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

  it('insere novos arquivos na primeira execução, detecta public_link e não duplica na segunda', async () => {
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

    const ex1 = db.prepare(`SELECT public_link FROM exercises WHERE drive_file_id = 'file-video-1'`).get() as {
      public_link: number;
    };
    const ex2 = db.prepare(`SELECT public_link FROM exercises WHERE drive_file_id = 'file-img-2'`).get() as {
      public_link: number;
    };
    expect(ex1.public_link).toBe(1);
    expect(ex2.public_link).toBe(0);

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

describe('createMediaStreamHandler (proxy com suporte a Range e cota)', () => {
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
      res.emit('finish');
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

  it('retorna 429 amigável e grava aviso em app_meta quando o Drive responde 429', async () => {
    const { db, source } = createTestDb();
    db.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, drive_mime_type, availability)
       VALUES ('ex-q', 'Agachamento', 'agachamento', 'Quadríceps', 'Quadríceps', 'Barra', 'video', 'vid-429', ?, 'video/mp4', 'disponivel')`
    ).run(source.id);

    const handler = createMediaStreamHandler({
      database: db,
      openMediaFn: async () => new Response('Rate Limit', { status: 429 }),
    });

    const req = Object.assign(new EventEmitter(), {
      params: { fileId: 'vid-429' },
      headers: {},
    }) as unknown as import('express').Request;
    const res = createMockRes();

    await handler(req, res);
    expect(res.statusCode).toBe(429);
    expect(res.bodyText()).toContain('limite do Google');

    const meta = db.prepare(`SELECT value FROM app_meta WHERE key = 'drive_last_quota_error'`).get() as {
      value: string;
    };
    expect(meta.value).toContain('limite do Google');
  });
});

describe('Backup e Restauração (JSON)', () => {
  it('exporta e restaura validações, edições manuais e fichas após resincronização', () => {
    const { db: db1, source } = createTestDb();
    db1.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, validation_status, identification_status)
       VALUES ('ex-old', 'Supino Inclinado', 'supino-inclinado', 'Peitoral', 'Peitoral superior', 'Halteres', 'video', 'drv-999', ?, 'Validado', 'Identificado pela IA')`
    ).run(source.id);
    db1.prepare(`INSERT INTO workouts (id, name, description) VALUES ('w-a', 'Treino A', 'Superior')`).run();
    db1.prepare(
      `INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, order_index)
       VALUES ('we-1', 'w-a', 'ex-old', 4, '8-10', 90, 0)`
    ).run();

    const backup = buildBackupPayload(db1);
    expect(backup.exerciseOverrides).toHaveLength(1);
    expect(backup.workouts).toHaveLength(1);

    // Simula novo servidor/banco após re-sync apenas pelo drive_file_id
    const { db: db2, source: src2 } = createTestDb();
    db2.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, validation_status, identification_status)
       VALUES ('ex-new-id', 'Arquivo bruto', 'arquivo-bruto', 'Não classificado', 'Não identificado', 'Não identificado', 'video', 'drv-999', ?, 'Aguardando validação', 'Aguardando identificação')`
    ).run(src2.id);

    const summary = restoreBackupPayload(db2, backup);
    expect(summary.exercisesUpdated).toBe(1);
    expect(summary.workoutsRestored).toBe(1);
    expect(summary.workoutItemsRestored).toBe(1);

    const restoredEx = db2.prepare(`SELECT name, validation_status FROM exercises WHERE drive_file_id = 'drv-999'`).get() as {
      name: string;
      validation_status: string;
    };
    expect(restoredEx.name).toBe('Supino Inclinado');
    expect(restoredEx.validation_status).toBe('Validado');
  });
});

describe('checkFolderAccess (status reais e validação de pasta)', () => {
  const validId = '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX';

  it('devolve 401 como Erro de acesso, 403/404 como Sem permissão e 500 como Erro de acesso', async () => {
    const r401 = await checkFolderAccess(validId, async () => new Response('Unauthorized', { status: 401 }));
    expect(r401.status).toBe('Erro de acesso');
    if (r401.status !== 'Conectado') expect(r401.httpStatus).toBe(401);

    const r403 = await checkFolderAccess(validId, async () => new Response('Forbidden', { status: 403 }));
    expect(r403.status).toBe('Sem permissão');
    if (r403.status !== 'Conectado') expect(r403.httpStatus).toBe(403);

    const r404 = await checkFolderAccess(validId, async () => new Response('Not Found', { status: 404 }));
    expect(r404.status).toBe('Sem permissão');
    if (r404.status !== 'Conectado') expect(r404.httpStatus).toBe(404);

    const r500 = await checkFolderAccess(validId, async () => new Response('Server Error', { status: 500 }));
    expect(r500.status).toBe('Erro de acesso');
    if (r500.status !== 'Conectado') expect(r500.httpStatus).toBe(500);

    const r429 = await checkFolderAccess(validId, async () => new Response('Quota', { status: 429 }));
    expect(r429.status).toBe('Erro de acesso');
    if (r429.status !== 'Conectado') {
      expect(r429.httpStatus).toBe(429);
      expect(r429.message).toContain('Limite de uso do Google atingido');
    }
  });

  it('rejeita arquivo que não é pasta ou sem canListChildren', async () => {
    const notFolder = await checkFolderAccess(validId, async () =>
      new Response(JSON.stringify({ name: 'video.mp4', mimeType: 'video/mp4', capabilities: { canListChildren: false } }), {
        status: 200,
      })
    );
    expect(notFolder.status).toBe('Erro de acesso');
    if (notFolder.status !== 'Conectado') expect(notFolder.httpStatus).toBe(400);

    const noList = await checkFolderAccess(validId, async () =>
      new Response(
        JSON.stringify({ name: 'Pasta', mimeType: FOLDER_MIME, capabilities: { canListChildren: false } }),
        { status: 200 }
      )
    );
    expect(noList.status).toBe('Sem permissão');
    if (noList.status !== 'Conectado') expect(noList.httpStatus).toBe(403);
  });
});

describe('Modos de autenticação do Drive (Service Account e GOOGLE_API_KEY)', () => {
  it('seleciona api_key quando B64 é vazio ou e30=, anexa ?key= sem Authorization e oculta chave em erros', async () => {
    const prevB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64;
    const prevKey = process.env.GOOGLE_API_KEY;
    try {
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64 = 'e30=';
      delete process.env.GOOGLE_API_KEY;
      expect(getDriveAuthMode()).toBe('none');
      const unconf = await checkFolderAccess('1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX');
      expect(unconf.status).toBe('Erro de acesso');
      if (unconf.status !== 'Conectado') {
        expect(unconf.message).toContain('Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor');
      }

      process.env.GOOGLE_API_KEY = 'secret-test-key-123';
      expect(getDriveAuthMode()).toBe('api_key');

      let calledUrl = '';
      let authHeader: string | null = 'should-be-removed';
      await driveGet(
        'https://www.googleapis.com/drive/v3/files/abc?alt=media',
        { headers: { Authorization: 'Bearer stale' } },
        async (input, init) => {
          calledUrl = String(input);
          authHeader = new Headers(init?.headers).get('Authorization');
          return new Response('ok', { status: 200 });
        }
      );

      expect(calledUrl).toContain('key=secret-test-key-123');
      expect(calledUrl).toContain('alt=media');
      expect(authHeader).toBeNull();
      expect(redactDriveKeyFromText(`Erro em ${calledUrl}`)).not.toContain('secret-test-key-123');
    } finally {
      if (prevB64 === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64;
      else process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64 = prevB64;
      if (prevKey === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevKey;
    }
  });
});

describe('smartSearchExercises (pré-filtro SQL e limite de 100 candidatos)', () => {
  it('filtra por palavras-chave no SQL e nunca envia mais de 100 candidatos ao LLM', async () => {
    const { db, source } = createTestDb();
    const insert = db.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, availability)
       VALUES (?, ?, ?, ?, ?, ?, 'video', ?, ?, 'disponivel')`
    );
    const tx = db.transaction(() => {
      for (let i = 0; i < 150; i++) {
        const isPeito = i < 5;
        insert.run(
          `ex-${i}`,
          isPeito ? `Supino Reto ${i}` : `Agachamento Livre ${i}`,
          `slug-${i}`,
          isPeito ? 'Peitoral' : 'Quadríceps',
          isPeito ? 'Peitoral maior' : 'Quadríceps',
          'Barra',
          `df-${i}`,
          source.id
        );
      }
    });
    tx();

    const filtered = selectSmartSearchCandidates(db, 'supino peitoral');
    expect(filtered.length).toBe(5);

    const fallback = selectSmartSearchCandidates(db, 'termoinexistentexyz');
    expect(fallback.length).toBe(100);

    let capturedPrompt = '';
    const res = await smartSearchExercises(db, 'supino peitoral', {
      models: {
        generateContent: async (args: unknown) => {
          capturedPrompt = JSON.stringify(args);
          return { text: JSON.stringify({ matchingIds: ['ex-0'], explanation: 'Supino encontrado.' }) };
        },
      },
    });
    expect(res.matchingIds).toEqual(['ex-0']);
    expect(capturedPrompt).toContain('ex-0');
    expect(capturedPrompt).not.toContain('ex-149');
  });
});

