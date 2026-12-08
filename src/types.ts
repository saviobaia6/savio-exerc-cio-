export type MediaMode = 'proxy' | 'embed' | 'auto';

export type DriveAuthMode = 'service_account' | 'api_key' | 'none';

export type UserRole = 'admin' | 'student';

export type AppTab = 'home' | 'library' | 'workouts' | 'progress' | 'admin';

export interface UserPreferences {
  library_view_mode: 'grid' | 'list';
  search_history: string[];
  default_rest_seconds: number;
  vibration_enabled: boolean;
}

export interface UserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
  role: UserRole;
  isAdmin: boolean;
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  preferences: UserPreferences;
}

export interface ServiceAccountInfo {
  configured: boolean;
  mode: DriveAuthMode;
  clientEmail: string | null;
}

export interface DriveStatusResponse {
  authenticated: boolean;
  method: 'service_account' | 'api_key' | 'unconfigured';
  clientEmail: string | null;
  message: string;
}

export interface LimitsInfo {
  driveQuotaError: { value: string; updated_at: string } | null;
  geminiQuotaError: { value: string; updated_at: string } | null;
  pendingGeminiQuota: number;
  lastBackupAt: string | null;
}

export interface Source {
  id: string;
  name: string;
  folder_id: string;
  url: string;
  status: string;
  active: number;
  last_error?: string | null;
  last_run_id?: string | null;
  visibility?: string;
  file_count: number;
  last_synced_at: string | null;
  created_at?: string;
}

export interface SourcesResponse {
  sources: Source[];
  serviceAccount: ServiceAccountInfo;
  mediaMode: MediaMode;
  limits: LimitsInfo;
}

export interface SyncRun {
  id: string;
  source_id: string;
  status: 'executando' | 'concluido' | 'erro';
  total: number;
  folders_read?: number;
  novos: number;
  alterados: number;
  removidos: number;
  error?: string | null;
  started_at: string;
  finished_at?: string | null;
}

export interface Exercise {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  category: string;
  primary_muscle: string;
  secondary_muscles: string | null;
  muscle_groups: string[];
  equipment: string;
  movement_pattern: string | null;
  joint_actions: string | null;
  execution_type: string | null;
  body_position: string | null;
  thumbnail_url: string | null;
  media_type: 'video' | 'image' | 'pdf';
  drive_file_id: string;
  drive_file_url: string | null;
  source_id: string | null;
  source_name?: string | null;
  drive_md5?: string | null;
  drive_size?: number | null;
  drive_modified_time?: string | null;
  drive_mime_type?: string | null;
  drive_path?: string | null;
  duration_ms?: number | null;
  width?: number | null;
  height?: number | null;
  public_link?: number | null;
  availability: 'disponivel' | 'alterado' | 'removido' | string;
  last_seen_run?: string | null;
  original_filename?: string | null;
  duplicate_of?: string | null;
  ai_confidence: number;
  identification_status: string;
  validation_status: 'Validado' | 'Rejeitado' | 'Aguardando validação' | string;
  is_favorite?: boolean;
  viewed_at?: string;
  created_at: string;
  updated_at?: string;
}

export interface ExercisesPage {
  items: Exercise[];
  nextCursor: string | null;
  total: number;
}

export interface ExerciseFiltersData {
  paths: string[];
  equipments: string[];
  muscles: string[];
}

export interface Stats {
  totalExercises: number;
  videoCount: number;
  imageCount: number;
  pdfCount?: number;
  pendingIdentification: number;
  lowConfidenceCount: number;
  pendingValidation: number;
  validatedCount: number;
  connectedSources: number;
  sourceCount: number;
}

export interface WorkoutExercise {
  id: string;
  workout_id: string;
  exercise_id: string;
  name: string;
  category: string;
  primary_muscle: string;
  equipment: string;
  media_type: 'video' | 'image' | 'pdf';
  drive_file_id: string;
  public_link?: number | null;
  availability?: string;
  sets: number;
  reps: string;
  rest_seconds: number;
  notes: string | null;
  order_index: number;
}

export interface Workout {
  id: string;
  user_id?: string | null;
  name: string;
  description: string | null;
  exercises: WorkoutExercise[];
  created_at: string;
}

export interface WorkoutSessionSet {
  id: string;
  session_exercise_id: string;
  set_number: number;
  weight: number | null;
  repetitions: number | null;
  completed: boolean;
  completed_at: string | null;
}

export interface WorkoutSessionExercise {
  id: string;
  session_id: string;
  workout_exercise_id: string | null;
  exercise_id: string;
  exercise_name: string;
  primary_muscle: string | null;
  category: string | null;
  equipment: string | null;
  media_type: 'video' | 'image' | 'pdf';
  drive_file_id: string;
  public_link?: number | null;
  target_sets: number;
  target_reps: string;
  rest_seconds: number;
  exercise_order: number;
  sets: WorkoutSessionSet[];
}

export type WorkoutSessionStatus = 'active' | 'paused' | 'completed' | 'abandoned';

export interface WorkoutSession {
  id: string;
  user_id: string;
  workout_id: string | null;
  workout_name: string;
  started_at: string;
  finished_at: string | null;
  paused_at: string | null;
  status: WorkoutSessionStatus;
  current_exercise_index: number;
  rest_ends_at: number | null;
  rest_duration_seconds: number;
  rest_paused_remaining_seconds: number | null;
  duration_seconds: number;
  updated_at: string;
  exercises: WorkoutSessionExercise[];
}

export interface WorkoutSessionSummaryRow {
  id: string;
  workout_id: string | null;
  workout_name: string;
  started_at: string;
  finished_at: string | null;
  status: WorkoutSessionStatus;
  duration_seconds: number;
  exercises_count: number;
  sets_completed: number;
  volume_kg?: number;
}

export interface HomeDashboardData {
  stats: {
    totalExercises: number;
    favoritesCount: number;
    workoutsCount: number;
    completedSessionsCount: number;
    hasActiveSession: boolean;
  };
  activeSession: WorkoutSession | null;
  lastWorkout: {
    id: string;
    name: string;
    description: string | null;
    created_at: string;
    exercise_count: number;
  } | null;
  favorites: Exercise[];
  recentExercises: Exercise[];
  recentSessions: WorkoutSessionSummaryRow[];
  sync: {
    connected: boolean;
    lastSyncedAt: string | null;
  };
}

export interface ProgressSummary {
  totals: {
    completedSessions: number;
    interruptedSessions: number;
    totalDurationSeconds: number;
    totalSetsCompleted: number;
    totalVolumeKg: number;
    totalReps: number;
  };
  weeklyFrequency: Array<{
    week_key: string;
    week_start: string;
    sessions: number;
    volume_kg: number;
    sets_completed: number;
  }>;
  monthlyFrequency: Array<{
    month_key: string;
    sessions: number;
    volume_kg: number;
  }>;
  exercisesWithLogs: Array<{
    exercise_id: string;
    exercise_name: string;
    primary_muscle: string | null;
    sessions_count: number;
    max_weight: number;
    sets_completed: number;
  }>;
  sessions: WorkoutSessionSummaryRow[];
}

export interface ExerciseProgressPoint {
  session_id: string;
  workout_name: string;
  session_date: string;
  started_at: string;
  max_weight: number;
  volume_kg: number;
  sets_completed: number;
  total_reps: number;
}

export interface AdminUserRecord {
  uid: string;
  email: string | null;
  display_name: string | null;
  photo_url: string | null;
  role: UserRole;
  created_at: string;
  last_seen_at: string;
  workouts_count: number;
  sessions_count: number;
}

export interface OfflineMutation {
  id: string;
  createdAt: string;
  userId: string;
  actionLabel: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  status: 'pending' | 'syncing' | 'conflict' | 'failed';
  attempts: number;
  lastError?: string;
}

export interface MediaSignature {
  uid: string;
  exp: number;
  sig: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}
