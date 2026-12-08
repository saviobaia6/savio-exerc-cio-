export type MediaMode = 'proxy' | 'embed' | 'auto';

export type DriveAuthMode = 'service_account' | 'api_key' | 'none';

export interface ServiceAccountInfo {
  configured: boolean;
  mode: DriveAuthMode;
  clientEmail: string | null;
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
  media_type: 'video' | 'image';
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
  ai_confidence: number;
  identification_status: string;
  validation_status: 'Validado' | 'Rejeitado' | 'Aguardando validação' | string;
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
  media_type: 'video' | 'image';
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
  name: string;
  description: string | null;
  exercises: WorkoutExercise[];
  created_at: string;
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
