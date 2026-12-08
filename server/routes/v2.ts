import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { getDriveAuthMode, getMediaMode } from '../drive/client.ts';
import { requireAdmin, type AuthenticatedRequest, type UserRole } from '../middleware/auth.ts';

const PreferencesSchema = z.object({
  library_view_mode: z.enum(['grid', 'list']).optional(),
  search_history: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  default_rest_seconds: z.number().int().min(0).max(600).optional(),
  vibration_enabled: z.boolean().optional(),
});

const StartSessionSchema = z.object({
  workout_id: z.string().trim().min(1),
  forceNew: z.boolean().optional(),
});

const PatchSessionSchema = z.object({
  status: z.enum(['active', 'paused', 'completed', 'abandoned']).optional(),
  current_exercise_index: z.number().int().min(0).max(500).optional(),
  rest_ends_at: z.number().int().nullable().optional(),
  rest_duration_seconds: z.number().int().min(0).max(1800).optional(),
  rest_paused_remaining_seconds: z.number().int().min(0).max(1800).nullable().optional(),
  duration_seconds: z.number().int().min(0).max(86400).optional(),
});

const UpsertSetSchema = z.object({
  session_exercise_id: z.string().trim().min(1),
  set_number: z.number().int().min(1).max(50),
  weight: z.number().min(0).max(2000).nullable().optional(),
  repetitions: z.number().int().min(0).max(1000).nullable().optional(),
  completed: z.boolean(),
});

const UpdateRoleSchema = z.object({
  role: z.enum(['admin', 'student']),
});

function parseJsonArray<T>(raw: unknown, fallback: T[]): T[] {
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function getUserPreferences(database: Database.Database, uid: string) {
  const row = database
    .prepare(
      `SELECT library_view_mode, search_history_json, default_rest_seconds, vibration_enabled
       FROM user_preferences WHERE user_id = ?`
    )
    .get(uid) as
    | {
        library_view_mode: string;
        search_history_json: string;
        default_rest_seconds: number;
        vibration_enabled: number;
      }
    | undefined;

  if (!row) {
    return {
      library_view_mode: 'grid' as const,
      search_history: [] as string[],
      default_rest_seconds: 60,
      vibration_enabled: true,
    };
  }

  return {
    library_view_mode: row.library_view_mode === 'list' ? ('list' as const) : ('grid' as const),
    search_history: parseJsonArray<string>(row.search_history_json, []).slice(0, 10),
    default_rest_seconds: Number(row.default_rest_seconds) || 60,
    vibration_enabled: row.vibration_enabled !== 0,
  };
}

export function loadSessionDetail(database: Database.Database, sessionId: string, uid: string) {
  const session = database
    .prepare(`SELECT * FROM workout_sessions WHERE id = ? AND user_id = ?`)
    .get(sessionId, uid) as Record<string, unknown> | undefined;
  if (!session) return null;

  const exercises = database
    .prepare(
      `SELECT * FROM workout_session_exercises WHERE session_id = ? ORDER BY exercise_order ASC`
    )
    .all(sessionId) as Array<Record<string, unknown>>;

  const setsStmt = database.prepare(
    `SELECT * FROM workout_session_sets WHERE session_exercise_id = ? ORDER BY set_number ASC`
  );

  return {
    ...session,
    exercises: exercises.map((ex) => ({
      ...ex,
      sets: (setsStmt.all(ex.id) as Array<Record<string, unknown>>).map((s) => ({
        ...s,
        completed: s.completed === 1,
      })),
    })),
  };
}

function getUid(req: AuthenticatedRequest, res: Response): string | null {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Não autenticado.' });
    return null;
  }
  return uid;
}

export function createV2Router(database: Database.Database): Router {
  const router = Router();

  // ==================== AUTH PROFILE ====================
  router.get('/auth/me', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const userRow = database
      .prepare('SELECT uid, email, display_name, photo_url, role, created_at FROM users WHERE uid = ?')
      .get(uid) as
      | {
          uid: string;
          email: string | null;
          display_name: string | null;
          photo_url: string | null;
          role: UserRole;
          created_at: string;
        }
      | undefined;

    const role: UserRole = userRow?.role === 'admin' || req.userRole === 'admin' ? 'admin' : 'student';

    return res.json({
      uid,
      email: userRow?.email ?? req.user?.email ?? null,
      displayName: userRow?.display_name ?? req.user?.name ?? null,
      photoUrl: userRow?.photo_url ?? req.user?.picture ?? null,
      role,
      isAdmin: role === 'admin',
      mediaMode: getMediaMode(),
      driveMode: getDriveAuthMode(),
      preferences: getUserPreferences(database, uid),
    });
  });

  // ==================== HOME ACTIVITY DASHBOARD ====================
  router.get('/home', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const totalExercises = (
      database
        .prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL")
        .get() as { c: number }
    ).c;

    const favoritesCount = (
      database
        .prepare(
          `SELECT COUNT(*) as c FROM user_favorites uf
           JOIN exercises e ON e.id = uf.exercise_id
           WHERE uf.user_id = ? AND e.availability != 'removido'`
        )
        .get(uid) as { c: number }
    ).c;

    const workoutsCount = (
      database.prepare('SELECT COUNT(*) as c FROM workouts WHERE user_id = ?').get(uid) as { c: number }
    ).c;

    const completedSessionsCount = (
      database
        .prepare("SELECT COUNT(*) as c FROM workout_sessions WHERE user_id = ? AND status = 'completed'")
        .get(uid) as { c: number }
    ).c;

    const activeSessionRow = database
      .prepare(
        `SELECT id FROM workout_sessions
         WHERE user_id = ? AND status IN ('active', 'paused')
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(uid) as { id: string } | undefined;

    const activeSession = activeSessionRow ? loadSessionDetail(database, activeSessionRow.id, uid) : null;

    const lastWorkout = database
      .prepare(
        `SELECT w.id, w.name, w.description, w.created_at,
                (SELECT COUNT(*) FROM workout_exercises we WHERE we.workout_id = w.id) as exercise_count
         FROM workouts w
         WHERE w.user_id = ?
         ORDER BY COALESCE(
           (SELECT MAX(ws.started_at) FROM workout_sessions ws WHERE ws.workout_id = w.id AND ws.user_id = ?),
           w.created_at
         ) DESC
         LIMIT 1`
      )
      .get(uid, uid) ?? null;

    const favorites = (
      database
        .prepare(
          `SELECT e.*, 1 as is_favorite
           FROM user_favorites uf
           JOIN exercises e ON e.id = uf.exercise_id
           WHERE uf.user_id = ? AND e.availability != 'removido'
           ORDER BY uf.created_at DESC
           LIMIT 8`
        )
        .all(uid) as Array<Record<string, unknown>>
    ).map((ex) => ({
      ...ex,
      muscle_groups: parseJsonArray<string>(ex.muscle_groups, []),
      is_favorite: true,
    }));

    const recentExercises = (
      database
        .prepare(
          `SELECT e.*,
                  CASE WHEN uf.exercise_id IS NOT NULL THEN 1 ELSE 0 END as is_favorite,
                  ure.viewed_at
           FROM user_recent_exercises ure
           JOIN exercises e ON e.id = ure.exercise_id
           LEFT JOIN user_favorites uf ON uf.exercise_id = e.id AND uf.user_id = ure.user_id
           WHERE ure.user_id = ? AND e.availability != 'removido'
           ORDER BY ure.viewed_at DESC
           LIMIT 8`
        )
        .all(uid) as Array<Record<string, unknown>>
    ).map((ex) => ({
      ...ex,
      muscle_groups: parseJsonArray<string>(ex.muscle_groups, []),
      is_favorite: ex.is_favorite === 1,
    }));

    const recentSessions = database
      .prepare(
        `SELECT ws.*,
                (SELECT COUNT(*) FROM workout_session_exercises wse WHERE wse.session_id = ws.id) as exercises_count,
                (SELECT COUNT(*) FROM workout_session_sets wss
                 JOIN workout_session_exercises wse2 ON wse2.id = wss.session_exercise_id
                 WHERE wse2.session_id = ws.id AND wss.completed = 1) as sets_completed
         FROM workout_sessions ws
         WHERE ws.user_id = ?
         ORDER BY ws.started_at DESC
         LIMIT 5`
      )
      .all(uid);

    const syncRow = database
      .prepare(
        `SELECT MAX(last_synced_at) as last_sync_at,
                SUM(CASE WHEN active = 1 AND status IN ('Conectado', 'Sincronizado') THEN 1 ELSE 0 END) as connected_count
         FROM sources WHERE active = 1`
      )
      .get() as { last_sync_at: string | null; connected_count: number | null };

    return res.json({
      stats: {
        totalExercises,
        favoritesCount,
        workoutsCount,
        completedSessionsCount,
        hasActiveSession: Boolean(activeSession),
      },
      activeSession,
      lastWorkout,
      favorites,
      recentExercises,
      recentSessions,
      sync: {
        connected: (syncRow.connected_count ?? 0) > 0,
        lastSyncedAt: syncRow.last_sync_at ?? null,
      },
    });
  });

  // ==================== EXERCISE BY ID & RECENT VIEW ====================
  router.get('/exercises/:id', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const ex = database
      .prepare(
        `SELECT e.*, s.name as source_name,
                CASE WHEN uf.exercise_id IS NOT NULL THEN 1 ELSE 0 END as is_favorite
         FROM exercises e
         LEFT JOIN sources s ON s.id = e.source_id
         LEFT JOIN user_favorites uf ON uf.exercise_id = e.id AND uf.user_id = ?
         WHERE e.id = ?`
      )
      .get(uid, req.params.id) as Record<string, unknown> | undefined;

    if (!ex) {
      return res.status(404).json({ error: 'Exercício não encontrado.' });
    }

    if (req.query.trackView === '1') {
      database
        .prepare(
          `INSERT INTO user_recent_exercises (user_id, exercise_id, viewed_at)
           VALUES (?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(user_id, exercise_id) DO UPDATE SET viewed_at = CURRENT_TIMESTAMP`
        )
        .run(uid, req.params.id);
    }

    return res.json({
      ...ex,
      muscle_groups: parseJsonArray<string>(ex.muscle_groups, []),
      is_favorite: ex.is_favorite === 1,
    });
  });

  // ==================== FAVORITES ====================
  router.get('/favorites', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const rows = database
      .prepare(
        `SELECT e.*, 1 as is_favorite, uf.created_at as favorited_at
         FROM user_favorites uf
         JOIN exercises e ON e.id = uf.exercise_id
         WHERE uf.user_id = ? AND e.availability != 'removido'
         ORDER BY uf.created_at DESC`
      )
      .all(uid) as Array<Record<string, unknown>>;

    return res.json({
      items: rows.map((ex) => ({
        ...ex,
        muscle_groups: parseJsonArray<string>(ex.muscle_groups, []),
        is_favorite: true,
      })),
    });
  });

  router.post('/favorites/:exerciseId', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const exists = database.prepare('SELECT id FROM exercises WHERE id = ?').get(req.params.exerciseId);
    if (!exists) {
      return res.status(404).json({ error: 'Exercício não encontrado.' });
    }

    database
      .prepare(
        `INSERT INTO user_favorites (user_id, exercise_id, created_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, exercise_id) DO NOTHING`
      )
      .run(uid, req.params.exerciseId);

    return res.status(201).json({ success: true, is_favorite: true });
  });

  router.delete('/favorites/:exerciseId', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    database
      .prepare('DELETE FROM user_favorites WHERE user_id = ? AND exercise_id = ?')
      .run(uid, req.params.exerciseId);

    return res.json({ success: true, is_favorite: false });
  });

  // ==================== USER PREFERENCES ====================
  router.get('/preferences', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;
    return res.json(getUserPreferences(database, uid));
  });

  router.put('/preferences', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const parsed = PreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Preferências inválidas.' });
    }

    const current = getUserPreferences(database, uid);
    const nextView = parsed.data.library_view_mode ?? current.library_view_mode;
    const nextHistory = parsed.data.search_history ?? current.search_history;
    const nextRest = parsed.data.default_rest_seconds ?? current.default_rest_seconds;
    const nextVibration =
      parsed.data.vibration_enabled !== undefined ? parsed.data.vibration_enabled : current.vibration_enabled;

    database
      .prepare(
        `INSERT INTO user_preferences (user_id, library_view_mode, search_history_json, default_rest_seconds, vibration_enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id) DO UPDATE SET
           library_view_mode = excluded.library_view_mode,
           search_history_json = excluded.search_history_json,
           default_rest_seconds = excluded.default_rest_seconds,
           vibration_enabled = excluded.vibration_enabled,
           updated_at = CURRENT_TIMESTAMP`
      )
      .run(uid, nextView, JSON.stringify(nextHistory.slice(0, 10)), nextRest, nextVibration ? 1 : 0);

    return res.json(getUserPreferences(database, uid));
  });

  // ==================== WORKOUT SESSIONS (EXECUTION MODE) ====================
  router.get('/workout-sessions/active', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const row = database
      .prepare(
        `SELECT id FROM workout_sessions
         WHERE user_id = ? AND status IN ('active', 'paused')
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(uid) as { id: string } | undefined;

    if (!row) {
      return res.json({ session: null });
    }
    return res.json({ session: loadSessionDetail(database, row.id, uid) });
  });

  router.post('/workout-sessions', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const parsed = StartSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Informe a ficha de treino para iniciar.' });
    }

    const workout = database
      .prepare('SELECT id, name FROM workouts WHERE id = ? AND user_id = ?')
      .get(parsed.data.workout_id, uid) as { id: string; name: string } | undefined;

    if (!workout) {
      return res.status(404).json({ error: 'Ficha de treino não encontrada.' });
    }

    const existingActive = database
      .prepare(
        `SELECT id FROM workout_sessions WHERE user_id = ? AND status IN ('active', 'paused') ORDER BY updated_at DESC LIMIT 1`
      )
      .get(uid) as { id: string } | undefined;

    if (existingActive && !parsed.data.forceNew) {
      return res.status(409).json({
        error: 'Você já possui um treino em andamento.',
        session: loadSessionDetail(database, existingActive.id, uid),
      });
    }

    const items = database
      .prepare(
        `SELECT we.id as workout_exercise_id, we.exercise_id, we.sets, we.reps, we.rest_seconds, we.order_index,
                e.name as exercise_name, e.primary_muscle, e.category, e.equipment, e.media_type, e.drive_file_id, e.public_link
         FROM workout_exercises we
         JOIN exercises e ON e.id = we.exercise_id
         WHERE we.workout_id = ?
         ORDER BY we.order_index ASC`
      )
      .all(workout.id) as Array<{
      workout_exercise_id: string;
      exercise_id: string;
      sets: number;
      reps: string;
      rest_seconds: number;
      order_index: number;
      exercise_name: string;
      primary_muscle: string;
      category: string;
      equipment: string;
      media_type: string;
      drive_file_id: string;
      public_link: number;
    }>;

    if (items.length === 0) {
      return res.status(400).json({ error: 'Adicione ao menos um exercício à ficha antes de iniciar o treino.' });
    }

    const sessionId = 'ws_' + crypto.randomUUID().slice(0, 12);
    const tx = database.transaction(() => {
      if (existingActive && parsed.data.forceNew) {
        database
          .prepare(
            `UPDATE workout_sessions
             SET status = 'abandoned', finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
             WHERE user_id = ? AND status IN ('active', 'paused')`
          )
          .run(uid);
      }

      database
        .prepare(
          `INSERT INTO workout_sessions (id, user_id, workout_id, workout_name, status, current_exercise_index, rest_duration_seconds)
           VALUES (?, ?, ?, ?, 'active', 0, ?)`
        )
        .run(sessionId, uid, workout.id, workout.name, items[0].rest_seconds || 60);

      const insertEx = database.prepare(
        `INSERT INTO workout_session_exercises (
           id, session_id, workout_exercise_id, exercise_id, exercise_name,
           primary_muscle, category, equipment, media_type, drive_file_id, public_link,
           target_sets, target_reps, rest_seconds, exercise_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertSet = database.prepare(
        `INSERT INTO workout_session_sets (id, session_exercise_id, set_number, weight, repetitions, completed)
         VALUES (?, ?, ?, NULL, NULL, 0)`
      );

      items.forEach((item, idx) => {
        const wseId = 'wse_' + crypto.randomUUID().slice(0, 12);
        insertEx.run(
          wseId,
          sessionId,
          item.workout_exercise_id,
          item.exercise_id,
          item.exercise_name,
          item.primary_muscle,
          item.category,
          item.equipment,
          item.media_type,
          item.drive_file_id,
          item.public_link ?? 0,
          item.sets,
          item.reps,
          item.rest_seconds,
          idx
        );
        const targetCount = Math.max(1, Math.min(item.sets || 3, 20));
        for (let s = 1; s <= targetCount; s++) {
          insertSet.run('wss_' + crypto.randomUUID().slice(0, 12), wseId, s);
        }
      });
    });

    tx();
    return res.status(201).json({ session: loadSessionDetail(database, sessionId, uid) });
  });

  router.get('/workout-sessions', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const sessions = database
      .prepare(
        `SELECT ws.*,
                (SELECT COUNT(*) FROM workout_session_exercises wse WHERE wse.session_id = ws.id) as exercises_count,
                (SELECT COUNT(*) FROM workout_session_sets wss
                 JOIN workout_session_exercises wse2 ON wse2.id = wss.session_exercise_id
                 WHERE wse2.session_id = ws.id AND wss.completed = 1) as sets_completed,
                (SELECT COALESCE(SUM(COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0)), 0)
                 FROM workout_session_sets wss
                 JOIN workout_session_exercises wse3 ON wse3.id = wss.session_exercise_id
                 WHERE wse3.session_id = ws.id AND wss.completed = 1) as volume_kg
         FROM workout_sessions ws
         WHERE ws.user_id = ?
         ORDER BY ws.started_at DESC
         LIMIT 50`
      )
      .all(uid);

    return res.json({ sessions });
  });

  router.get('/workout-sessions/:id', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const session = loadSessionDetail(database, req.params.id, uid);
    if (!session) {
      return res.status(404).json({ error: 'Sessão de treino não encontrada.' });
    }
    return res.json({ session });
  });

  router.patch('/workout-sessions/:id', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const parsed = PatchSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros de sessão inválidos.' });
    }

    const existing = database
      .prepare('SELECT id, status FROM workout_sessions WHERE id = ? AND user_id = ?')
      .get(req.params.id, uid) as { id: string; status: string } | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'Sessão de treino não encontrada.' });
    }

    const d = parsed.data;
    const isEnding = d.status === 'completed' || d.status === 'abandoned';
    const isPausing = d.status === 'paused';

    database
      .prepare(
        `UPDATE workout_sessions SET
           status = COALESCE(?, status),
           current_exercise_index = COALESCE(?, current_exercise_index),
           rest_ends_at = CASE WHEN ? THEN ? ELSE rest_ends_at END,
           rest_duration_seconds = COALESCE(?, rest_duration_seconds),
           rest_paused_remaining_seconds = CASE WHEN ? THEN ? ELSE rest_paused_remaining_seconds END,
           duration_seconds = COALESCE(?, duration_seconds),
           paused_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE paused_at END,
           finished_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE finished_at END,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`
      )
      .run(
        d.status ?? null,
        d.current_exercise_index ?? null,
        d.rest_ends_at !== undefined ? 1 : 0,
        d.rest_ends_at ?? null,
        d.rest_duration_seconds ?? null,
        d.rest_paused_remaining_seconds !== undefined ? 1 : 0,
        d.rest_paused_remaining_seconds ?? null,
        d.duration_seconds ?? null,
        isPausing ? 1 : 0,
        isEnding ? 1 : 0,
        req.params.id,
        uid
      );

    return res.json({ session: loadSessionDetail(database, req.params.id, uid) });
  });

  router.put('/workout-sessions/:id/sets', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const parsed = UpsertSetSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados da série inválidos.' });
    }

    const ownerRow = database
      .prepare(
        `SELECT wse.id
         FROM workout_session_exercises wse
         JOIN workout_sessions ws ON ws.id = wse.session_id
         WHERE wse.id = ? AND ws.id = ? AND ws.user_id = ?`
      )
      .get(parsed.data.session_exercise_id, req.params.id, uid);

    if (!ownerRow) {
      return res.status(404).json({ error: 'Exercício da sessão não encontrado.' });
    }

    const d = parsed.data;
    database
      .prepare(
        `INSERT INTO workout_session_sets (id, session_exercise_id, set_number, weight, repetitions, completed, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE NULL END)
         ON CONFLICT(session_exercise_id, set_number) DO UPDATE SET
           weight = excluded.weight,
           repetitions = excluded.repetitions,
           completed = excluded.completed,
           completed_at = CASE WHEN excluded.completed = 1 THEN COALESCE(workout_session_sets.completed_at, CURRENT_TIMESTAMP) ELSE NULL END`
      )
      .run(
        'wss_' + crypto.randomUUID().slice(0, 12),
        d.session_exercise_id,
        d.set_number,
        d.weight ?? null,
        d.repetitions ?? null,
        d.completed ? 1 : 0,
        d.completed ? 1 : 0
      );

    database
      .prepare('UPDATE workout_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?')
      .run(req.params.id, uid);

    return res.json({ session: loadSessionDetail(database, req.params.id, uid) });
  });

  // ==================== MEU PROGRESSO ====================
  router.get('/progress/summary', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const totalsRow = database
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_sessions,
           SUM(CASE WHEN status IN ('abandoned', 'paused') THEN 1 ELSE 0 END) as interrupted_sessions,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN duration_seconds ELSE 0 END), 0) as total_duration_seconds
         FROM workout_sessions
         WHERE user_id = ?`
      )
      .get(uid) as {
      completed_sessions: number | null;
      interrupted_sessions: number | null;
      total_duration_seconds: number | null;
    };

    const setTotalsRow = database
      .prepare(
        `SELECT
           COUNT(*) as total_sets_completed,
           COALESCE(SUM(COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0)), 0) as total_volume_kg,
           COALESCE(SUM(COALESCE(wss.repetitions, 0)), 0) as total_reps
         FROM workout_session_sets wss
         JOIN workout_session_exercises wse ON wse.id = wss.session_exercise_id
         JOIN workout_sessions ws ON ws.id = wse.session_id
         WHERE ws.user_id = ? AND wss.completed = 1`
      )
      .get(uid) as {
      total_sets_completed: number;
      total_volume_kg: number;
      total_reps: number;
    };

    const weeklyFrequency = database
      .prepare(
        `SELECT
           strftime('%Y-W%W', ws.started_at) as week_key,
           MIN(date(ws.started_at)) as week_start,
           COUNT(DISTINCT ws.id) as sessions,
           COALESCE(SUM(CASE WHEN wss.completed = 1 THEN COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0) ELSE 0 END), 0) as volume_kg,
           COALESCE(SUM(CASE WHEN wss.completed = 1 THEN 1 ELSE 0 END), 0) as sets_completed
         FROM workout_sessions ws
         LEFT JOIN workout_session_exercises wse ON wse.session_id = ws.id
         LEFT JOIN workout_session_sets wss ON wss.session_exercise_id = wse.id
         WHERE ws.user_id = ? AND ws.status IN ('completed', 'active', 'paused')
         GROUP BY week_key
         ORDER BY week_key DESC
         LIMIT 8`
      )
      .all(uid)
      .reverse();

    const monthlyFrequency = database
      .prepare(
        `SELECT
           strftime('%Y-%m', ws.started_at) as month_key,
           COUNT(DISTINCT ws.id) as sessions,
           COALESCE(SUM(CASE WHEN wss.completed = 1 THEN COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0) ELSE 0 END), 0) as volume_kg
         FROM workout_sessions ws
         LEFT JOIN workout_session_exercises wse ON wse.session_id = ws.id
         LEFT JOIN workout_session_sets wss ON wss.session_exercise_id = wse.id
         WHERE ws.user_id = ? AND ws.status IN ('completed', 'active', 'paused')
         GROUP BY month_key
         ORDER BY month_key DESC
         LIMIT 6`
      )
      .all(uid)
      .reverse();

    const exercisesWithLogs = database
      .prepare(
        `SELECT
           wse.exercise_id,
           wse.exercise_name,
           wse.primary_muscle,
           COUNT(DISTINCT ws.id) as sessions_count,
           MAX(COALESCE(wss.weight, 0)) as max_weight,
           COUNT(wss.id) as sets_completed
         FROM workout_session_sets wss
         JOIN workout_session_exercises wse ON wse.id = wss.session_exercise_id
         JOIN workout_sessions ws ON ws.id = wse.session_id
         WHERE ws.user_id = ? AND wss.completed = 1
         GROUP BY wse.exercise_id
         ORDER BY MAX(ws.started_at) DESC`
      )
      .all(uid);

    const sessions = database
      .prepare(
        `SELECT ws.*,
                (SELECT COUNT(*) FROM workout_session_exercises wse WHERE wse.session_id = ws.id) as exercises_count,
                (SELECT COUNT(*) FROM workout_session_sets wss
                 JOIN workout_session_exercises wse2 ON wse2.id = wss.session_exercise_id
                 WHERE wse2.session_id = ws.id AND wss.completed = 1) as sets_completed,
                (SELECT COALESCE(SUM(COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0)), 0)
                 FROM workout_session_sets wss
                 JOIN workout_session_exercises wse3 ON wse3.id = wss.session_exercise_id
                 WHERE wse3.session_id = ws.id AND wss.completed = 1) as volume_kg
         FROM workout_sessions ws
         WHERE ws.user_id = ?
         ORDER BY ws.started_at DESC
         LIMIT 30`
      )
      .all(uid);

    return res.json({
      totals: {
        completedSessions: totalsRow.completed_sessions ?? 0,
        interruptedSessions: totalsRow.interrupted_sessions ?? 0,
        totalDurationSeconds: totalsRow.total_duration_seconds ?? 0,
        totalSetsCompleted: setTotalsRow.total_sets_completed ?? 0,
        totalVolumeKg: Math.round((setTotalsRow.total_volume_kg ?? 0) * 10) / 10,
        totalReps: setTotalsRow.total_reps ?? 0,
      },
      weeklyFrequency,
      monthlyFrequency,
      exercisesWithLogs,
      sessions,
    });
  });

  router.get('/progress/exercise/:exerciseId', (req: AuthenticatedRequest, res) => {
    const uid = getUid(req, res);
    if (!uid) return;

    const points = database
      .prepare(
        `SELECT
           ws.id as session_id,
           ws.workout_name,
           date(ws.started_at) as session_date,
           ws.started_at,
           MAX(COALESCE(wss.weight, 0)) as max_weight,
           COALESCE(SUM(COALESCE(wss.weight, 0) * COALESCE(wss.repetitions, 0)), 0) as volume_kg,
           COUNT(wss.id) as sets_completed,
           COALESCE(SUM(COALESCE(wss.repetitions, 0)), 0) as total_reps
         FROM workout_session_sets wss
         JOIN workout_session_exercises wse ON wse.id = wss.session_exercise_id
         JOIN workout_sessions ws ON ws.id = wse.session_id
         WHERE ws.user_id = ? AND wse.exercise_id = ? AND wss.completed = 1
         GROUP BY ws.id
         ORDER BY ws.started_at ASC
         LIMIT 30`
      )
      .all(uid, req.params.exerciseId);

    return res.json({ exerciseId: req.params.exerciseId, points });
  });

  // ==================== ADMIN USER MANAGEMENT ====================
  router.get('/admin/users', requireAdmin, (_req, res) => {
    const users = database
      .prepare(
        `SELECT u.*,
                (SELECT COUNT(*) FROM workouts w WHERE w.user_id = u.uid) as workouts_count,
                (SELECT COUNT(*) FROM workout_sessions ws WHERE ws.user_id = u.uid AND ws.status = 'completed') as sessions_count
         FROM users u
         ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at ASC`
      )
      .all();
    return res.json({ users });
  });

  router.put('/admin/users/:uid/role', requireAdmin, (req: AuthenticatedRequest, res) => {
    const parsed = UpdateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Perfil inválido.' });
    }

    const target = database
      .prepare('SELECT uid, role FROM users WHERE uid = ?')
      .get(req.params.uid) as { uid: string; role: string } | undefined;
    if (!target) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    if (target.role === 'admin' && parsed.data.role === 'student') {
      const adminCount = (
        database.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
      ).c;
      if (adminCount <= 1) {
        return res.status(400).json({
          error: 'Não é possível remover o último administrador do sistema.',
        });
      }
    }

    database.prepare('UPDATE users SET role = ? WHERE uid = ?').run(parsed.data.role, req.params.uid);
    return res.json({ success: true, uid: req.params.uid, role: parsed.data.role });
  });

  return router;
}
