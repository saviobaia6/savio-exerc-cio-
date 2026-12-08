import type { Exercise, OfflineMutation, Workout, WorkoutSession } from '../types';

const QUEUE_PREFIX = 'exercicios_v2_queue:';
const CACHE_PREFIX = 'exercicios_v2_cache:';
const MAX_CACHED_EXERCISES = 150;
const MAX_RETRY_ATTEMPTS = 4;

export interface UserOfflineSnapshot {
  workouts?: Workout[];
  exercises?: Exercise[];
  favorites?: Exercise[];
  activeSession?: WorkoutSession | null;
  updatedAt?: string;
}

function getStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function getUserOfflineSnapshot(uid: string, storage?: Storage): UserOfflineSnapshot {
  const store = getStorage(storage);
  if (!store || !uid) return {};
  try {
    const raw = store.getItem(`${CACHE_PREFIX}${uid}`);
    if (!raw) return {};
    return JSON.parse(raw) as UserOfflineSnapshot;
  } catch {
    return {};
  }
}

export function saveUserOfflineSnapshot(
  uid: string,
  patch: Partial<UserOfflineSnapshot>,
  storage?: Storage
): void {
  const store = getStorage(storage);
  if (!store || !uid) return;
  try {
    const current = getUserOfflineSnapshot(uid, store);
    const mergedExercises = patch.exercises
      ? mergeExercisesCache(current.exercises ?? [], patch.exercises)
      : current.exercises;

    const next: UserOfflineSnapshot = {
      ...current,
      ...patch,
      exercises: mergedExercises,
      updatedAt: new Date().toISOString(),
    };
    store.setItem(`${CACHE_PREFIX}${uid}`, JSON.stringify(next));
  } catch {
    // Ignore quota exceeded on browser storage without breaking runtime
  }
}

function mergeExercisesCache(existing: Exercise[], incoming: Exercise[]): Exercise[] {
  const map = new Map<string, Exercise>();
  for (const ex of incoming) map.set(ex.id, ex);
  for (const ex of existing) {
    if (!map.has(ex.id)) map.set(ex.id, ex);
  }
  return Array.from(map.values()).slice(0, MAX_CACHED_EXERCISES);
}

export function clearUserOfflineData(uid: string, storage?: Storage): void {
  const store = getStorage(storage);
  if (!store || !uid) return;
  store.removeItem(`${CACHE_PREFIX}${uid}`);
  store.removeItem(`${QUEUE_PREFIX}${uid}`);
}

export function getOfflineQueue(uid: string, storage?: Storage): OfflineMutation[] {
  const store = getStorage(storage);
  if (!store || !uid) return [];
  try {
    const raw = store.getItem(`${QUEUE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as OfflineMutation[]).filter((m) => m.userId === uid);
  } catch {
    return [];
  }
}

function writeOfflineQueue(uid: string, queue: OfflineMutation[], storage?: Storage): void {
  const store = getStorage(storage);
  if (!store || !uid) return;
  try {
    store.setItem(`${QUEUE_PREFIX}${uid}`, JSON.stringify(queue));
  } catch {
    // Ignore storage error
  }
}

export function enqueueOfflineMutation(
  uid: string,
  mutation: Omit<OfflineMutation, 'id' | 'createdAt' | 'userId' | 'status' | 'attempts'>,
  storage?: Storage
): OfflineMutation {
  const item: OfflineMutation = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `mut_${Date.now()}_${Math.random()}`,
    createdAt: new Date().toISOString(),
    userId: uid,
    status: 'pending',
    attempts: 0,
    ...mutation,
  };
  const current = getOfflineQueue(uid, storage);
  writeOfflineQueue(uid, [...current, item], storage);
  return item;
}

export interface FlushResult {
  synced: number;
  conflicts: number;
  remaining: number;
}

export async function flushOfflineQueue(
  uid: string,
  executor: (mutation: OfflineMutation) => Promise<{ ok: boolean; status: number; message?: string }>,
  storage?: Storage
): Promise<FlushResult> {
  const queue = getOfflineQueue(uid, storage);
  if (queue.length === 0) {
    return { synced: 0, conflicts: 0, remaining: 0 };
  }

  let synced = 0;
  let conflicts = 0;
  const remaining: OfflineMutation[] = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.userId !== uid) continue;
    if (item.status === 'conflict') {
      continue;
    }

    try {
      const res = await executor({ ...item, status: 'syncing' });
      if (res.ok) {
        synced += 1;
        continue;
      }

      // Conflict / removed resource on server -> drop safely rather than blocking queue forever
      if (res.status === 404 || res.status === 409 || res.status === 400) {
        conflicts += 1;
        continue;
      }

      const attempts = item.attempts + 1;
      if (attempts < MAX_RETRY_ATTEMPTS) {
        remaining.push({
          ...item,
          status: 'failed',
          attempts,
          lastError: res.message || `HTTP ${res.status}`,
        });
      } else {
        conflicts += 1;
      }
    } catch (err) {
      const attempts = item.attempts + 1;
      remaining.push({
        ...item,
        status: 'pending',
        attempts,
        lastError: err instanceof Error ? err.message : 'Sem conexão',
      });
      // Stop on network failure and preserve remaining order
      remaining.push(...queue.slice(i + 1));
      break;
    }
  }

  writeOfflineQueue(uid, remaining, storage);
  return { synced, conflicts, remaining: remaining.length };
}
