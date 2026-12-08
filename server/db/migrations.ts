import type Database from 'better-sqlite3';

function getColumns(db: Database.Database, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function addColumnIfMissing(db: Database.Database, table: string, column: string, definition: string) {
  const cols = getColumns(db, table);
  if (!cols.has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function runMigrations(db: Database.Database) {
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');

  // Ensure base tables exist for fresh databases
  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      folder_id TEXT UNIQUE NOT NULL,
      url TEXT NOT NULL,
      status TEXT DEFAULT 'Aguardando autorização',
      active INTEGER DEFAULT 1,
      last_error TEXT,
      last_run_id TEXT,
      visibility TEXT DEFAULT 'Desconhecida',
      file_count INTEGER DEFAULT 0,
      last_synced_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT,
      category TEXT NOT NULL DEFAULT 'Não classificado',
      primary_muscle TEXT NOT NULL DEFAULT 'Não identificado',
      secondary_muscles TEXT,
      muscle_groups TEXT,
      equipment TEXT NOT NULL DEFAULT 'Não identificado',
      movement_pattern TEXT,
      joint_actions TEXT,
      execution_type TEXT,
      body_position TEXT,
      thumbnail_url TEXT,
      media_type TEXT DEFAULT 'video',
      drive_file_id TEXT UNIQUE,
      drive_file_url TEXT,
      source_id TEXT,
      drive_md5 TEXT,
      drive_size INTEGER,
      drive_modified_time TEXT,
      drive_mime_type TEXT,
      drive_path TEXT,
      duration_ms INTEGER,
      width INTEGER,
      height INTEGER,
      availability TEXT DEFAULT 'disponivel',
      last_seen_run TEXT,
      ai_confidence REAL DEFAULT 0.0,
      identification_status TEXT DEFAULT 'Aguardando identificação',
      validation_status TEXT DEFAULT 'Aguardando validação',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE SET NULL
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

  const currentVersion = Number(db.pragma('user_version', { simple: true }) ?? 0);

  if (currentVersion < 1) {
    // Additive columns for existing databases
    addColumnIfMissing(db, 'sources', 'active', 'INTEGER DEFAULT 1');
    addColumnIfMissing(db, 'sources', 'last_error', 'TEXT');
    addColumnIfMissing(db, 'sources', 'last_run_id', 'TEXT');
    addColumnIfMissing(db, 'sources', 'visibility', "TEXT DEFAULT 'Desconhecida'");

    addColumnIfMissing(db, 'exercises', 'source_id', 'TEXT');
    addColumnIfMissing(db, 'exercises', 'media_type', "TEXT DEFAULT 'video'");
    addColumnIfMissing(db, 'exercises', 'drive_md5', 'TEXT');
    addColumnIfMissing(db, 'exercises', 'drive_size', 'INTEGER');
    addColumnIfMissing(db, 'exercises', 'drive_modified_time', 'TEXT');
    addColumnIfMissing(db, 'exercises', 'drive_mime_type', 'TEXT');
    addColumnIfMissing(db, 'exercises', 'drive_path', 'TEXT');
    addColumnIfMissing(db, 'exercises', 'duration_ms', 'INTEGER');
    addColumnIfMissing(db, 'exercises', 'width', 'INTEGER');
    addColumnIfMissing(db, 'exercises', 'height', 'INTEGER');
    addColumnIfMissing(db, 'exercises', 'availability', "TEXT DEFAULT 'disponivel'");
    addColumnIfMissing(db, 'exercises', 'last_seen_run', 'TEXT');

    const hasSourceFiles = db
      .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'source_files'`)
      .get();
    if (hasSourceFiles) {
      db.exec(`
        UPDATE exercises SET
          source_id = COALESCE(source_id, (SELECT sf.source_id FROM source_files sf WHERE sf.exercise_id = exercises.id LIMIT 1)),
          media_type = COALESCE(media_type, (SELECT CASE WHEN sf.media_type = 'image' THEN 'image' ELSE 'video' END FROM source_files sf WHERE sf.exercise_id = exercises.id LIMIT 1), 'video');
      `);
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_runs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        status TEXT NOT NULL,
        total INTEGER DEFAULT 0,
        novos INTEGER DEFAULT 0,
        alterados INTEGER DEFAULT 0,
        removidos INTEGER DEFAULT 0,
        error TEXT,
        started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        finished_at DATETIME
      );

      CREATE TABLE IF NOT EXISTS exercise_analysis (
        id TEXT PRIMARY KEY,
        exercise_id TEXT NOT NULL,
        model TEXT,
        identified_name TEXT,
        confidence REAL DEFAULT 0.0,
        analysis_result TEXT,
        reviewed_by TEXT,
        reviewed_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_ex_source ON exercises(source_id);
      CREATE INDEX IF NOT EXISTS idx_ex_avail ON exercises(availability);
      CREATE INDEX IF NOT EXISTS idx_ex_cat ON exercises(category);
      CREATE INDEX IF NOT EXISTS idx_ex_ident ON exercises(identification_status);
      CREATE INDEX IF NOT EXISTS idx_sync_source ON sync_runs(source_id);
    `);

    // Remove legacy fake/simulated seed entries without deleting real user data
    db.exec(`
      DELETE FROM exercises WHERE drive_file_id LIKE 'drive_vid_%' OR drive_file_id LIKE 'df_%';
    `);

    // Mark legacy folders inactive (without deleting) and register the default folder from env
    const defaultFolderId = (process.env.DRIVE_DEFAULT_FOLDER_ID || '1oYVSWQj4HO8hWCvMhZdMO-A2szQykQIX').trim();
    db.prepare(`UPDATE sources SET active = 0 WHERE folder_id != ?`).run(defaultFolderId);

    db.prepare(`
      INSERT INTO sources (id, name, folder_id, url, status, active, file_count)
      VALUES (?, ?, ?, ?, 'Aguardando autorização', 1, 0)
      ON CONFLICT(folder_id) DO UPDATE SET
        active = 1
    `).run(
      'src-default',
      'Biblioteca de Exercícios (Google Drive)',
      defaultFolderId,
      `https://drive.google.com/drive/folders/${defaultFolderId}?usp=sharing`
    );

    // Recalculate real file_count on all sources
    db.exec(`
      UPDATE sources SET file_count = (
        SELECT COUNT(*) FROM exercises WHERE exercises.source_id = sources.id AND exercises.availability != 'removido'
      );
    `);

    db.pragma('user_version = 1');
  }

  if (currentVersion < 2) {
    addColumnIfMissing(db, 'exercises', 'public_link', 'INTEGER DEFAULT 0');
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    db.pragma('user_version = 2');
  }
}
