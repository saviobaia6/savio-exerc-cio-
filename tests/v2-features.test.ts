import http from 'http';
import Database from 'better-sqlite3';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { resolveSigningSecret } from '../server/config';
import { buildBackupPayload, restoreBackupPayload } from '../server/db/backup';
import { runMigrations } from '../server/db/migrations';
import { createRequireUser, ensureUserRecord, requireAdmin } from '../server/middleware/auth';
import { createV2Router } from '../server/routes/v2';
import { computeRemainingRestSeconds } from '../src/components/WorkoutExecutionView';
import {
  clearUserOfflineData,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getOfflineQueue,
  getUserOfflineSnapshot,
  saveUserOfflineSnapshot,
} from '../src/offline/syncQueue';
import type { Exercise } from '../src/types';

function setupTestServer() {
  const db = new Database(':memory:');
  runMigrations(db);

  db.prepare(`DELETE FROM sources`).run();
  db.prepare(
    `INSERT INTO sources (id, name, folder_id, url, status, active)
     VALUES ('src-1', 'Fonte Teste', '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX', 'https://drive.google.com/drive/folders/1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX', 'Conectado', 1)`
  ).run();

  db.prepare(
    `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id, availability)
     VALUES
       ('ex-supino', 'Supino Reto', 'supino-reto', 'Peitoral', 'Peitoral maior', 'Barra', 'video', 'drv-supino', 'src-1', 'disponivel'),
       ('ex-agacho', 'Agachamento Livre', 'agachamento-livre', 'Quadríceps', 'Quadríceps', 'Barra', 'video', 'drv-agacho', 'src-1', 'disponivel')`
  ).run();

  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createRequireUser(db, async (token) => {
      if (token === 'token-admin') {
        return { uid: 'uid-admin', email: 'admin@academia.com', name: 'Prof Admin' };
      }
      if (token === 'token-aluno-a') {
        return { uid: 'uid-aluno-a', email: 'aluno.a@academia.com', name: 'Aluno A' };
      }
      if (token === 'token-aluno-b') {
        return { uid: 'uid-aluno-b', email: 'aluno.b@academia.com', name: 'Aluno B' };
      }
      throw new Error('invalid token');
    })
  );
  app.get('/api/admin-only-check', requireAdmin, (_req, res) => res.json({ ok: true }));
  app.use('/api', createV2Router(db));

  return { db, app };
}

async function requestJson(
  app: express.Express,
  method: string,
  urlPath: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; data: Record<string, unknown> }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as Record<string, unknown>;
    return { status: res.status, data };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Segurança, MEDIA_SIGNING_SECRET e RBAC (Admin vs Aluno)', () => {
  it('exige MEDIA_SIGNING_SECRET forte (>=32 chars) em produção', () => {
    expect(() => resolveSigningSecret('production', '')).toThrow(/MEDIA_SIGNING_SECRET/);
    expect(() => resolveSigningSecret('production', 'segredo-curto')).toThrow(/MEDIA_SIGNING_SECRET/);
    const valid = 'a'.repeat(32);
    expect(resolveSigningSecret('production', valid)).toBe(valid);
    expect(resolveSigningSecret('development', '').length).toBeGreaterThanOrEqual(32);
  });

  it('promove o primeiro usuário a admin, atribui student aos demais e bloqueia rotas admin com 403', async () => {
    const { db, app } = setupTestServer();

    // Admin é criado primeiro -> vira admin
    const meAdmin = await requestJson(app, 'GET', '/api/auth/me', 'token-admin');
    expect(meAdmin.status).toBe(200);
    expect(meAdmin.data.role).toBe('admin');
    expect(meAdmin.data.isAdmin).toBe(true);

    // Aluno A entra depois -> vira student
    const meStudent = await requestJson(app, 'GET', '/api/auth/me', 'token-aluno-a');
    expect(meStudent.status).toBe(200);
    expect(meStudent.data.role).toBe('student');
    expect(meStudent.data.isAdmin).toBe(false);

    // Aluno não acessa rotas admin
    const blocked1 = await requestJson(app, 'GET', '/api/admin-only-check', 'token-aluno-a');
    expect(blocked1.status).toBe(403);
    const blocked2 = await requestJson(app, 'GET', '/api/admin/users', 'token-aluno-a');
    expect(blocked2.status).toBe(403);

    // Admin lista usuários e não consegue rebaixar o último admin
    const usersRes = await requestJson(app, 'GET', '/api/admin/users', 'token-admin');
    expect(usersRes.status).toBe(200);
    expect((usersRes.data.users as unknown[]).length).toBe(2);

    const lastAdminDemote = await requestJson(app, 'PUT', '/api/admin/users/uid-admin/role', 'token-admin', {
      role: 'student',
    });
    expect(lastAdminDemote.status).toBe(400);

    // Admin promove Aluno A e agora pode gerenciar papéis
    const promote = await requestJson(app, 'PUT', '/api/admin/users/uid-aluno-a/role', 'token-admin', {
      role: 'admin',
    });
    expect(promote.status).toBe(200);

    const roleInDb = (db.prepare(`SELECT role FROM users WHERE uid = 'uid-aluno-a'`).get() as { role: string }).role;
    expect(roleInDb).toBe('admin');
  });

  it('atribui treinos legados sem user_id ao primeiro administrador', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    db.prepare(`INSERT INTO workouts (id, user_id, name) VALUES ('w-legado', NULL, 'Ficha Legada')`).run();

    const role = ensureUserRecord(db, { uid: 'uid-admin', email: 'boss@gym.com', name: 'Boss' }, []);
    expect(role).toBe('admin');
    const row = db.prepare(`SELECT user_id FROM workouts WHERE id = 'w-legado'`).get() as { user_id: string };
    expect(row.user_id).toBe('uid-admin');
  });
});

describe('Isolamento por usuário, Favoritos, Histórico recente e Modo Execução', () => {
  it('isola favoritos, preferências, sessões e progresso entre Aluno A e Aluno B', async () => {
    const { db, app } = setupTestServer();

    await requestJson(app, 'GET', '/api/auth/me', 'token-admin');
    await requestJson(app, 'GET', '/api/auth/me', 'token-aluno-a');
    await requestJson(app, 'GET', '/api/auth/me', 'token-aluno-b');

    // Cria ficha para Aluno A
    db.prepare(`INSERT INTO workouts (id, user_id, name, description) VALUES ('w-a', 'uid-aluno-a', 'Treino A', 'Peito')`).run();
    db.prepare(
      `INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, order_index)
       VALUES ('we-a1', 'w-a', 'ex-supino', 3, '10', 60, 0)`
    ).run();

    // Aluno A consulta exercício por ID + favorita
    const byId = await requestJson(app, 'GET', '/api/exercises/ex-supino?trackView=1', 'token-aluno-a');
    expect(byId.status).toBe(200);
    expect(byId.data.name).toBe('Supino Reto');

    const favRes = await requestJson(app, 'POST', '/api/favorites/ex-supino', 'token-aluno-a');
    expect(favRes.status).toBe(201);

    // Home de Aluno A tem favorito e recente; Home de Aluno B está limpa
    const homeA = await requestJson(app, 'GET', '/api/home', 'token-aluno-a');
    const homeB = await requestJson(app, 'GET', '/api/home', 'token-aluno-b');
    expect((homeA.data.favorites as unknown[]).length).toBe(1);
    expect((homeA.data.recentExercises as unknown[]).length).toBe(1);
    expect((homeB.data.favorites as unknown[]).length).toBe(0);
    expect((homeB.data.recentExercises as unknown[]).length).toBe(0);

    // Aluno B não consegue iniciar sessão com a ficha de Aluno A
    const startForbidden = await requestJson(app, 'POST', '/api/workout-sessions', 'token-aluno-b', {
      workout_id: 'w-a',
    });
    expect(startForbidden.status).toBe(404);

    // Aluno A inicia execução
    const startA = await requestJson(app, 'POST', '/api/workout-sessions', 'token-aluno-a', {
      workout_id: 'w-a',
    });
    expect(startA.status).toBe(201);
    const sessionA = startA.data.session as {
      id: string;
      exercises: Array<{ id: string }>;
    };
    const wseId = sessionA.exercises[0].id;

    // Bloqueia segunda sessão ativa sem forceNew
    const dupStart = await requestJson(app, 'POST', '/api/workout-sessions', 'token-aluno-a', {
      workout_id: 'w-a',
    });
    expect(dupStart.status).toBe(409);

    // Aluno B não consegue modificar sessão do Aluno A
    const hijackPatch = await requestJson(app, 'PATCH', `/api/workout-sessions/${sessionA.id}`, 'token-aluno-b', {
      status: 'completed',
    });
    expect(hijackPatch.status).toBe(404);

    // Aluno A registra séries (incluindo 4ª série extra) e descanso persistido
    const set1 = await requestJson(app, 'PUT', `/api/workout-sessions/${sessionA.id}/sets`, 'token-aluno-a', {
      session_exercise_id: wseId,
      set_number: 1,
      weight: 60,
      repetitions: 10,
      completed: true,
    });
    expect(set1.status).toBe(200);

    const extraSet = await requestJson(app, 'PUT', `/api/workout-sessions/${sessionA.id}/sets`, 'token-aluno-a', {
      session_exercise_id: wseId,
      set_number: 4,
      weight: 65,
      repetitions: 8,
      completed: true,
    });
    expect(extraSet.status).toBe(200);

    const restEnd = Date.now() + 45_000;
    const paused = await requestJson(app, 'PATCH', `/api/workout-sessions/${sessionA.id}`, 'token-aluno-a', {
      status: 'paused',
      rest_ends_at: restEnd,
      duration_seconds: 900,
    });
    expect(paused.status).toBe(200);

    // Sessão pausada continua recuperável via /active
    const activeCheck = await requestJson(app, 'GET', '/api/workout-sessions/active', 'token-aluno-a');
    expect(activeCheck.status).toBe(200);
    expect((activeCheck.data.session as { id: string; status: string }).status).toBe('paused');

    // Finaliza treino
    const finished = await requestJson(app, 'PATCH', `/api/workout-sessions/${sessionA.id}`, 'token-aluno-a', {
      status: 'completed',
      duration_seconds: 1200,
      rest_ends_at: null,
    });
    expect(finished.status).toBe(200);

    // Progresso do Aluno A reflete 2 séries e 60*10 + 65*8 = 1120 kg
    const progA = await requestJson(app, 'GET', '/api/progress/summary', 'token-aluno-a');
    expect(progA.status).toBe(200);
    const totalsA = progA.data.totals as {
      completedSessions: number;
      totalSetsCompleted: number;
      totalVolumeKg: number;
    };
    expect(totalsA.completedSessions).toBe(1);
    expect(totalsA.totalSetsCompleted).toBe(2);
    expect(totalsA.totalVolumeKg).toBe(1120);

    // Evolução de carga por exercício
    const exProg = await requestJson(app, 'GET', '/api/progress/exercise/ex-supino', 'token-aluno-a');
    expect(exProg.status).toBe(200);
    const points = exProg.data.points as Array<{ max_weight: number; volume_kg: number }>;
    expect(points).toHaveLength(1);
    expect(points[0].max_weight).toBe(65);
    expect(points[0].volume_kg).toBe(1120);

    // Progresso do Aluno B permanece zerado
    const progB = await requestJson(app, 'GET', '/api/progress/summary', 'token-aluno-b');
    expect((progB.data.totals as { completedSessions: number }).completedSessions).toBe(0);
  });
});

describe('Cronômetro por timestamp, Fila Offline e Backup com user_id', () => {
  it('calcula descanso restante com base em timestamp real', () => {
    const now = 1_700_000_000_000;
    expect(computeRemainingRestSeconds(now + 45_200, now)).toBe(46);
    expect(computeRemainingRestSeconds(now - 5_000, now)).toBe(0);
    expect(computeRemainingRestSeconds(null, now)).toBe(0);
  });

  it('isola cache e fila offline por UID e descarta conflitos 404/409 na sincronização', async () => {
    const mem = new Map<string, string>();
    const storage: Storage = {
      get length() {
        return mem.size;
      },
      clear: () => mem.clear(),
      key: (i) => Array.from(mem.keys())[i] ?? null,
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
      removeItem: (k) => {
        mem.delete(k);
      },
    };

    const sampleEx: Exercise = {
      id: 'ex-1',
      name: 'Remada',
      slug: 'remada',
      description: null,
      category: 'Costas',
      primary_muscle: 'Dorsal',
      secondary_muscles: null,
      muscle_groups: [],
      equipment: 'Barra',
      movement_pattern: null,
      joint_actions: null,
      execution_type: null,
      body_position: null,
      thumbnail_url: null,
      media_type: 'video',
      drive_file_id: 'drv-1',
      drive_file_url: null,
      source_id: null,
      ai_confidence: 0.9,
      identification_status: 'Identificado pela IA',
      validation_status: 'Validado',
      availability: 'disponivel',
      created_at: '2026-01-01T00:00:00Z',
    };

    saveUserOfflineSnapshot('uid-1', { exercises: [sampleEx] }, storage);
    expect(getUserOfflineSnapshot('uid-1', storage).exercises).toHaveLength(1);
    expect(getUserOfflineSnapshot('uid-2', storage).exercises).toBeUndefined();

    enqueueOfflineMutation('uid-1', { actionLabel: 'Fav', endpoint: '/api/favorites/ex-1', method: 'POST' }, storage);
    enqueueOfflineMutation('uid-1', { actionLabel: 'Conflito', endpoint: '/api/workout-sessions/old', method: 'PATCH' }, storage);
    enqueueOfflineMutation('uid-2', { actionLabel: 'Outro user', endpoint: '/api/favorites/ex-2', method: 'POST' }, storage);

    expect(getOfflineQueue('uid-1', storage)).toHaveLength(2);
    expect(getOfflineQueue('uid-2', storage)).toHaveLength(1);

    const flush = await flushOfflineQueue(
      'uid-1',
      async (m) => {
        if (m.endpoint.includes('/old')) return { ok: false, status: 404, message: 'Not found' };
        return { ok: true, status: 200 };
      },
      storage
    );
    expect(flush.synced).toBe(1);
    expect(flush.conflicts).toBe(1);
    expect(flush.remaining).toBe(0);
    expect(getOfflineQueue('uid-2', storage)).toHaveLength(1);

    clearUserOfflineData('uid-1', storage);
    expect(getUserOfflineSnapshot('uid-1', storage).exercises).toBeUndefined();
    expect(getOfflineQueue('uid-2', storage)).toHaveLength(1);
  });

  it('preserva user_id nos treinos durante exportação e restauração de backup', () => {
    const db1 = new Database(':memory:');
    runMigrations(db1);
    db1.prepare(`DELETE FROM sources`).run();
    db1.prepare(
      `INSERT INTO sources (id, name, folder_id, url, status, active)
       VALUES ('src-1', 'Fonte', '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX', 'https://drive.google.com/drive/folders/1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX', 'Conectado', 1)`
    ).run();
    db1.prepare(
      `INSERT INTO exercises (id, name, slug, category, primary_muscle, equipment, media_type, drive_file_id, source_id)
       VALUES ('ex-b', 'Rosca Direta', 'rosca-direta', 'Bíceps', 'Bíceps', 'Barra', 'video', 'drv-b', 'src-1')`
    ).run();
    db1.prepare(`INSERT INTO workouts (id, user_id, name) VALUES ('w-user', 'uid-dono', 'Treino Braços')`).run();
    db1.prepare(
      `INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, order_index)
       VALUES ('we-b', 'w-user', 'ex-b', 3, '12', 60, 0)`
    ).run();

    const backup = buildBackupPayload(db1);
    expect(backup.workouts[0].user_id).toBe('uid-dono');

    const db2 = new Database(':memory:');
    runMigrations(db2);
    restoreBackupPayload(db2, backup);
    const restored = db2.prepare(`SELECT user_id, name FROM workouts WHERE id = 'w-user'`).get() as {
      user_id: string;
      name: string;
    };
    expect(restored.user_id).toBe('uid-dono');
    expect(restored.name).toBe('Treino Braços');
  });
});
