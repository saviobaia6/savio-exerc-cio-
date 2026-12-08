import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Clock,
  Dumbbell,
  Flame,
  Heart,
  Library,
  Play,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../api';
import type {
  AppTab,
  DriveAuthMode,
  Exercise,
  HomeDashboardData,
  MediaMode,
  UserProfile,
} from '../types';
import { ExerciseMedia } from './ExerciseMedia';
import { useOnlineStatus } from './PWAControls';

interface HomeTabProps {
  profile: UserProfile;
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  refreshTick: number;
  onNavigate: (tab: AppTab) => void;
  onSelectExercise: (exercise: Exercise) => void;
  onStartWorkout: (workoutId: string) => void;
  onResumeActiveSession: () => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function formatDurationMinutes(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 min';
  const min = Math.max(1, Math.round(seconds / 60));
  return `${min} min`;
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return iso;
  }
}

function sessionStatusLabel(status: string): string {
  if (status === 'completed') return 'Concluído';
  if (status === 'paused') return 'Pausado';
  if (status === 'active') return 'Em andamento';
  return 'Interrompido';
}

export function HomeTab({
  profile,
  mediaMode,
  driveMode,
  refreshTick,
  onNavigate,
  onSelectExercise,
  onStartWorkout,
  onResumeActiveSession,
}: HomeTabProps) {
  const isOnline = useOnlineStatus();
  const [data, setData] = useState<HomeDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHome = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getHome();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar seu painel.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHome();
  }, [loadHome, refreshTick]);

  const firstName = (profile.displayName || profile.email || 'Atleta').split(' ')[0];

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
        <div className="h-36 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
        <p className="text-sm text-rose-300">{error}</p>
        <button
          type="button"
          onClick={loadHome}
          className="min-h-11 px-4 rounded-xl bg-cyan-600 text-sm font-semibold text-white inline-flex items-center gap-2"
        >
          <RefreshCw className="w-4 h-4" />
          Tentar novamente
        </button>
      </div>
    );
  }

  const activeSession = data?.activeSession ?? null;
  const lastWorkout = data?.lastWorkout ?? null;
  const stats = data?.stats ?? {
    totalExercises: 0,
    favoritesCount: 0,
    workoutsCount: 0,
    completedSessionsCount: 0,
    hasActiveSession: false,
  };

  return (
    <div className="space-y-6">
      {/* Greeting & Connection State */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium text-cyan-400">
            {getGreeting()}, {firstName}
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Painel de Treinos
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              {isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              )}
              {isOnline ? 'Conectado' : 'Modo offline'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {data?.sync.connected
                ? `Catálogo sincronizado${data.sync.lastSyncedAt ? ` (${formatShortDate(data.sync.lastSyncedAt)})` : ''}`
                : 'Catálogo local disponível'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="min-h-11 px-4 rounded-xl bg-slate-900 border border-slate-800 active:bg-slate-800 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Library className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            Explorar biblioteca
          </button>
        </div>
      </section>

      {/* Primary Action Card: Active Session OR Continue Last Workout */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6">
        {activeSession ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-amber-300">
                Treino {activeSession.status === 'paused' ? 'pausado' : 'em andamento'}
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-white">{activeSession.workout_name}</h3>
              <p className="text-xs text-slate-300 tabular-nums">
                Exercício {Math.min(activeSession.current_exercise_index + 1, activeSession.exercises.length)} de{' '}
                {activeSession.exercises.length}
                <span aria-hidden="true"> · </span>
                {activeSession.exercises.reduce(
                  (acc, ex) => acc + ex.sets.filter((s) => s.completed).length,
                  0
                )}{' '}
                séries concluídas
              </p>
            </div>

            <button
              type="button"
              onClick={onResumeActiveSession}
              className="min-h-12 px-5 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              Continuar treino
            </button>
          </div>
        ) : lastWorkout ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-cyan-400">Pronto para treinar</div>
              <h3 className="text-lg sm:text-xl font-bold text-white">{lastWorkout.name}</h3>
              <p className="text-xs text-slate-300 tabular-nums">
                {lastWorkout.exercise_count} exercício{lastWorkout.exercise_count === 1 ? '' : 's'}
                {lastWorkout.description ? ` · ${lastWorkout.description}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {lastWorkout.exercise_count > 0 && (
                <button
                  type="button"
                  onClick={() => onStartWorkout(lastWorkout.id)}
                  className="min-h-12 px-5 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  Iniciar treino
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('workouts')}
                className="min-h-12 px-4 rounded-xl bg-slate-800 active:bg-slate-700 text-sm font-semibold text-slate-100 whitespace-nowrap shrink-0"
              >
                Ver fichas
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-cyan-400">Comece agora</div>
              <h3 className="text-lg font-bold text-white">Monte sua primeira ficha de treino</h3>
              <p className="text-xs text-slate-300">
                Selecione exercícios da biblioteca, defina séries e acompanhe seu descanso durante a execução.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workouts')}
              className="min-h-12 px-5 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <Dumbbell className="w-4 h-4" aria-hidden="true" />
              Criar ficha
            </button>
          </div>
        )}
      </section>

      {/* Compact Real Stats Grid */}
      <section aria-label="Resumo da conta" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 rounded-2xl p-4 transition-colors"
        >
          <div className="text-xs text-slate-300">Exercícios</div>
          <div className="text-2xl font-bold text-white mt-1 tabular-nums">{stats.totalExercises}</div>
          <div className="text-xs text-slate-400 mt-1">No catálogo ativo</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 rounded-2xl p-4 transition-colors"
        >
          <div className="text-xs text-slate-300">Favoritos</div>
          <div className="text-2xl font-bold text-rose-400 mt-1 tabular-nums">{stats.favoritesCount}</div>
          <div className="text-xs text-slate-400 mt-1">Salvos por você</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('workouts')}
          className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 rounded-2xl p-4 transition-colors"
        >
          <div className="text-xs text-slate-300">Fichas</div>
          <div className="text-2xl font-bold text-cyan-400 mt-1 tabular-nums">{stats.workoutsCount}</div>
          <div className="text-xs text-slate-400 mt-1">Treinos montados</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('progress')}
          className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 rounded-2xl p-4 transition-colors"
        >
          <div className="text-xs text-slate-300">Sessões</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
            {stats.completedSessionsCount}
          </div>
          <div className="text-xs text-slate-400 mt-1">Treinos concluídos</div>
        </button>
      </section>

      {/* Favorites & Recently Viewed Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Favorites */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400" aria-hidden="true" />
              Exercícios favoritos
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="min-h-11 px-2 text-xs font-semibold text-cyan-400 inline-flex items-center gap-1"
            >
              Ver todos <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {!data || data.favorites.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-sm text-slate-300">
              Você ainda não favoritou exercícios. Toque no coração dentro da biblioteca ou nos detalhes de um movimento.
            </div>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl divide-y divide-slate-800/80 overflow-hidden">
              {data.favorites.slice(0, 5).map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => onSelectExercise(ex)}
                  className="w-full min-h-16 px-3.5 py-2.5 flex items-center gap-3 text-left active:bg-slate-800/70 transition-colors"
                >
                  <div className="w-16 aspect-video rounded-lg overflow-hidden bg-slate-950 shrink-0">
                    <ExerciseMedia
                      fileId={ex.drive_file_id}
                      mediaType={ex.media_type}
                      alt={ex.name}
                      mode="thumb"
                      availability={ex.availability}
                      mediaMode={mediaMode}
                      driveMode={driveMode}
                      publicLink={ex.public_link}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white truncate">{ex.name}</div>
                    <div className="text-xs text-slate-300 truncate">
                      {ex.category} · {ex.primary_muscle}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Recently Viewed */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              Últimos consultados
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="min-h-11 px-2 text-xs font-semibold text-cyan-400 inline-flex items-center gap-1"
            >
              Biblioteca <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {!data || data.recentExercises.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-sm text-slate-300">
              Os vídeos e movimentos que você consultar aparecerão aqui para acesso rápido.
            </div>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl divide-y divide-slate-800/80 overflow-hidden">
              {data.recentExercises.slice(0, 5).map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => onSelectExercise(ex)}
                  className="w-full min-h-16 px-3.5 py-2.5 flex items-center gap-3 text-left active:bg-slate-800/70 transition-colors"
                >
                  <div className="w-16 aspect-video rounded-lg overflow-hidden bg-slate-950 shrink-0">
                    <ExerciseMedia
                      fileId={ex.drive_file_id}
                      mediaType={ex.media_type}
                      alt={ex.name}
                      mode="thumb"
                      availability={ex.availability}
                      mediaMode={mediaMode}
                      driveMode={driveMode}
                      publicLink={ex.public_link}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white truncate">{ex.name}</div>
                    <div className="text-xs text-slate-300 truncate">
                      {ex.primary_muscle} · {ex.equipment}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent Workouts History */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            Treinos recentes
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('progress')}
            className="min-h-11 px-2 text-xs font-semibold text-cyan-400 inline-flex items-center gap-1"
          >
            Meu progresso <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {!data || data.recentSessions.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-sm text-slate-300 flex items-center gap-3">
            <Flame className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
            <span>Nenhum treino registrado ainda. Inicie uma ficha na aba Treinos para acompanhar sua evolução.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.recentSessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onNavigate(s.status === 'active' || s.status === 'paused' ? 'workouts' : 'progress')}
                className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 rounded-2xl p-4 space-y-1.5 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                  <span
                    className={
                      s.status === 'completed'
                        ? 'text-emerald-400 font-semibold'
                        : s.status === 'abandoned'
                        ? 'text-slate-400 font-medium'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {sessionStatusLabel(s.status)}
                  </span>
                  <span className="tabular-nums">{formatShortDate(s.started_at)}</span>
                </div>
                <div className="text-sm font-bold text-white truncate">{s.workout_name}</div>
                <div className="text-xs text-slate-300 tabular-nums">
                  {s.sets_completed} séries · {formatDurationMinutes(s.duration_seconds)}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
