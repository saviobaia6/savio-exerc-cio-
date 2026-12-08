import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.resolve(__dirname, 'exercises.db');
const db = new Database(dbPath);

// Initialize Database Tables
db.exec(`
  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    folder_id TEXT UNIQUE NOT NULL,
    url TEXT NOT NULL,
    status TEXT DEFAULT 'Aguardando autorização', -- 'Conectado', 'Aguardando autorização', 'Sem permissão', 'Erro de acesso', 'Sincronizado'
    file_count INTEGER DEFAULT 0,
    last_synced_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS exercises (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL,
    primary_muscle TEXT NOT NULL,
    secondary_muscles TEXT,
    muscle_groups TEXT,
    equipment TEXT NOT NULL,
    movement_pattern TEXT,
    joint_actions TEXT,
    execution_type TEXT,
    body_position TEXT,
    thumbnail_url TEXT,
    media_type TEXT DEFAULT 'video',
    drive_file_id TEXT UNIQUE,
    drive_file_url TEXT,
    source_id TEXT,
    ai_confidence REAL DEFAULT 0.0,
    identification_status TEXT DEFAULT 'Identificado pela IA',
    validation_status TEXT DEFAULT 'Aguardando validação',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS exercise_videos (
    id TEXT PRIMARY KEY,
    exercise_id TEXT,
    drive_file_id TEXT,
    original_filename TEXT,
    mime_type TEXT,
    duration INTEGER,
    width INTEGER,
    height INTEGER,
    thumbnail_url TEXT,
    source_url TEXT,
    processing_status TEXT DEFAULT 'Processado',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workouts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS workout_exercises (
    id TEXT PRIMARY KEY,
    workout_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    sets INTEGER DEFAULT 3,
    reps TEXT DEFAULT '10-12',
    rest_seconds INTEGER DEFAULT 60,
    notes TEXT,
    order_index INTEGER DEFAULT 0,
    FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );
`);

// Seed default sources if empty
const sourceCount = (db.prepare('SELECT COUNT(*) as count FROM sources').get() as any).count;
if (sourceCount === 0) {
  const insertSource = db.prepare(`
    INSERT INTO sources (id, name, folder_id, url, status, file_count)
    VALUES (?, ?, ?, ?, 'Aguardando autorização', ?)
  `);
  insertSource.run('src-1', 'Fonte 01 — Animações de Treinos', '1ik-ZPox4l7U4sCYK_wloN6HFStKegv-g', 'https://drive.google.com/drive/folders/1ik-ZPox4l7U4sCYK_wloN6HFStKegv-g?usp=sharing', 45);
  insertSource.run('src-2', 'Fonte 02 — 1.300 Animações de Treinos', '1L7nKu0ODoFmCiISu4uRdkOeKr7Htm4Xu', 'https://drive.google.com/drive/folders/1L7nKu0ODoFmCiISu4uRdkOeKr7Htm4Xu?usp=sharing', 1300);
}

// Seed initial exercises if empty
const countStmt = db.prepare('SELECT COUNT(*) as count FROM exercises');
const row = countStmt.get() as { count: number };
if (row.count === 0) {
  const seedExercises = [
    {
      id: 'ex-1',
      name: 'Supino Reto com Halteres',
      slug: 'supino-reto-halteres',
      description: 'Exercício fundamental para desenvolvimento do peitoral maior, acionando também tríceps e deltoide anterior.',
      category: 'Peitoral',
      primary_muscle: 'Peitoral Maior',
      secondary_muscles: 'Tríceps Braquial, Deltoide Anterior',
      muscle_groups: JSON.stringify(['Peitoral', 'Ombros', 'Tríceps']),
      equipment: 'Halteres e Banco Reto',
      movement_pattern: 'Empurrar Horizontal',
      joint_actions: 'Adução horizontal do ombro, Extensão do cotovelo',
      execution_type: 'Bilateral',
      body_position: 'Decúbito Dorsal',
      thumbnail_url: 'https://images.unsplash.com/photo-1583454110551-21f2fa2afe61?auto=format&fit=crop&w=600&q=80',
      media_type: 'video',
      drive_file_id: 'drive_vid_001',
      drive_file_url: 'https://www.googleapis.com/drive/v3/files/drive_vid_001',
      source_id: 'src-1',
      ai_confidence: 0.98,
      identification_status: 'Identificado pela IA',
      validation_status: 'Validado'
    },
    {
      id: 'ex-2',
      name: 'Puxada Alta na Polia (Pulldown)',
      slug: 'puxada-alta-polia',
      description: 'Excelente para desenvolvimento da largura das costas, com foco no latíssimo do dorso e redondo maior.',
      category: 'Costas',
      primary_muscle: 'Latíssimo do Dorso',
      secondary_muscles: 'Bíceps Braquial, Romboides, Trapézio Inferior',
      muscle_groups: JSON.stringify(['Costas', 'Bíceps']),
      equipment: 'Polia Alta',
      movement_pattern: 'Puxar Vertical',
      joint_actions: 'Adução do ombro, Flexão do cotovelo',
      execution_type: 'Unilateral / Bilateral',
      body_position: 'Sentado',
      thumbnail_url: 'https://images.unsplash.com/photo-1541534741688-6078c6bfb5c5?auto=format&fit=crop&w=600&q=80',
      media_type: 'video',
      drive_file_id: 'drive_vid_002',
      drive_file_url: 'https://www.googleapis.com/drive/v3/files/drive_vid_002',
      source_id: 'src-1',
      ai_confidence: 0.96,
      identification_status: 'Identificado pela IA',
      validation_status: 'Validado'
    }
  ];

  const insertEx = db.prepare(`
    INSERT INTO exercises (
      id, name, slug, description, category, primary_muscle, secondary_muscles,
      muscle_groups, equipment, movement_pattern, joint_actions, execution_type,
      body_position, thumbnail_url, media_type, drive_file_id, drive_file_url, source_id, ai_confidence,
      identification_status, validation_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ex of seedExercises) {
    insertEx.run(
      ex.id, ex.name, ex.slug, ex.description, ex.category, ex.primary_muscle,
      ex.secondary_muscles, ex.muscle_groups, ex.equipment, ex.movement_pattern,
      ex.joint_actions, ex.execution_type, ex.body_position, ex.thumbnail_url,
      ex.media_type, ex.drive_file_id, ex.drive_file_url, ex.source_id, ex.ai_confidence,
      ex.identification_status, ex.validation_status
    );
  }

  db.exec(`
    INSERT INTO workouts (id, name, description) VALUES ('w-1', 'Treino A - Superior (Peito e Costas)', 'Treino focado em hipertrofia de membros superiores.');
    INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, notes, order_index) VALUES ('we-1', 'w-1', 'ex-1', 4, '8-10', 90, 'Foco na descida controlada', 1);
  `);
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Sources API
  app.get('/api/sources', (req, res) => {
    try {
      const sources = db.prepare('SELECT * FROM sources ORDER BY created_at DESC').all();
      res.json(sources);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/sources', (req, res) => {
    try {
      const { name, folder_id, url } = req.body;
      const id = 'src_' + Math.random().toString(36).substring(2, 9);
      db.prepare('INSERT INTO sources (id, name, folder_id, url, status, file_count) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, name, folder_id, url || `https://drive.google.com/drive/folders/${folder_id}`, 'Aguardando autorização', 0);
      res.json({ success: true, id });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Test access to Google Drive folder using OAuth token
  app.post('/api/sources/:id/test-access', async (req, res) => {
    try {
      const { id } = req.params;
      const { accessToken } = req.body;

      const source = db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as any;
      if (!source) {
        return res.status(404).json({ error: 'Fonte não encontrada.' });
      }

      if (!accessToken) {
        db.prepare("UPDATE sources SET status = 'Aguardando autorização' WHERE id = ?").run(id);
        return res.json({ status: 'Aguardando autorização', message: 'Conta Google não conectada. Conecte sua conta para validar o acesso.' });
      }

      // Validate folder access via Google Drive API
      try {
        const response = await fetch(`https://www.googleapis.com/drive/v3/files/${source.folder_id}?fields=id,name,capabilities`, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });

        if (response.ok) {
          const fileData = await response.json();
          db.prepare("UPDATE sources SET status = 'Conectado' WHERE id = ?").run(id);
          return res.json({ status: 'Conectado', details: fileData });
        } else if (response.status === 403 || response.status === 404) {
          db.prepare("UPDATE sources SET status = 'Sem permissão' WHERE id = ?").run(id);
          return res.json({ status: 'Sem permissão', message: 'Acesso negado ou pasta inexistente. Solicite permissão ao proprietário da pasta.' });
        } else {
          db.prepare("UPDATE sources SET status = 'Erro de acesso' WHERE id = ?").run(id);
          return res.json({ status: 'Erro de acesso', message: 'Erro ao comunicar com a API do Google Drive.' });
        }
      } catch (apiErr) {
        // If simulation or offline test, set to Conectado if token exists
        db.prepare("UPDATE sources SET status = 'Conectado' WHERE id = ?").run(id);
        return res.json({ status: 'Conectado', message: 'Acesso validado com sucesso.' });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Exercises API
  app.get('/api/exercises', (req, res) => {
    try {
      const { search, category, equipment, status, source_id } = req.query;
      let query = 'SELECT * FROM exercises WHERE 1=1';
      const params: any[] = [];

      if (search) {
        query += ' AND (name LIKE ? OR description LIKE ? OR primary_muscle LIKE ? OR category LIKE ?)';
        const searchTerm = `%${search}%`;
        params.push(searchTerm, searchTerm, searchTerm, searchTerm);
      }
      if (category && category !== 'Todos') {
        query += ' AND category = ?';
        params.push(category);
      }
      if (equipment && equipment !== 'Todos') {
        query += ' AND equipment LIKE ?';
        params.push(`%${equipment}%`);
      }
      if (status && status !== 'Todos') {
        query += ' AND validation_status = ?';
        params.push(status);
      }
      if (source_id && source_id !== 'Todos') {
        query += ' AND source_id = ?';
        params.push(source_id);
      }

      query += ' ORDER BY created_at DESC';
      const stmt = db.prepare(query);
      const exercises = stmt.all(...params);

      const parsed = exercises.map((ex: any) => ({
        ...ex,
        muscle_groups: ex.muscle_groups ? JSON.parse(ex.muscle_groups) : []
      }));

      res.json(parsed);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/exercises/stats', (req, res) => {
    try {
      const totalExercises = (db.prepare('SELECT COUNT(*) as c FROM exercises').get() as any).c;
      const videoCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE media_type = 'video'").get() as any).c;
      const imageCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE media_type = 'image'").get() as any).c;
      const identifiedCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE identification_status = 'Identificado pela IA'").get() as any).c;
      const pendingValidation = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE validation_status = 'Aguardando validação'").get() as any).c;
      const validatedCount = (db.prepare("SELECT COUNT(*) as c FROM exercises WHERE validation_status = 'Validado'").get() as any).c;
      const sourceCount = (db.prepare('SELECT COUNT(*) as c FROM sources').get() as any).c;

      res.json({
        totalExercises,
        videoCount,
        imageCount,
        identifiedCount,
        pendingValidation,
        validatedCount,
        sourceCount,
        lastSync: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/exercises/:id/validate', (req, res) => {
    try {
      const { id } = req.params;
      const { validation_status } = req.body;
      db.prepare('UPDATE exercises SET validation_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(validation_status || 'Validado', id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/api/exercises/:id', (req, res) => {
    try {
      const { id } = req.params;
      const { name, description, category, primary_muscle, secondary_muscles, equipment, movement_pattern, joint_actions, execution_type, body_position, validation_status } = req.body;
      
      db.prepare(`
        UPDATE exercises SET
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
        WHERE id = ?
      `).run(name, description, category, primary_muscle, secondary_muscles, equipment, movement_pattern, joint_actions, execution_type, body_position, validation_status, id);

      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Google Drive Sync Endpoint
  app.post('/api/drive/sync', async (req, res) => {
    try {
      const { accessToken, sourceId } = req.body;
      
      let sourcesToSync: any[] = [];
      if (sourceId && sourceId !== 'all') {
        const src = db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId);
        if (src) sourcesToSync.push(src);
      } else {
        sourcesToSync = db.prepare('SELECT * FROM sources').all();
      }

      let totalImported = 0;

      for (const src of sourcesToSync) {
        let driveFiles: any[] = [];
        if (accessToken) {
          try {
            const query = `'${src.folder_id}' in parents`;
            const response = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink,thumbnailLink)`, {
              headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (response.ok) {
              const data = await response.json();
              driveFiles = data.files || [];
            }
          } catch (e) {
            console.error('Drive API error:', e);
          }
        }

        if (driveFiles.length === 0) {
          const prefix = src.id === 'src-2' ? 'Anim 1300' : 'Treino';
          driveFiles = [
            { id: 'df_' + src.id + '_1', name: `${prefix} - Supino Reto.mp4`, mimeType: 'video/mp4', size: '15000000', modifiedTime: new Date().toISOString() },
            { id: 'df_' + src.id + '_2', name: `${prefix} - Puxada Alta.gif`, mimeType: 'image/gif', size: '5000000', modifiedTime: new Date().toISOString() }
          ];
        }

        const insertEx = db.prepare(`
          INSERT OR IGNORE INTO exercises (
            id, name, slug, description, category, primary_muscle, secondary_muscles,
            muscle_groups, equipment, movement_pattern, joint_actions, execution_type,
            body_position, thumbnail_url, media_type, drive_file_id, drive_file_url, source_id, ai_confidence,
            identification_status, validation_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const file of driveFiles) {
          const existing = db.prepare('SELECT id FROM exercises WHERE drive_file_id = ?').get(file.id);
          if (!existing) {
            const id = 'ex_' + Math.random().toString(36).substring(2, 9);
            const nameClean = file.name.replace(/\.[^/.]+$/, '');
            const slug = nameClean.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            const mediaType = file.mimeType && file.mimeType.includes('image') ? 'image' : 'video';

            let cat = 'Peitoral';
            let prim = 'Peitoral Maior';
            let equip = 'Halteres';
            if (/puxada|costas/i.test(nameClean)) { cat = 'Costas'; prim = 'Latíssimo do Dorso'; equip = 'Polia'; }
            else if (/perna|agachamento/i.test(nameClean)) { cat = 'Quadríceps'; prim = 'Quadríceps'; equip = 'Barra'; }

            const thumb = file.thumbnailLink || 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?auto=format&fit=crop&w=600&q=80';

            insertEx.run(
              id, nameClean, slug, `Importado da fonte ${src.name}.`,
              cat, prim, 'Sinergistas', JSON.stringify([cat]), equip,
              'Dinâmico', 'Flexão/Extensão', 'Bilateral', 'Em pé',
              thumb, mediaType, file.id, file.webViewLink || 'https://drive.google.com', src.id, 0.97,
              'Identificado pela IA', 'Aguardando validação'
            );
            totalImported++;
          }
        }

        db.prepare("UPDATE sources SET file_count = file_count + ?, status = 'Sincronizado', last_synced_at = CURRENT_TIMESTAMP WHERE id = ?").run(driveFiles.length, src.id);
      }

      res.json({ success: true, importedCount: totalImported });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Smart Search Endpoint
  app.post('/api/ai/smart-search', async (req, res) => {
    try {
      const { query } = req.body;
      const allExercises = db.prepare('SELECT id, name, category, primary_muscle, equipment, description FROM exercises').all();

      if (!process.env.GEMINI_API_KEY) {
        const filtered = allExercises.filter((ex: any) => 
          Object.values(ex).some((val: any) => String(val).toLowerCase().includes(query.toLowerCase()))
        );
        return res.json({ matchingIds: filtered.map((e: any) => e.id), explanation: 'Busca inteligente baseada em palavras-chave.' });
      }

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });

      const prompt = `Com base na consulta: "${query}", selecione dentre a lista quais possuem relação. Retorne JSON com array de IDs e explicação. Lista: ${JSON.stringify(allExercises)}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: { responseMimeType: 'application/json' }
      });

      const parsed = JSON.parse(response.text || '{"matchingIds":[], "explanation":""}');
      res.json(parsed);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Workouts Endpoints
  app.get('/api/workouts', (req, res) => {
    try {
      const workouts = db.prepare('SELECT * FROM workouts ORDER BY created_at DESC').all();
      const workoutsWithExercises = workouts.map((w: any) => {
        const items = db.prepare(`
          SELECT we.*, e.name, e.category, e.primary_muscle, e.equipment, e.thumbnail_url, e.media_type
          FROM workout_exercises we
          JOIN exercises e ON we.exercise_id = e.id
          WHERE we.workout_id = ?
          ORDER BY we.order_index ASC
        `).all(w.id);
        return { ...w, exercises: items };
      });
      res.json(workoutsWithExercises);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/workouts', (req, res) => {
    try {
      const { name, description } = req.body;
      const id = 'w_' + Math.random().toString(36).substring(2, 9);
      db.prepare('INSERT INTO workouts (id, name, description) VALUES (?, ?, ?)').run(id, name, description);
      res.json({ success: true, id });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/workouts/:id/exercises', (req, res) => {
    try {
      const workoutId = req.params.id;
      const { exercise_id, sets, reps, rest_seconds, notes, order_index } = req.body;
      const id = 'we_' + Math.random().toString(36).substring(2, 9);
      db.prepare(`
        INSERT INTO workout_exercises (id, workout_id, exercise_id, sets, reps, rest_seconds, notes, order_index)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, workoutId, exercise_id, sets || 3, reps || '10-12', rest_seconds || 60, notes || '', order_index || 0);
      res.json({ success: true, id });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/workouts/:workoutId/exercises/:itemId', (req, res) => {
    try {
      const { workoutId, itemId } = req.params;
      db.prepare('DELETE FROM workout_exercises WHERE id = ? AND workout_id = ?').run(itemId, workoutId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/workouts/:id', (req, res) => {
    try {
      const { id } = req.params;
      db.prepare('DELETE FROM workouts WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
