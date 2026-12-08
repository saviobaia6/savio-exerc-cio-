import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrations';

export function resolveDataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  if (configured) {
    try {
      fs.mkdirSync(configured, { recursive: true });
      fs.accessSync(configured, fs.constants.W_OK);
      return configured;
    } catch {
      // Fall back to workspace ./data if /data is not writable in local container
    }
  }
  const fallback = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

export const DATA_DIR = resolveDataDir();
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
