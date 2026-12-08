import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import { z } from 'zod';
import { db } from './server/db';
import { checkFolderAccess, extractFolderId, getServiceAccountInfo } from './server/drive/client';
import { startSync, type SourceRecord } from './server/drive/sync';
import { mediaRouter } from './server/routes/media';
import { requireUser, signMediaParams, type AuthenticatedRequest } from './server/middleware/auth';
import { processIdentificationBatch, smartSearchExercises } from './server/ai/classifier';

dotenv.config();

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Media and thumbnail routes use Firebase Bearer OR short-lived HMAC signed URLs
  app.use('/api', mediaRouter);

  // All remaining /api/* routes strictly require a verified Firebase ID token
  app.use('/api', requireUser);

  // Returns short-lived HMAC parameters for <video src> and <img src>
  app.get('/api/auth/media-signature', (req: AuthenticatedRequest, res) => {
    const uid = req.user?.uid;
    if (!uid) return res.status(401).json({ error: 'Não autenticado.' });
    return res.json(signMediaParams(uid));
  });

  // ==================== SOURCES ROUTES ====================
  app.get('/api/sources', (req, res) => {
    const includeInactive = req.query.includeInactive === 'true';
    const query = includeInactive
      ? 'SELECT * FROM sources ORDER BY active DESC, created_at ASC'
      : 'SELECT * FROM sources WHERE active = 1 ORDER BY created_at ASC';
    const sources = db.prepare(query).all();
    res.json({
      sources,
      serviceAccount: getServiceAccountInfo(),
    });
  });

  app.post('/api/sources', async (req, res) => {
    const parsed = CreateSourceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dados inválidos.', details: parsed.error.flatten() });
    }

    let folderId: string;
    try {
      folderId = extractFolderId(parsed.data.url);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'ID de pasta inválido.' });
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

  app.post('/api/sources/:id/test-access', async (req, res) => {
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
    const httpCode = access.status === 'Sem permissão' ? 403 : 502;
    return res.status(httpCode).json({
      status: access.status,
      message: access.message,
    });
  });

  // ==================== SYNC ROUTES ====================
  app.post('/api/drive/sync', (req, res) => {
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

  app.get('/api/drive/sync/:runId', (req, res) => {
    const run = db.prepare('SELECT * FROM sync_runs WHERE id = ?').get(req.params.runId);
    if (!run) {
      return res.status(404).json({ error: 'Execução de sincronização não encontrada.' });
    }
    return res.json(run);
  });

  // ==================== EXERCISES ROUTES ====================
  app.get('/api/exercises', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 100);
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'Todos';
    const muscle = typeof req.query.muscle === 'string' ? req.query.muscle : 'Todos';
    const equipment = typeof req.query.equipment === 'string' ? req.query.equipment : 'Todos';
    const mediaType = typeof req.query.media_type === 'string' ? req.query.media_type : 'Todos';
    const drivePath = typeof req.query.drive_path === 'string' ? req.query.drive_path : 'Todos';
    const availability = typeof req.query.availability === 'string' ? req.query.availability : 'ativos';
    const validationStatus = typeof req.query.validation_status === 'string' ? req.query.validation_status : 'Todos';
    const sourceId = typeof req.query.source_id === 'string' ? req.query.source_id : 'Todos';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'recent';

    let where = 'WHERE 1=1';
    const params: unknown[] = [];

    if (availability === 'ativos') {
      where += " AND e.availability != 'removido'";
    } else if (availability !== 'Todos') {
      where += ' AND e.availability = ?';
      params.push(availability);
    }

    if (search) {
      where += ' AND (e.name LIKE ? OR e.primary_muscle LIKE ? OR e.equipment LIKE ? OR e.category LIKE ? OR e.drive_path LIKE ?)';
      const term = `%${search}%`;
      params.push(term, term, term, term, term);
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
      .prepare(`SELECT COUNT(*) as total FROM exercises e ${where}`)
      .get(...params) as { total: number };

    const offset = cursor ? Math.max(Number(cursor) || 0, 0) : 0;
    const orderBy =
      sort === 'confidence_asc'
        ? 'ORDER BY e.ai_confidence ASC, e.updated_at DESC'
        : 'ORDER BY e.updated_at DESC, e.name ASC';

    const rows = db
      .prepare(
        `SELECT e.*, s.name as source_name
         FROM exercises e
         LEFT JOIN sources s ON s.id = e.source_id
         ${where}
         ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit + 1, offset) as Array<Record<string, unknown>>;

    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((ex) => ({
      ...ex,
      muscle_groups: typeof ex.muscle_groups === 'string' ? JSON.parse(ex.muscle_groups) : [],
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
    const totalExercises = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido'").get() as { c: number }).c;
    const videoCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND media_type = 'video'").get() as { c: number }).c;
    const imageCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND media_type = 'image'").get() as { c: number }).c;
    const pendingIdentification = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND identification_status = 'Aguardando identificação'").get() as { c: number }).c;
    const lowConfidenceCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND identification_status = 'Identificado pela IA (baixa confiança)'").get() as { c: number }).c;
    const pendingValidation = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND validation_status = 'Aguardando validação'").get() as { c: number }).c;
    const validatedCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE availability != 'removido' AND validation_status = 'Validado'").get() as { c: number }).c;
    const connectedSources = (db.prepare("SELECT COUNT(*) as c FROM sources WHERE active = 1 AND status IN ('Conectado', 'Sincronizado')").get() as { c: number }).c;
    const sourceCount = (db.prepare('SELECT COUNT(*) as c FROM sources WHERE active = 1').get() as { c: number }).c;

    res.json({
      totalExercises,
      videoCount,
      imageCount,
      pendingIdentification,
      lowConfidenceCount,
      pendingValidation,
      validatedCount,
      connectedSources,
      sourceCount,
    });
  });

  app.post('/api/exercises/:id/validate', (req, res) => {
    const parsed = ValidateExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Status de validação inválido.' });
    }
    const result = db
      .prepare('UPDATE exercises SET validation_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(parsed.data.validation_status, req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Exercício não encontrado.' });
    return res.json({ success: true });
  });

  app.put('/api/exercises/:id', (req, res) => {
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
    return res.json({ success: true });
  });

  // ==================== AI ROUTES ====================
  app.post('/api/ai/identify-batch', async (req, res) => {
    const parsed = IdentifyBatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }
    try {
      const result = await processIdentificationBatch(db, parsed.data);
      return res.json({ success: true, ...result });
    } catch (err: unknown) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'Erro no Gemini.' });
    }
  });

  app.post('/api/ai/smart-search', async (req, res) => {
    const parsed = SmartSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Informe uma consulta válida.' });
    }
    try {
      const result = await smartSearchExercises(db, parsed.data.query);
      return res.json(result);
    } catch (err: unknown) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'Erro na busca inteligente.' });
    }
  });

  // ==================== WORKOUTS ROUTES ====================
  app.get('/api/workouts', (_req, res) => {
    const workouts = db.prepare('SELECT * FROM workouts ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const itemsStmt = db.prepare(
      `SELECT we.*, e.name, e.category, e.primary_muscle, e.equipment, e.media_type, e.drive_file_id, e.availability
       FROM workout_exercises we
       JOIN exercises e ON we.exercise_id = e.id
       WHERE we.workout_id = ?
       ORDER BY we.order_index ASC`
    );
    const full = workouts.map((w) => ({
      ...w,
      exercises: itemsStmt.all(w.id),
    }));
    res.json(full);
  });

  app.post('/api/workouts', (req, res) => {
    const parsed = CreateWorkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Nome da ficha é obrigatório.' });
    }
    const id = 'w_' + crypto.randomUUID().slice(0, 8);
    db.prepare('INSERT INTO workouts (id, name, description) VALUES (?, ?, ?)').run(
      id,
      parsed.data.name,
      parsed.data.description ?? ''
    );
    return res.status(201).json({ success: true, id });
  });

  app.post('/api/workouts/:id/exercises', (req, res) => {
    const parsed = AddWorkoutExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.', details: parsed.error.flatten() });
    }
    const workoutExists = db.prepare('SELECT id FROM workouts WHERE id = ?').get(req.params.id);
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

    return res.status(201).json({ success: true, id });
  });

  app.put('/api/workouts/:workoutId/exercises/:itemId', (req, res) => {
    const parsed = UpdateWorkoutExerciseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }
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
    return res.json({ success: true });
  });

  app.put('/api/workouts/:workoutId/reorder', (req, res) => {
    const parsed = ReorderWorkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Lista de ordenação inválida.' });
    }
    const stmt = db.prepare('UPDATE workout_exercises SET order_index = ? WHERE id = ? AND workout_id = ?');
    const tx = db.transaction((ids: string[]) => {
      ids.forEach((itemId, idx) => stmt.run(idx, itemId, req.params.workoutId));
    });
    tx(parsed.data.itemIds);
    return res.json({ success: true });
  });

  app.delete('/api/workouts/:workoutId/exercises/:itemId', (req, res) => {
    const result = db
      .prepare('DELETE FROM workout_exercises WHERE id = ? AND workout_id = ?')
      .run(req.params.itemId, req.params.workoutId);
    if (result.changes === 0) return res.status(404).json({ error: 'Item não encontrado.' });
    return res.json({ success: true });
  });

  app.delete('/api/workouts/:id', (req, res) => {
    const result = db.prepare('DELETE FROM workouts WHERE id = ?').run(req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Ficha não encontrada.' });
    return res.json({ success: true });
  });

  // Vite middleware for dev, static dist for prod
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
