import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
dotenv.config();

import { z } from 'zod';
import { config } from './server/config.ts';
import { db } from './server/db/index.ts';
import {
  BackupPayloadSchema,
  buildBackupPayload,
  getAppMeta,
  restoreBackupPayload,
  writeAutoBackup,
} from './server/db/backup.ts';
import {
  checkFolderAccess,
  extractFolderId,
  getDriveStatus,
  getMediaMode,
  getServiceAccountInfo,
} from './server/drive/client.ts';
import { startSync, type SourceRecord } from './server/drive/sync.ts';
import { mediaRouter } from './server/routes/media.ts';
import { createV2Router } from './server/routes/v2.ts';
import {
  createRequireUser,
  requireAdmin,
  signMediaParams,
  type AuthenticatedRequest,
} from './server/middleware/auth.ts';
import { createRateLimiter } from './server/middleware/rateLimit.ts';
import { processIdentificationBatch, smartSearchExercises } from './server/ai/classifier.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CreateSourceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  url: z.string().trim().min(10).max(500),
});

const SyncRequestSchema = z.object({
  sourceId: z.string().trim().min(1).default('all'),
});

const ValidateExerciseSchema = z.object({
  validation_status: z.enum(['Validado', 'Rejeitado', 'Aguardando validação']),
});

const UpdateExerciseSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  primary_muscle: z.string().trim().min(1).max(120).optional(),
  secondary_muscles: z.string().max(500).optional(),
  equipment: z.string().trim().min(1).max(120).optional(),
  movement_pattern: z.string().max(200).optional(),
  joint_actions: z.string().max(300).optional(),
  execution_type: z.string().max(120).optional(),
  body_position: z.string().max(120).optional(),
  validation_status: z.enum(['Validado', 'Rejeitado', 'Aguardando validação']).optional(),
});

const IdentifyBatchSchema = z.object({
  sourceId: z.string().trim().optional(),
  batchSize: z.number().int().min(1).max(10).optional(),
});

const SmartSearchSchema = z.object({
  query: z.string().trim().min(1).max(300),
});

const CreateWorkoutSchema = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().max(500).optional(),
});

const AddWorkoutExerciseSchema = z.object({
  exercise_id: z.string().trim().min(1),
  sets: z.number().int().min(1).max(30).default(3),
  reps: z.string().trim().min(1).max(40).default('10-12'),
  rest_seconds: z.number().int().min(0).max(600).default(60),
  notes: z.string().max(400).optional(),
  order_index: z.number().int().min(0).max(500).optional(),
});

const UpdateWorkoutExerciseSchema = z.object({
  sets: z.number().int().min(1).max(30).optional(),
  reps: z.string().trim().min(1).max(40).optional(),
  rest_seconds: z.number().int().min(0).max(600).optional(),
  notes: z.string().max(400).optional(),
});

const ReorderWorkoutSchema = z.object({
  itemIds: z.array(z.string().trim().min(1)).min(1).max(500),
});

const ExercisesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(24),
  cursor: z.string().trim().max(20).optional(),
  search: z.string().trim().max(300).default(''),
  category: z.string().trim().max(80).default('Todos'),
  muscle: z.string().trim().max(120).default('Todos'),
  equipment: z.string().trim().max(120).default('Todos'),
  media_type: z.enum(['Todos', 'video', 'image', 'pdf']).default('Todos'),
  drive_path: z.string().trim().max(300).default('Todos'),
  availability: z.enum(['ativos', 'disponivel', 'alterado', 'removido', 'Todos']).default('ativos'),
  validation_status: z.enum(['Todos', 'Validado', 'Rejeitado', 'Aguardando validação']).default('Todos'),
  source_id: z.string().trim().max(80).default('Todos'),
  include_duplicates: z.enum(['true', 'false']).default('false'),
  favorites_only: z.enum(['true', 'false']).default('false'),
  sort: z.enum(['recent', 'confidence_asc']).default('recent'),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Media and thumbnail routes use Firebase Bearer OR short-lived HMAC signed URLs
  app.use('/api', mediaRouter);

  // All remaining /api/* routes strictly require a verified Firebase ID token + user record
  app.use('/api', createRequireUser(db));
  app.use('/api', createRateLimiter({ windowMs: 60_000, max: 240, keyPrefix: 'api-general' }));
  app.use('/api/ai', createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'api-ai' }));
  app.use('/api/drive/sync', createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'api-sync' }));

  // Returns short-lived HMAC parameters for <video src> and <img src>
  app.get('/api/auth/media-signature', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });
    return res.json(signMediaParams(uid));
  });

  // ==================== DRIVE DIAGNOSTICS ROUTE (ADMIN) ====================
  app.get('/api/drive/status', requireAdmin, (_req, res) => {
    res.json(getDriveStatus());
  });

  // ==================== SOURCES & LIMITS ROUTES (ADMIN) ====================
  app.get('/api/sources', requireAdmin, (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    const query = includeInactive
      ? 'SELECT * FROM sources ORDER BY active DESC, created_at ASC'
      : 'SELECT * FROM sources WHERE active = 1 ORDER BY created_at ASC';
    const sources = db.prepare(query).all();
    const pendingGeminiQuota = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND identification_status = 'Aguardando identificação'"
        )
        .get() as { c: number }
    ).c;

    res.json({
      sources,
      serviceAccount: getServiceAccountInfo(),
      mediaMode: getMediaMode(),
      limits: {
        driveQuotaError: getAppMeta(db, 'drive_last_quota_error'),
        geminiQuotaError: getAppMeta(db, 'gemini_last_quota_error'),
        pendingGeminiQuota,
        lastBackupAt: getAppMeta(db, 'last_backup_at')?.value ?? null,
      },
    });
  });

  app.post('/api/sources', requireAdmin, async (req, res) => {
    const parsed = CreateSourceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.flatten() });
    }

    let folderId: string;
    try {
      folderId = extractFolderId(parsed.data.url);
    } catch {
      return res.status(400).json({ error: 'URL ou ID de pasta do Google Drive inválido.' });
    }

    const access = await checkFolderAccess(folderId);
    const id = 'src_' + crypto.randomUUID().slice(0, 8);
    const finalUrl = parsed.data.url.startsWith('http')
      ? parsed.data.url
      : `https://drive.google.com/drive/folders/${folderId}`;
    const lastError = access.status === 'Conectado' ? null : access.message;
    const visibility = access.status === 'Conectado' ? (access.shared ? 'Compartilhada' : 'Privada') : 'Desconhecida';

    try {
      db.prepare(
        `INSERT INTO sources (id, name, folder_id, url, status, active, last_error, visibility, file_count)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0)`
      ).run(id, parsed.data.name, folderId, finalUrl, access.status, lastError, visibility);
    } catch {
      return res.status(409).json({ error: 'Esta pasta do Google Drive já está cadastrada.' });
    }

    return res.status(access.status === 'Conectado' ? 201 : 200).json({
      id,
      folder_id: folderId,
      status: access.status,
      message: access.status === 'Conectado' ? 'Pasta conectada com sucesso.' : access.message,
    });
  });

  app.post('/api/sources/:id/test-access', requireAdmin, async (req, res) => {
    const source = db.prepare('SELECT * FROM sources WHERE id = ?').get(req.params.id) as SourceRecord | undefined;
    if (!source) {
      return res.status(404).json({ error: 'Fonte não encontrada.' });
    }

    const access = await checkFolderAccess(source.folder_id);
    if (access.status === 'Conectado') {
      const visibility = access.shared ? 'Compartilhada' : 'Privada / Conta de Serviço';
      db.prepare(`UPDATE sources SET status = 'Conectado', visibility = ?, last_error = NULL WHERE id = ?`).run(
        visibility,
        source.id
      );
      return res.json({
        status: 'Conectado',
        name: access.name,
        visibility,
        message: `Pasta "${access.name}" acessível em modo somente leitura.`,
      });
    }

    db.prepare(`UPDATE sources SET status = ?, last_error = ? WHERE id = ?`).run(
      access.status,
      access.message,
      source.id
    );
    return res.status(access.httpStatus).json({
      status: access.status,
      message: access.message,
    });
  });

  // ==================== SYNC ROUTES (ADMIN) ====================
  app.post('/api/drive/sync', requireAdmin, (req, res) => {
    const parsed = SyncRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }

    const { sourceId } = parsed.data;
    const sources =
      sourceId === 'all'
        ? (db.prepare('SELECT * FROM sources WHERE active = 1').all() as SourceRecord[])
        : ([db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId)].filter(Boolean) as SourceRecord[]);

    if (sources.length === 0) {
      return res.status(404).json({ error: 'Nenhuma fonte ativa encontrada para sincronizar.' });
    }

    const runIds = sources.map((src) => startSync(db, src));
    return res.status(202).json({ runIds });
  });

  app.get('/api/drive/sync/:runId', requireAdmin, (req, res) => {
    const run = db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(req.params.runId);
    if (!run) {
      return res.status(404).json({ error: 'Execução de sincronização não encontrada.' });
    }
    return res.json(run);
  });

  // ==================== EXERCISES ROUTES ====================
  app.get('/api/exercises', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid ?? '';
    const parsedQuery = ExercisesQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ error: 'Filtros de consulta inválidos.' });
    }
    const {
      limit,
      cursor,
      search,
      category,
      muscle,
      equipment,
      media_type: mediaType,
      drive_path: drivePath,
      availability,
      validation_status: validationStatus,
      source_id: sourceId,
      include_duplicates: includeDuplicates,
      favorites_only: favoritesOnly,
      sort,
    } = parsedQuery.data;

    let where = 'WHERE 1=1';
    const params: unknown[] = [];

    if (includeDuplicates !== 'true') {
      where += ' AND e.duplicate_of IS NULL';
    }

    if (favoritesOnly === 'true') {
      where += ' AND uf.exercise_id IS NOT NULL';
    }

    if (availability === 'ativos') {
      where += " AND e.availability != 'removido'";
    } else if (availability !== 'Todos') {
      where += ' AND e.availability = ?';
      params.push(availability);
    }

    if (search) {
      where +=
        " AND (e.name LIKE ? OR e.primary_muscle LIKE ? OR COALESCE(e.secondary_muscles, '') LIKE ? OR e.equipment LIKE ? OR e.category LIKE ? OR e.drive_path LIKE ?)";
      const term = `%${search}%`;
      params.push(term, term, term, term, term, term);
    }
    if (category !== 'Todos') {
      where += ' AND e.category = ?';
      params.push(category);
    }
    if (muscle !== 'Todos') {
      where += ' AND (e.primary_muscle LIKE ? OR e.secondary_muscles LIKE ?)';
      params.push(`%${muscle}%`, `%${muscle}%`);
    }
    if (equipment !== 'Todos') {
      where += ' AND e.equipment LIKE ?';
      params.push(`%${equipment}%`);
    }
    if (mediaType !== 'Todos') {
      where += ' AND e.media_type = ?';
      params.push(mediaType);
    }
    if (drivePath !== 'Todos') {
      where += ' AND e.drive_path = ?';
      params.push(drivePath);
    }
    if (validationStatus !== 'Todos') {
      where += ' AND e.validation_status = ?';
      params.push(validationStatus);
    }
    if (sourceId !== 'Todos') {
      where += ' AND e.source_id = ?';
      params.push(sourceId);
    }

    const totalRow = db
      .prepare(
        `SELECT COUNT(*) as total
         FROM exercises e
         LEFT JOIN user_favorites uf ON uf.exercise_id = e.id AND uf.user_id = ?
         ${where}`
      )
      .get(uid, ...params) as { total: number };

    const offset = cursor ? Math.max(Number(cursor) || 0, 0) : 0;
    const orderBy =
      sort === 'confidence_asc'
        ? 'ORDER BY e.ai_confidence ASC, e.updated_at DESC'
        : 'ORDER BY e.updated_at DESC, e.name ASC';

    const rows = db
      .prepare(
        `SELECT e.*, s.name as source_name,
                CASE WHEN uf.exercise_id IS NOT NULL THEN 1 ELSE 0 END as is_favorite
         FROM exercises e
         LEFT JOIN sources s ON s.id = e.source_id
         LEFT JOIN user_favorites uf ON uf.exercise_id = e.id AND uf.user_id = ?
         ${where}
         ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(uid, ...params, limit + 1, offset) as Array<Record<string, unknown>>;

    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((ex) => ({
      ...ex,
      muscle_groups: typeof ex.muscle_groups === 'string' ? JSON.parse(ex.muscle_groups) : [],
      is_favorite: ex.is_favorite === 1,
    }));

    return res.json({
      items,
      nextCursor: hasMore ? String(offset + limit) : null,
      total: totalRow.total,
    });
  });

  app.get('/api/exercises/filters', (_req, res) => {
    const paths = db
      .prepare("SELECT DISTINCT drive_path FROM exercises WHERE availability != 'removido' AND drive_path IS NOT NULL AND drive_path != '' ORDER BY drive_path ASC")
      .all() as Array<{ drive_path: string }>;
    const equipments = db
      .prepare("SELECT DISTINCT equipment FROM exercises WHERE availability != 'removido' AND equipment IS NOT NULL ORDER BY equipment ASC")
      .all() as Array<{ equipment: string }>;
    const muscles = db
      .prepare("SELECT DISTINCT primary_muscle FROM exercises WHERE availability != 'removido' AND primary_muscle IS NOT NULL ORDER BY primary_muscle ASC")
      .all() as Array<{ primary_muscle: string }>;

    res.json({
      paths: paths.map((p) => p.drive_path),
      equipments: equipments.map((e) => e.equipment),
      muscles: muscles.map((m) => m.primary_muscle),
    });
  });

  app.get('/api/exercises/stats', (_req, res) => {
    const totalExercises = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL").get() as { c: number }).c;
    const videoCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND media_type = 'video'").get() as { c: number }).c;
    const imageCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND media_type = 'image'").get() as { c: number }).c;
    const pdfCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND media_type = 'pdf'").get() as { c: number }).c;
    const pendingIdentification = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND identification_status = 'Aguardando identificação'").get() as { c: number }).c;
    const lowConfidenceCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND identification_status = 'Identificado pela IA (baixa confiança)'").get() as { c: number }).c;
    const pendingValidation = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND validation_status = 'Aguardando validação'").get() as { c: number }).c;
    const validatedCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND duplicate_of IS NULL AND validation_status = 'Validado'").get() as { c: number }).c;
    const connectedSources = (db.prepare("SELECT COUNT(*) as c FROM sources WHERE active = 1 AND status IN ('Conectado', 'Sincronizado')").get() as { c: number }).c;
    const sourceCount = (db.prepare('SELECT COUNT(*) as c FROM sources WHERE active = 1').get() as { c: number }).c;

    res.json({
      totalExercises,
      videoCount,
      imageCount,
      pdfCount,
      pendingIdentification,
      lowConfidenceCount,
      pendingValidation,
      validatedCount,
      connectedSources,
      sourceCount,
    });
  });

  app.post('/api/exercises/:id/validate', requireAdmin, (req, res) => {
    const parsed = ValidateExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Status de validação inválido.' });
    }
    const result = db
      .prepare('UPDATE exercises SET validation_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(parsed.data.validation_status, req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Exercício não encontrado.' });
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  app.put('/api/exercises/:id', requireAdmin, (req, res) => {
    const parsed = UpdateExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const result = db
      .prepare(
        `UPDATE exercises SET
           name = COALESCE(?, name),
           description = COALESCE(?, description),
           category = COALESCE(?, category),
           primary_muscle = COALESCE(?, primary_muscle),
           secondary_muscles = COALESCE(?, secondary_muscles),
           equipment = COALESCE(?, equipment),
           movement_pattern = COALESCE(?, movement_pattern),
           joint_actions = COALESCE(?, joint_actions),
           execution_type = COALESCE(?, execution_type),
           body_position = COALESCE(?, body_position),
           validation_status = COALESCE(?, validation_status),
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .run(
        d.name ?? null,
        d.description ?? null,
        d.category ?? null,
        d.primary_muscle ?? null,
        d.secondary_muscles ?? null,
        d.equipment ?? null,
        d.movement_pattern ?? null,
        d.joint_actions ?? null,
        d.execution_type ?? null,
        d.body_position ?? null,
        d.validation_status ?? null,
        req.params.id
      );

    if (result.changes === 0) return res.status(404).json({ error: 'Exercício não encontrado.' });
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  // ==================== AI ROUTES ====================
  app.post('/api/ai/identify-batch', requireAdmin, async (req, res) => {
    const parsed = IdentifyBatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }
    try {
      const result = await processIdentificationBatch(db, parsed.data);
      return res.json({ success: true, ...result });
    } catch (err: unknown) {
      console.error('Erro no lote Gemini:', err);
      return res.status(502).json({ error: 'Erro temporário ao classificar exercícios com IA.' });
    }
  });

  app.post('/api/ai/smart-search', async (req, res) => {
    const parsed = SmartSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Informe uma consulta válida (máximo 300 caracteres).' });
    }
    try {
      const result = await smartSearchExercises(db, parsed.data.query);
      return res.json(result);
    } catch (err: unknown) {
      console.error('Erro na busca inteligente Gemini:', err);
      return res.status(502).json({ error: 'Erro temporário ao executar a busca inteligente.' });
    }
  });

  // ==================== WORKOUTS ROUTES (SCOPED BY USER) ====================
  app.get('/api/workouts', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const workouts = db
      .prepare('SELECT * FROM workouts WHERE user_id = ? ORDER BY created_at DESC')
      .all(uid) as Array<Record<string, unknown>>;
    const itemsStmt = db.prepare(
      `SELECT we.*, e.name, e.category, e.primary_muscle, e.equipment, e.media_type, e.drive_file_id, e.availability, e.public_link
       FROM workout_exercises we
       JOIN exercises e ON we.exercise_id = e.id
       WHERE we.workout_id = ?
       ORDER BY we.order_index ASC`
    );
    const full = workouts.map((w) => ({
      ...w,
      exercises: itemsStmt.all(w.id),
    }));
    return res.json(full);
  });

  app.post('/api/workouts', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const parsed = CreateWorkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Nome da ficha é obrigatório.' });
    }
    const id = 'w_' + crypto.randomUUID().slice(0, 8);
    db.prepare('INSERT INTO workouts (id, user_id, name, description) VALUES (?, ?, ?, ?)').run(
      id,
      uid,
      parsed.data.name,
      parsed.data.description ?? ''
    );
    writeAutoBackup(db);
    return res.status(201).json({ success: true, id });
  });

  app.post('/api/workouts/:id/exercises', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const parsed = AddWorkoutExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.', details: parsed.error.flatten() });
    }
    const workoutExists = db.prepare('SELECT id FROM workouts WHERE id = ? AND user_id = ?').get(req.params.id, uid);
    if (!workoutExists) return res.status(404).json({ error: 'Ficha de treino não encontrada.' });

    const exExists = db.prepare('SELECT id FROM exercises WHERE id = ?').get(parsed.data.exercise_id);
    if (!exExists) return res.status(404).json({ error: 'Exercício não encontrado.' });

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(order_index), -1) as m FROM workout_exercises WHERE workout_id = ?')
      .get(req.params.id) as { m: number };
    const orderIdx = parsed.data.order_index ?? maxRow.m + 1;

    const id = 'we_' + crypto.randomUUID().slice(0, 8);
    db.prepare(
      `INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, notes, order_index)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.params.id,
      parsed.data.exercise_id,
      parsed.data.sets,
      parsed.data.reps,
      parsed.data.rest_seconds,
      parsed.data.notes ?? '',
      orderIdx
    );

    writeAutoBackup(db);
    return res.status(201).json({ success: true, id });
  });

  app.put('/api/workouts/:workoutId/exercises/:itemId', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const parsed = UpdateWorkoutExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }
    const owner = db.prepare('SELECT id FROM workouts WHERE id = ? AND user_id = ?').get(req.params.workoutId, uid);
    if (!owner) return res.status(404).json({ error: 'Ficha não encontrada.' });

    const d = parsed.data;
    const result = db
      .prepare(
        `UPDATE workout_exercises SET
           sets = COALESCE(?, sets),
           reps = COALESCE(?, reps),
           rest_seconds = COALESCE(?, rest_seconds),
           notes = COALESCE(?, notes)
         WHERE id = ? AND workout_id = ?`
      )
      .run(
        d.sets ?? null,
        d.reps ?? null,
        d.rest_seconds ?? null,
        d.notes ?? null,
        req.params.itemId,
        req.params.workoutId
      );
    if (result.changes === 0) return res.status(404).json({ error: 'Item não encontrado.' });
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  app.put('/api/workouts/:workoutId/reorder', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const parsed = ReorderWorkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Lista de ordenação inválida.' });
    }
    const owner = db.prepare('SELECT id FROM workouts WHERE id = ? AND user_id = ?').get(req.params.workoutId, uid);
    if (!owner) return res.status(404).json({ error: 'Ficha não encontrada.' });

    const stmt = db.prepare('UPDATE workout_exercises SET order_index = ? WHERE id = ? AND workout_id = ?');
    const tx = db.transaction((ids: string[]) => {
      ids.forEach((itemId, idx) => stmt.run(idx, itemId, req.params.workoutId));
    });
    tx(parsed.data.itemIds);
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  app.delete('/api/workouts/:workoutId/exercises/:itemId', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const owner = db.prepare('SELECT id FROM workouts WHERE id = ? AND user_id = ?').get(req.params.workoutId, uid);
    if (!owner) return res.status(404).json({ error: 'Ficha não encontrada.' });

    const result = db
      .prepare('DELETE FROM workout_exercises WHERE id = ? AND workout_id = ?')
      .run(req.params.itemId, req.params.workoutId);
    if (result.changes === 0) return res.status(404).json({ error: 'Item não encontrado.' });
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  app.delete('/api/workouts/:id', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });

    const result = db.prepare('DELETE FROM workouts WHERE id = ? AND user_id = ?').run(req.params.id, uid);
    if (result.changes === 0) return res.status(404).json({ error: 'Ficha não encontrada.' });
    writeAutoBackup(db);
    return res.json({ success: true });
  });

  // ==================== BACKUP ROUTES (ADMIN) ====================
  app.get('/api/backup/export', requireAdmin, (_req, res) => {
    const payload = buildBackupPayload(db);
    res.setHeader('Content-Disposition', 'attachment; filename="biblioteca-exercicios-backup.json"');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/backup/import', requireAdmin, (req, res) => {
    const parsed = BackupPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Arquivo de backup JSON inválido.', details: parsed.error.flatten() });
    }
    const summary = restoreBackupPayload(db, parsed.data);
    return res.json({ success: true, ...summary });
  });

  // ==================== V2 ROUTES (HOME, BY ID, FAVORITES, SESSIONS, PROGRESS, ADMIN USERS) ====================
  app.use('/api', createV2Router(db));

  // Vite middleware for dev, static dist for prod
  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: !config.disableHmr },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(config.port, () => {
    console.log(`Server running on http://localhost:${config.port}`);
  });
}

startServer();
