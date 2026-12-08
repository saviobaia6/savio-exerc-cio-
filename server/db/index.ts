import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config.ts';
import { runMigrations } from './migrations.ts';

export const DATA_DIR = config.dataDir;
export const THUMB_CACHE_DIR = path.join(DATA_DIR, 'cache', 'thumbs');
export const MEDIA_CACHE_DIR = path.join(DATA_DIR, 'cache', 'media');
fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });
fs.mkdirSync(MEDIA_CACHE_DIR, { recursive: true });

const dbPath = path.join(DATA_DIR, 'exercises.db');
const legacyDbPath = path.resolve(process.cwd(), 'exercises.db');

// Preserve existing database file if moving to DATA_DIR for the first time
if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
  try {
    fs.copyFileSync(legacyDbPath, dbPath);
  } catch {
    // Ignore copy error; a fresh DB will be initialized
  }
}

export const db = new Database(dbPath);
runMigrations(db);
