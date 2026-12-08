import { getIdToken } from './firebaseAuth';
import type {
  Exercise,
  ExerciseFiltersData,
  ExercisesPage,
  MediaSignature,
  SourcesResponse,
  Stats,
  SyncRun,
  Workout,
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
  // Refresh if missing or expiring within 5 minutes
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
  sort?: 'recent' | 'confidence_asc';
}

export const api = {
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

  getExercises(query: ExercisesQuery = {}): Promise<ExercisesPage> {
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
    if (query.sort) params.set('sort', query.sort);

    return authFetch<ExercisesPage>(`/api/exercises?${params.toString()}`);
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

  getWorkouts(): Promise<Workout[]> {
    return authFetch<Workout[]>('/api/workouts');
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
