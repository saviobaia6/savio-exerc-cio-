import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { DATA_DIR } from './index.ts';

const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const AUTO_BACKUP_FILE = path.join(BACKUP_DIR, 'latest-backup.json');

export function setAppMeta(db: Database.Database, key: string, value: string | null): void {
  if (value === null) {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    `INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
  ).run(key, value);
}

export function getAppMeta(db: Database.Database, key: string): { value: string; updated_at: string } | null {
  const row = db.prepare('SELECT value, updated_at FROM app_meta WHERE key = ?').get(key) as
    | { value: string; updated_at: string }
    | undefined;
  return row ?? null;
}

export const BackupPayloadSchema = z.object({
  version: z.number().int().min(1).default(1),
  exportedAt: z.string(),
  sources: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        folder_id: z.string(),
        url: z.string(),
        active: z.number().int().optional(),
      })
    )
    .default([]),
  exerciseOverrides: z
    .array(
      z.object({
        drive_file_id: z.string(),
        name: z.string(),
        description: z.string().nullable().optional(),
        category: z.string(),
        primary_muscle: z.string(),
        secondary_muscles: z.string().nullable().optional(),
        equipment: z.string(),
        movement_pattern: z.string().nullable().optional(),
        joint_actions: z.string().nullable().optional(),
        execution_type: z.string().nullable().optional(),
        body_position: z.string().nullable().optional(),
        ai_confidence: z.number().optional(),
        identification_status: z.string().optional(),
        validation_status: z.string(),
      })
    )
    .default([]),
  workouts: z
    .array(
      z.object({
        id: z.string(),
        user_id: z.string().nullable().optional(),
        name: z.string(),
        description: z.string().nullable().optional(),
        created_at: z.string().optional(),
        exercises: z
          .array(
            z.object({
              id: z.string(),
              drive_file_id: z.string(),
              sets: z.number().int().min(1).max(30),
              reps: z.string(),
              rest_seconds: z.number().int().min(0).max(600),
              notes: z.string().nullable().optional(),
              order_index: z.number().int().min(0),
            })
          )
          .default([]),
      })
    )
    .default([]),
});

export type BackupPayload = z.infer<typeof BackupPayloadSchema>;

export function buildBackupPayload(db: Database.Database): BackupPayload {
  const sources = db
    .prepare('SELECT id, name, folder_id, url, active FROM sources')
    .all() as BackupPayload['sources'];

  const exerciseOverrides = db
    .prepare(
      `SELECT drive_file_id, name, description, category, primary_muscle, secondary_muscles,
              equipment, movement_pattern, joint_actions, execution_type, body_position,
              ai_confidence, identification_status, validation_status
       FROM exercises
       WHERE drive_file_id IS NOT NULL
         AND (validation_status != 'Aguardando validação' OR identification_status != 'Aguardando identificação')`
    )
    .all() as BackupPayload['exerciseOverrides'];

  const rawWorkouts = db
    .prepare('SELECT id, user_id, name, description, created_at FROM workouts ORDER BY created_at ASC')
    .all() as Array<{ id: string; user_id: string | null; name: string; description: string | null; created_at: string }>;

  const itemStmt = db.prepare(
    `SELECT we.id, e.drive_file_id, we.sets, we.reps, we.rest_seconds, we.notes, we.order_index
     FROM workout_exercises we
     JOIN exercises e ON e.id = we.exercise_id
     WHERE we.workout_id = ? AND e.drive_file_id IS NOT NULL
     ORDER BY we.order_index ASC`
  );

  const workouts: BackupPayload['workouts'] = rawWorkouts.map((w) => ({
    ...w,
    exercises: itemStmt.all(w.id) as BackupPayload['workouts'][number]['exercises'],
  }));

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sources,
    exerciseOverrides,
    workouts,
  };
}

export function writeAutoBackup(db: Database.Database): void {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const payload = buildBackupPayload(db);
    fs.writeFileSync(AUTO_BACKUP_FILE, JSON.stringify(payload, null, 2), 'utf8');
    setAppMeta(db, 'last_backup_at', payload.exportedAt);
  } catch {
    // Non-fatal if filesystem is read-only during tests
  }
}

export function restoreBackupPayload(
  db: Database.Database,
  payload: BackupPayload
): { sourcesRestored: number; exercisesUpdated: number; workoutsRestored: number; workoutItemsRestored: number } {
  let sourcesRestored = 0;
  let exercisesUpdated = 0;
  let workoutsRestored = 0;
  let workoutItemsRestored = 0;

  const tx = db.transaction(() => {
    const upsertSource = db.prepare(
      `INSERT INTO sources (id, name, folder_id, url, status, active)
       VALUES (?, ?, ?, ?, 'Aguardando autorização', ?)
       ON CONFLICT(folder_id) DO UPDATE SET name = excluded.name, active = excluded.active`
    );
    for (const s of payload.sources) {
      upsertSource.run(s.id, s.name, s.folder_id, s.url, s.active ?? 1);
      sourcesRestored++;
    }

    const updateEx = db.prepare(
      `UPDATE exercises SET
         name = ?,
         description = ?,
         category = ?,
         primary_muscle = ?,
         secondary_muscles = ?,
         equipment = ?,
         movement_pattern = ?,
         joint_actions = ?,
         execution_type = ?,
         body_position = ?,
         ai_confidence = COALESCE(?, ai_confidence),
         identification_status = COALESCE(?, identification_status),
         validation_status = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE drive_file_id = ?`
    );
    for (const ex of payload.exerciseOverrides) {
      const info = updateEx.run(
        ex.name,
        ex.description ?? null,
        ex.category,
        ex.primary_muscle,
        ex.secondary_muscles ?? null,
        ex.equipment,
        ex.movement_pattern ?? null,
        ex.joint_actions ?? null,
        ex.execution_type ?? null,
        ex.body_position ?? null,
        ex.ai_confidence ?? null,
        ex.identification_status ?? null,
        ex.validation_status,
        ex.drive_file_id
      );
      if (info.changes > 0) exercisesUpdated++;
    }

    const upsertWorkout = db.prepare(
      `INSERT INTO workouts (id, user_id, name, description, created_at)
       VALUES (?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, user_id = COALESCE(workouts.user_id, excluded.user_id)`
    );
    const findExByDrive = db.prepare('SELECT id FROM exercises WHERE drive_file_id = ?');
    const upsertItem = db.prepare(
      `INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, notes, order_index)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         sets = excluded.sets,
         reps = excluded.reps,
         rest_seconds = excluded.rest_seconds,
         notes = excluded.notes,
         order_index = excluded.order_index`
    );

    for (const w of payload.workouts) {
      upsertWorkout.run(w.id, w.user_id ?? null, w.name, w.description ?? '', w.created_at ?? null);
      workoutsRestored++;
      for (const item of w.exercises) {
        const exRow = findExByDrive.get(item.drive_file_id) as { id: string } | undefined;
        if (!exRow) continue;
        upsertItem.run(
          item.id,
          w.id,
          exRow.id,
          item.sets,
          item.reps,
          item.rest_seconds,
          item.notes ?? '',
          item.order_index
        );
        workoutItemsRestored++;
      }
    }
  });

  tx();
  writeAutoBackup(db);
  return { sourcesRestored, exercisesUpdated, workoutsRestored, workoutItemsRestored };
}
