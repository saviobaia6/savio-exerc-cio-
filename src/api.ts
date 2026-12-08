import { getIdToken } from './firebaseAuth';
import {
  enqueueOfflineMutation,
  flushOfflineQueue,
  getUserOfflineSnapshot,
  saveUserOfflineSnapshot,
  type FlushResult,
} from './offline/syncQueue';
import type {
  AdminUserRecord,
  DriveStatusResponse,
  Exercise,
  ExerciseFiltersData,
  ExerciseProgressPoint,
  ExercisesPage,
  HomeDashboardData,
  MediaSignature,
  ProgressSummary,
  SourcesResponse,
  Stats,
  SyncRun,
  UserPreferences,
  UserProfile,
  UserRole,
  Workout,
  WorkoutSession,
  WorkoutSessionStatus,
} from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let cachedSignature: MediaSignature | null = null;
let pendingSigPromise: Promise<MediaSignature> | null = null;

export function clearMediaSignatureCache(): void {
  cachedSignature = null;
  pendingSigPromise = null;
}

async function authFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getIdToken();
  if (!token) {
    throw new ApiError(401, 'Usuário não autenticado. Faça login para continuar.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let msg = `Erro HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      msg = data.error || data.message || msg;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export async function ensureMediaSignature(): Promise<MediaSignature> {
  const now = Date.now();
  if (cachedSignature && cachedSignature.exp - now > 5 * 60 * 1000) {
    return cachedSignature;
  }
  if (!pendingSigPromise) {
    pendingSigPromise = authFetch<MediaSignature>('/api/auth/media-signature')
      .then((sig) => {
        cachedSignature = sig;
        return sig;
      })
      .finally(() => {
        pendingSigPromise = null;
      });
  }
  return pendingSigPromise;
}

export function buildSignedUrl(base: string, sig: MediaSignature): string {
  const params = new URLSearchParams({
    uid: sig.uid,
    exp: String(sig.exp),
    sig: sig.sig,
  });
  return `${base}?${params.toString()}`;
}

export interface ExercisesQuery {
  limit?: number;
  cursor?: string | null;
  search?: string;
  category?: string;
  muscle?: string;
  equipment?: string;
  media_type?: string;
  drive_path?: string;
  availability?: string;
  validation_status?: string;
  source_id?: string;
  include_duplicates?: boolean;
  favorites_only?: boolean;
  sort?: 'recent' | 'confidence_asc';
}

export async function replayPendingMutations(uid: string): Promise<FlushResult> {
  if (!uid || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0, conflicts: 0, remaining: 0 };
  }
  const token = await getIdToken();
  if (!token) return { synced: 0, conflicts: 0, remaining: 0 };

  return flushOfflineQueue(uid, async (mutation) => {
    const res = await fetch(mutation.endpoint, {
      method: mutation.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(mutation.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: mutation.body !== undefined ? JSON.stringify(mutation.body) : undefined,
    });
    if (res.ok) return { ok: true, status: res.status };
    let msg = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      // ignore
    }
    return { ok: false, status: res.status, message: msg };
  });
}

export function queueOrRunMutation(
  uid: string | undefined,
  actionLabel: string,
  endpoint: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown
): void {
  if (!uid) return;
  enqueueOfflineMutation(uid, {
    actionLabel,
    endpoint,
    method,
    body,
  });
}

export const api = {
  getMe(): Promise<UserProfile> {
    return authFetch<UserProfile>('/api/auth/me');
  },

  getHome(): Promise<HomeDashboardData> {
    return authFetch<HomeDashboardData>('/api/home');
  },

  getDriveStatus(): Promise<DriveStatusResponse> {
    return authFetch<DriveStatusResponse>('/api/drive/status');
  },

  getSources(includeInactive = false): Promise<SourcesResponse> {
    const q = includeInactive ? '?includeInactive=true' : '';
    return authFetch<SourcesResponse>(`/api/sources${q}`);
  },

  createSource(name: string, url: string): Promise<{ id: string; folder_id: string; status: string; message: string }> {
    return authFetch('/api/sources', {
      method: 'POST',
      body: JSON.stringify({ name, url }),
    });
  },

  testSourceAccess(sourceId: string): Promise<{ status: string; name?: string; visibility?: string; message: string }> {
    return authFetch(`/api/sources/${encodeURIComponent(sourceId)}/test-access`, {
      method: 'POST',
    });
  },

  startSync(sourceId = 'all'): Promise<{ runIds: string[] }> {
    return authFetch('/api/drive/sync', {
      method: 'POST',
      body: JSON.stringify({ sourceId }),
    });
  },

  getSyncRun(runId: string): Promise<SyncRun> {
    return authFetch(`/api/drive/sync/${encodeURIComponent(runId)}`);
  },

  async getExercises(query: ExercisesQuery = {}, signal?: AbortSignal, uid?: string): Promise<ExercisesPage> {
    const params = new URLSearchParams();
    if (query.limit) params.set('limit', String(query.limit));
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.search) params.set('search', query.search);
    if (query.category && query.category !== 'Todos') params.set('category', query.category);
    if (query.muscle && query.muscle !== 'Todos') params.set('muscle', query.muscle);
    if (query.equipment && query.equipment !== 'Todos') params.set('equipment', query.equipment);
    if (query.media_type && query.media_type !== 'Todos') params.set('media_type', query.media_type);
    if (query.drive_path && query.drive_path !== 'Todos') params.set('drive_path', query.drive_path);
    if (query.availability) params.set('availability', query.availability);
    if (query.validation_status && query.validation_status !== 'Todos') {
      params.set('validation_status', query.validation_status);
    }
    if (query.source_id && query.source_id !== 'Todos') params.set('source_id', query.source_id);
    if (query.include_duplicates) params.set('include_duplicates', 'true');
    if (query.favorites_only) params.set('favorites_only', 'true');
    if (query.sort) params.set('sort', query.sort);

    try {
      const page = await authFetch<ExercisesPage>(`/api/exercises?${params.toString()}`, { signal });
      if (uid && page.items.length > 0) {
        saveUserOfflineSnapshot(uid, { exercises: page.items });
      }
      return page;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        const snap = getUserOfflineSnapshot(uid);
        const cached = snap.exercises ?? [];
        const q = (query.search ?? '').toLowerCase();
        const filtered = cached.filter((ex) => {
          if (query.category && query.category !== 'Todos' && ex.category !== query.category) return false;
          if (query.favorites_only && !ex.is_favorite) return false;
          if (q) {
            const hay = `${ex.name} ${ex.primary_muscle} ${ex.equipment} ${ex.category}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        return { items: filtered, nextCursor: null, total: filtered.length };
      }
      throw err;
    }
  },

  async getExerciseById(id: string, trackView = false, uid?: string): Promise<Exercise> {
    const q = trackView ? '?trackView=1' : '';
    try {
      const ex = await authFetch<Exercise>(`/api/exercises/${encodeURIComponent(id)}${q}`);
      if (uid) {
        saveUserOfflineSnapshot(uid, { exercises: [ex] });
      }
      return ex;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        const cached = getUserOfflineSnapshot(uid).exercises?.find((e) => e.id === id);
        if (cached) return cached;
      }
      throw err;
    }
  },

  getExerciseFilters(): Promise<ExerciseFiltersData> {
    return authFetch<ExerciseFiltersData>('/api/exercises/filters');
  },

  getStats(): Promise<Stats> {
    return authFetch<Stats>('/api/exercises/stats');
  },

  validateExercise(id: string, validation_status: 'Validado' | 'Rejeitado' | 'Aguardando validação'): Promise<{ success: boolean }> {
    return authFetch(`/api/exercises/${encodeURIComponent(id)}/validate`, {
      method: 'POST',
      body: JSON.stringify({ validation_status }),
    });
  },

  updateExercise(
    id: string,
    payload: Partial<
      Pick<
        Exercise,
        | 'name'
        | 'description'
        | 'category'
        | 'primary_muscle'
        | 'secondary_muscles'
        | 'equipment'
        | 'movement_pattern'
        | 'joint_actions'
        | 'execution_type'
        | 'body_position'
        | 'validation_status'
      >
    >
  ): Promise<{ success: boolean }> {
    return authFetch(`/api/exercises/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async setFavorite(exerciseId: string, favorite: boolean, uid?: string): Promise<{ success: boolean; is_favorite: boolean }> {
    const endpoint = `/api/favorites/${encodeURIComponent(exerciseId)}`;
    const method = favorite ? 'POST' : 'DELETE';
    try {
      return await authFetch(endpoint, { method });
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        queueOrRunMutation(uid, favorite ? 'Favoritar exercício' : 'Remover favorito', endpoint, method);
        return { success: true, is_favorite: favorite };
      }
      throw err;
    }
  },

  getPreferences(): Promise<UserPreferences> {
    return authFetch<UserPreferences>('/api/preferences');
  },

  updatePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    return authFetch<UserPreferences>('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  identifyBatch(sourceId?: string, batchSize = 10): Promise<{
    success: boolean;
    processed: number;
    identified: number;
    lowConfidence: number;
    errors: number;
    quotaExceeded?: boolean;
    message?: string;
  }> {
    return authFetch('/api/ai/identify-batch', {
      method: 'POST',
      body: JSON.stringify({ sourceId, batchSize }),
    });
  },

  smartSearch(query: string): Promise<{ matchingIds: string[]; explanation: string; quotaExceeded?: boolean }> {
    return authFetch('/api/ai/smart-search', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  async getWorkouts(uid?: string): Promise<Workout[]> {
    try {
      const list = await authFetch<Workout[]>('/api/workouts');
      if (uid) saveUserOfflineSnapshot(uid, { workouts: list });
      return list;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        return getUserOfflineSnapshot(uid).workouts ?? [];
      }
      throw err;
    }
  },

  createWorkout(name: string, description = ''): Promise<{ success: boolean; id: string }> {
    return authFetch('/api/workouts', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    });
  },

  addWorkoutExercise(
    workoutId: string,
    payload: { exercise_id: string; sets: number; reps: string; rest_seconds: number; notes?: string; order_index?: number }
  ): Promise<{ success: boolean; id: string }> {
    return authFetch(`/api/workouts/${encodeURIComponent(workoutId)}/exercises`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateWorkoutExercise(
    workoutId: string,
    itemId: string,
    payload: { sets?: number; reps?: string; rest_seconds?: number; notes?: string }
  ): Promise<{ success: boolean }> {
    return authFetch(`/api/workouts/${encodeURIComponent(workoutId)}/exercises/${encodeURIComponent(itemId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  reorderWorkout(workoutId: string, itemIds: string[]): Promise<{ success: boolean }> {
    return authFetch(`/api/workouts/${encodeURIComponent(workoutId)}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ itemIds }),
    });
  },

  removeWorkoutExercise(workoutId: string, itemId: string): Promise<{ success: boolean }> {
    return authFetch(`/api/workouts/${encodeURIComponent(workoutId)}/exercises/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
  },

  deleteWorkout(workoutId: string): Promise<{ success: boolean }> {
    return authFetch(`/api/workouts/${encodeURIComponent(workoutId)}`, {
      method: 'DELETE',
    });
  },

  // Workout Execution Sessions
  async getActiveSession(uid?: string): Promise<{ session: WorkoutSession | null }> {
    try {
      const res = await authFetch<{ session: WorkoutSession | null }>('/api/workout-sessions/active');
      if (uid) saveUserOfflineSnapshot(uid, { activeSession: res.session });
      return res;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        return { session: getUserOfflineSnapshot(uid).activeSession ?? null };
      }
      throw err;
    }
  },

  startWorkoutSession(workoutId: string, forceNew = false): Promise<{ session: WorkoutSession }> {
    return authFetch<{ session: WorkoutSession }>('/api/workout-sessions', {
      method: 'POST',
      body: JSON.stringify({ workout_id: workoutId, forceNew }),
    });
  },

  async updateWorkoutSession(
    sessionId: string,
    patch: {
      status?: WorkoutSessionStatus;
      current_exercise_index?: number;
      rest_ends_at?: number | null;
      rest_duration_seconds?: number;
      rest_paused_remaining_seconds?: number | null;
      duration_seconds?: number;
    },
    uid?: string
  ): Promise<{ session: WorkoutSession }> {
    const endpoint = `/api/workout-sessions/${encodeURIComponent(sessionId)}`;
    try {
      const res = await authFetch<{ session: WorkoutSession }>(endpoint, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (uid) {
        saveUserOfflineSnapshot(uid, {
          activeSession: res.session.status === 'active' || res.session.status === 'paused' ? res.session : null,
        });
      }
      return res;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        queueOrRunMutation(uid, 'Atualizar sessão de treino', endpoint, 'PATCH', patch);
        const snap = getUserOfflineSnapshot(uid);
        const current = snap.activeSession;
        if (current && current.id === sessionId) {
          const updated: WorkoutSession = { ...current, ...patch } as WorkoutSession;
          saveUserOfflineSnapshot(uid, {
            activeSession: updated.status === 'active' || updated.status === 'paused' ? updated : null,
          });
          return { session: updated };
        }
      }
      throw err;
    }
  },

  async saveSessionSet(
    sessionId: string,
    payload: {
      session_exercise_id: string;
      set_number: number;
      weight: number | null;
      repetitions: number | null;
      completed: boolean;
    },
    uid?: string
  ): Promise<{ session: WorkoutSession }> {
    const endpoint = `/api/workout-sessions/${encodeURIComponent(sessionId)}/sets`;
    try {
      const res = await authFetch<{ session: WorkoutSession }>(endpoint, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (uid) saveUserOfflineSnapshot(uid, { activeSession: res.session });
      return res;
    } catch (err) {
      if (uid && typeof navigator !== 'undefined' && !navigator.onLine) {
        queueOrRunMutation(uid, 'Registrar série', endpoint, 'PUT', payload);
        const snap = getUserOfflineSnapshot(uid);
        const current = snap.activeSession;
        if (current && current.id === sessionId) {
          const updated: WorkoutSession = {
            ...current,
            exercises: current.exercises.map((ex) => {
              if (ex.id !== payload.session_exercise_id) return ex;
              const exists = ex.sets.some((s) => s.set_number === payload.set_number);
              const nextSets = exists
                ? ex.sets.map((s) =>
                    s.set_number === payload.set_number
                      ? {
                          ...s,
                          weight: payload.weight,
                          repetitions: payload.repetitions,
                          completed: payload.completed,
                          completed_at: payload.completed ? new Date().toISOString() : null,
                        }
                      : s
                  )
                : [
                    ...ex.sets,
                    {
                      id: `local_${payload.set_number}`,
                      session_exercise_id: ex.id,
                      set_number: payload.set_number,
                      weight: payload.weight,
                      repetitions: payload.repetitions,
                      completed: payload.completed,
                      completed_at: payload.completed ? new Date().toISOString() : null,
                    },
                  ];
              return { ...ex, sets: nextSets };
            }),
          };
          saveUserOfflineSnapshot(uid, { activeSession: updated });
          return { session: updated };
        }
      }
      throw err;
    }
  },

  getWorkoutSessionById(sessionId: string): Promise<{ session: WorkoutSession }> {
    return authFetch<{ session: WorkoutSession }>(`/api/workout-sessions/${encodeURIComponent(sessionId)}`);
  },

  getProgressSummary(): Promise<ProgressSummary> {
    return authFetch<ProgressSummary>('/api/progress/summary');
  },

  getExerciseProgress(exerciseId: string): Promise<{ exerciseId: string; points: ExerciseProgressPoint[] }> {
    return authFetch<{ exerciseId: string; points: ExerciseProgressPoint[] }>(
      `/api/progress/exercise/${encodeURIComponent(exerciseId)}`
    );
  },

  // Admin Users
  getAdminUsers(): Promise<{ users: AdminUserRecord[] }> {
    return authFetch<{ users: AdminUserRecord[] }>('/api/admin/users');
  },

  updateUserRole(uid: string, role: UserRole): Promise<{ success: boolean; uid: string; role: UserRole }> {
    return authFetch(`/api/admin/users/${encodeURIComponent(uid)}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  },

  exportBackup(): Promise<unknown> {
    return authFetch<unknown>('/api/backup/export');
  },

  importBackup(payload: unknown): Promise<{
    success: boolean;
    sourcesRestored: number;
    exercisesUpdated: number;
    workoutsRestored: number;
    workoutItemsRestored: number;
  }> {
    return authFetch('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
