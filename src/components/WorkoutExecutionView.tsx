import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  Eye,
  EyeOff,
  Flag,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DriveAuthMode,
  MediaMode,
  WorkoutSession,
  WorkoutSessionExercise,
  WorkoutSessionSet,
} from '../types';
import { ExerciseMedia } from './ExerciseMedia';

const REST_BACKUP_PREFIX = 'exercicios_v2_rest_backup:';

export function computeRemainingRestSeconds(restEndsAtMs: number | null, nowMs = Date.now()): number {
  if (!restEndsAtMs || !Number.isFinite(restEndsAtMs)) return 0;
  return Math.max(0, Math.ceil((restEndsAtMs - nowMs) / 1000));
}

export function formatClockSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface WorkoutExecutionViewProps {
  session: WorkoutSession;
  uid: string;
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  vibrationEnabled: boolean;
  onSessionChange: (session: WorkoutSession | null) => void;
  onCloseToWorkouts: () => void;
  onFinishSuccess: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function WorkoutExecutionView({
  session,
  uid,
  mediaMode,
  driveMode,
  vibrationEnabled,
  onSessionChange,
  onCloseToWorkouts,
  onFinishSuccess,
  onNotify,
}: WorkoutExecutionViewProps) {
  const [localSession, setLocalSession] = useState<WorkoutSession>(session);
  const [showMedia, setShowMedia] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() => session.duration_seconds || 0);
  const [remainingRest, setRemainingRest] = useState<number>(() => {
    if (session.rest_paused_remaining_seconds !== null && session.rest_paused_remaining_seconds !== undefined) {
      return session.rest_paused_remaining_seconds;
    }
    return computeRemainingRestSeconds(session.rest_ends_at);
  });
  const [restAlertDone, setRestAlertDone] = useState(false);
  const [savingSetKey, setSavingSetKey] = useState<string | null>(null);
  const [confirmAbandonOpen, setConfirmAbandonOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [completedSummary, setCompletedSummary] = useState<WorkoutSession | null>(null);

  // Local draft inputs so typing weight/reps is instant and glitch-free
  const [draftInputs, setDraftInputs] = useState<Record<string, { weight: string; reps: string }>>({});

  const restFinishedNotifiedRef = useRef<number | null>(null);

  // Sync incoming session prop updates
  useEffect(() => {
    setLocalSession(session);
  }, [session]);

  // Restore any localStorage rest timer timestamp backup if newer
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`${REST_BACKUP_PREFIX}${localSession.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { rest_ends_at?: number | null };
        if (parsed.rest_ends_at && parsed.rest_ends_at > Date.now() && !localSession.rest_ends_at) {
          setLocalSession((prev) => ({ ...prev, rest_ends_at: parsed.rest_ends_at ?? null }));
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [localSession.id, localSession.rest_ends_at]);

  // Keep rest backup synchronized in localStorage
  useEffect(() => {
    try {
      if (localSession.rest_ends_at) {
        window.localStorage.setItem(
          `${REST_BACKUP_PREFIX}${localSession.id}`,
          JSON.stringify({ rest_ends_at: localSession.rest_ends_at })
        );
      } else {
        window.localStorage.removeItem(`${REST_BACKUP_PREFIX}${localSession.id}`);
      }
    } catch {
      // ignore
    }
  }, [localSession.id, localSession.rest_ends_at]);

  // Elapsed workout timer (active only, paused stops ticking)
  useEffect(() => {
    if (localSession.status !== 'active' || completedSummary) return undefined;
    const startedMs = Date.now() - elapsedSeconds * 1000;
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedMs) / 1000)));
    };
    const interval = setInterval(tick, 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localSession.status, localSession.id, completedSummary]);

  // Timestamp-based Rest Timer (Date.now + visibilitychange resilient)
  const syncRestClock = useCallback(() => {
    if (
      localSession.rest_paused_remaining_seconds !== null &&
      localSession.rest_paused_remaining_seconds !== undefined
    ) {
      setRemainingRest(localSession.rest_paused_remaining_seconds);
      return;
    }
    const rem = computeRemainingRestSeconds(localSession.rest_ends_at, Date.now());
    setRemainingRest(rem);
    if (
      localSession.rest_ends_at &&
      rem === 0 &&
      restFinishedNotifiedRef.current !== localSession.rest_ends_at
    ) {
      restFinishedNotifiedRef.current = localSession.rest_ends_at;
      setRestAlertDone(true);
      onNotify('info', 'Descanso concluído! Hora da próxima série.');
      if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([200, 100, 200]);
        } catch {
          // ignore vibrate unsupported
        }
      }
    }
  }, [
    localSession.rest_ends_at,
    localSession.rest_paused_remaining_seconds,
    onNotify,
    vibrationEnabled,
  ]);

  useEffect(() => {
    syncRestClock();
    if (!localSession.rest_ends_at || localSession.rest_paused_remaining_seconds !== null) {
      return undefined;
    }
    const timer = setInterval(syncRestClock, 250);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncRestClock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [localSession.rest_ends_at, localSession.rest_paused_remaining_seconds, syncRestClock]);

  const exercises = localSession.exercises;
  const currentIdx = Math.min(Math.max(0, localSession.current_exercise_index), Math.max(0, exercises.length - 1));
  const currentExercise: WorkoutSessionExercise | undefined = exercises[currentIdx];

  const sessionMetrics = useMemo(() => {
    let totalSets = 0;
    let completedSets = 0;
    let totalVolume = 0;
    for (const ex of exercises) {
      totalSets += ex.sets.length;
      for (const s of ex.sets) {
        if (s.completed) {
          completedSets += 1;
          totalVolume += (s.weight ?? 0) * (s.repetitions ?? 0);
        }
      }
    }
    return {
      totalSets,
      completedSets,
      totalVolume: Math.round(totalVolume * 10) / 10,
      progressPct: totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0,
    };
  }, [exercises]);

  const patchSession = async (
    patch: Parameters<typeof api.updateWorkoutSession>[1]
  ): Promise<WorkoutSession | null> => {
    const optimistic: WorkoutSession = { ...localSession, ...patch };
    setLocalSession(optimistic);
    onSessionChange(optimistic);
    try {
      const res = await api.updateWorkoutSession(localSession.id, patch, uid);
      setLocalSession(res.session);
      onSessionChange(res.session);
      return res.session;
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar sessão.');
      return null;
    }
  };

  const getDraft = (setRow: WorkoutSessionSet, ex: WorkoutSessionExercise) => {
    const key = `${ex.id}:${setRow.set_number}`;
    const existing = draftInputs[key];
    if (existing) return existing;
    const defaultReps = (() => {
      if (setRow.repetitions !== null && setRow.repetitions !== undefined) return String(setRow.repetitions);
      const match = ex.target_reps.match(/\d+/);
      return match ? match[0] : '';
    })();
    return {
      weight: setRow.weight !== null && setRow.weight !== undefined ? String(setRow.weight) : '',
      reps: defaultReps,
    };
  };

  const setDraft = (exId: string, setNumber: number, field: 'weight' | 'reps', value: string) => {
    const key = `${exId}:${setNumber}`;
    setDraftInputs((prev) => {
      const base = prev[key] ?? { weight: '', reps: '' };
      return { ...prev, [key]: { ...base, [field]: value } };
    });
  };

  const startRestTimer = async (seconds: number) => {
    const dur = Math.max(5, Math.min(1800, Math.round(seconds)));
    setRestAlertDone(false);
    restFinishedNotifiedRef.current = null;
    const restEndsAt = Date.now() + dur * 1000;
    await patchSession({
      rest_ends_at: restEndsAt,
      rest_duration_seconds: dur,
      rest_paused_remaining_seconds: null,
    });
  };

  const pauseOrResumeRest = async () => {
    if (
      localSession.rest_paused_remaining_seconds !== null &&
      localSession.rest_paused_remaining_seconds !== undefined
    ) {
      // Resume
      const rem = Math.max(1, localSession.rest_paused_remaining_seconds);
      await patchSession({
        rest_ends_at: Date.now() + rem * 1000,
        rest_paused_remaining_seconds: null,
      });
    } else if (localSession.rest_ends_at) {
      // Pause
      const rem = computeRemainingRestSeconds(localSession.rest_ends_at);
      await patchSession({
        rest_ends_at: null,
        rest_paused_remaining_seconds: rem,
      });
    }
  };

  const adjustRestSeconds = async (deltaSec: number) => {
    if (
      localSession.rest_paused_remaining_seconds !== null &&
      localSession.rest_paused_remaining_seconds !== undefined
    ) {
      const next = Math.max(0, Math.min(1800, localSession.rest_paused_remaining_seconds + deltaSec));
      await patchSession({ rest_paused_remaining_seconds: next });
      return;
    }
    const baseEnd = localSession.rest_ends_at && localSession.rest_ends_at > Date.now()
      ? localSession.rest_ends_at
      : Date.now();
    const nextEnd = Math.max(Date.now(), baseEnd + deltaSec * 1000);
    setRestAlertDone(false);
    await patchSession({
      rest_ends_at: nextEnd,
      rest_paused_remaining_seconds: null,
    });
  };

  const resetRestTimer = async () => {
    setRestAlertDone(false);
    restFinishedNotifiedRef.current = null;
    await patchSession({
      rest_ends_at: null,
      rest_paused_remaining_seconds: null,
    });
  };

  const persistSet = async (ex: WorkoutSessionExercise, setRow: WorkoutSessionSet, nextCompleted: boolean) => {
    const draft = getDraft(setRow, ex);
    const parsedWeight = draft.weight.trim() === '' ? null : Number(draft.weight.replace(',', '.'));
    const parsedReps = draft.reps.trim() === '' ? null : Number.parseInt(draft.reps, 10);

    const safeWeight = parsedWeight !== null && Number.isFinite(parsedWeight) && parsedWeight >= 0 ? parsedWeight : null;
    const safeReps = parsedReps !== null && Number.isFinite(parsedReps) && parsedReps >= 0 ? parsedReps : null;

    const key = `${ex.id}:${setRow.set_number}`;
    setSavingSetKey(key);
    try {
      const res = await api.saveSessionSet(
        localSession.id,
        {
          session_exercise_id: ex.id,
          set_number: setRow.set_number,
          weight: safeWeight,
          repetitions: safeReps,
          completed: nextCompleted,
        },
        uid
      );
      setLocalSession(res.session);
      onSessionChange(res.session);

      if (nextCompleted && ex.rest_seconds > 0) {
        await startRestTimer(ex.rest_seconds);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao salvar série.');
    } finally {
      setSavingSetKey(null);
    }
  };

  const handleAddExtraSet = async (ex: WorkoutSessionExercise) => {
    const nextNum = ex.sets.reduce((max, s) => Math.max(max, s.set_number), 0) + 1;
    const lastSet = ex.sets[ex.sets.length - 1];
    try {
      const res = await api.saveSessionSet(
        localSession.id,
        {
          session_exercise_id: ex.id,
          set_number: nextNum,
          weight: lastSet?.weight ?? null,
          repetitions: lastSet?.repetitions ?? null,
          completed: false,
        },
        uid
      );
      setLocalSession(res.session);
      onSessionChange(res.session);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao adicionar série extra.');
    }
  };

  const handleSelectExerciseIndex = async (idx: number) => {
    if (idx < 0 || idx >= exercises.length) return;
    await patchSession({ current_exercise_index: idx });
  };

  const handlePauseSession = async () => {
    await patchSession({ status: 'paused', duration_seconds: elapsedSeconds });
    onNotify('info', 'Treino pausado. Você pode retomá-lo a qualquer momento.');
    onCloseToWorkouts();
  };

  const handleResumeSession = async () => {
    await patchSession({ status: 'active' });
  };

  const handleFinishSession = async () => {
    setFinishing(true);
    try {
      const res = await api.updateWorkoutSession(
        localSession.id,
        {
          status: 'completed',
          duration_seconds: elapsedSeconds,
          rest_ends_at: null,
          rest_paused_remaining_seconds: null,
        },
        uid
      );
      try {
        window.localStorage.removeItem(`${REST_BACKUP_PREFIX}${localSession.id}`);
      } catch {
        // ignore
      }
      setCompletedSummary(res.session);
      onSessionChange(null);
      await onFinishSuccess();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao finalizar treino.');
    } finally {
      setFinishing(false);
    }
  };

  const handleAbandonSession = async () => {
    setFinishing(true);
    try {
      await api.updateWorkoutSession(
        localSession.id,
        {
          status: 'abandoned',
          duration_seconds: elapsedSeconds,
          rest_ends_at: null,
          rest_paused_remaining_seconds: null,
        },
        uid
      );
      try {
        window.localStorage.removeItem(`${REST_BACKUP_PREFIX}${localSession.id}`);
      } catch {
        // ignore
      }
      setConfirmAbandonOpen(false);
      onSessionChange(null);
      await onFinishSuccess();
      onNotify('info', 'Treino encerrado e registrado no histórico.');
      onCloseToWorkouts();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao descartar treino.');
    } finally {
      setFinishing(false);
    }
  };

  // Completion Summary Screen
  if (completedSummary) {
    const finalSets = completedSummary.exercises.reduce(
      (acc, ex) => acc + ex.sets.filter((s) => s.completed).length,
      0
    );
    const finalVolume =
      Math.round(
        completedSummary.exercises.reduce(
          (acc, ex) =>
            acc +
            ex.sets.reduce((sAcc, s) => (s.completed ? sAcc + (s.weight ?? 0) * (s.repetitions ?? 0) : sAcc), 0),
          0
        ) * 10
      ) / 10;

    return (
      <div className="fixed inset-0 z-50 bg-slate-950 flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-6 text-center">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 grid place-items-center mx-auto">
            <Award className="w-8 h-8 text-emerald-400" />
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-emerald-400">Treino concluído</p>
            <h2 className="text-2xl font-bold text-white">{completedSummary.workout_name}</h2>
            <p className="text-xs text-slate-300">
              Seus registros foram salvos no seu histórico de progresso.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
              <div className="text-xs text-slate-400">Duração</div>
              <div className="text-lg font-bold text-white mt-1 tabular-nums">
                {formatClockSeconds(completedSummary.duration_seconds)}
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
              <div className="text-xs text-slate-400">Séries</div>
              <div className="text-lg font-bold text-cyan-400 mt-1 tabular-nums">{finalSets}</div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3">
              <div className="text-xs text-slate-400">Volume</div>
              <div className="text-lg font-bold text-emerald-400 mt-1 tabular-nums">{finalVolume} kg</div>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseToWorkouts}
            className="w-full min-h-12 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white"
          >
            Voltar aos treinos
          </button>
        </div>
      </div>
    );
  }

  const isRestPaused =
    localSession.rest_paused_remaining_seconds !== null &&
    localSession.rest_paused_remaining_seconds !== undefined;
  const restActive = remainingRest > 0 || isRestPaused || restAlertDone;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col">
      {/* Compact Execution Header */}
      <header
        className="bg-slate-900 border-b border-slate-800 shrink-0"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        <div className="max-w-4xl mx-auto px-3 sm:px-6 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handlePauseSession}
              aria-label="Pausar e sair da execução"
              className="min-h-11 px-3 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 shrink-0"
            >
              <Pause className="w-4 h-4 text-amber-300" />
              <span>Pausar</span>
            </button>

            <div className="min-w-0 text-center flex-1">
              <div className="text-sm font-bold text-white truncate">{localSession.workout_name}</div>
              <div className="text-xs text-slate-300 tabular-nums flex items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-cyan-400" />
                  {formatClockSeconds(elapsedSeconds)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {sessionMetrics.completedSets}/{sessionMetrics.totalSets} séries
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setConfirmAbandonOpen(true)}
              aria-label="Descartar treino"
              className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-slate-800 active:bg-rose-950/60 text-rose-400 shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          {/* Progress Bar */}
          <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-cyan-500 transition-all duration-300"
              style={{ width: `${sessionMetrics.progressPct}%` }}
            />
          </div>
        </div>
      </header>

      {/* Paused Overlay Banner */}
      {localSession.status === 'paused' && (
        <div className="bg-amber-950/70 border-b border-amber-500/40 px-4 py-2.5 flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-amber-200">Treino pausado</span>
          <button
            type="button"
            onClick={handleResumeSession}
            className="min-h-10 px-3 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Retomar agora
          </button>
        </div>
      )}

      {/* Scrollable Execution Body */}
      <main className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-4xl mx-auto px-3 sm:px-6 py-4 space-y-4 pb-6">
          {/* Exercise Stepper Pills */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {exercises.map((ex, idx) => {
              const allDone = ex.sets.length > 0 && ex.sets.every((s) => s.completed);
              const isCurrent = idx === currentIdx;
              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => handleSelectExerciseIndex(idx)}
                  className={`min-h-11 px-3 rounded-xl text-xs font-semibold border shrink-0 inline-flex items-center gap-1.5 tabular-nums ${
                    isCurrent
                      ? 'bg-cyan-600 border-cyan-500 text-white'
                      : allDone
                      ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  {allDone && <Check className="w-3.5 h-3.5" />}
                  <span>
                    {idx + 1}. {ex.exercise_name.slice(0, 18)}
                    {ex.exercise_name.length > 18 ? '…' : ''}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Timestamp-based Rest Timer Card */}
          <section
            aria-label="Cronômetro de descanso"
            className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 ${
              restAlertDone
                ? 'bg-emerald-950/40 border-emerald-500/50'
                : restActive
                ? 'bg-cyan-950/40 border-cyan-500/40'
                : 'bg-slate-900 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Timer className={`w-5 h-5 ${restAlertDone ? 'text-emerald-400' : 'text-cyan-400'}`} />
                <div>
                  <div className="text-xs text-slate-300">
                    {restAlertDone
                      ? 'Descanso finalizado'
                      : isRestPaused
                      ? 'Descanso pausado'
                      : remainingRest > 0
                      ? 'Descanso em andamento'
                      : 'Cronômetro de descanso'}
                  </div>
                  <div className="text-2xl font-bold font-mono text-white tabular-nums">
                    {formatClockSeconds(remainingRest)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => adjustRestSeconds(-15)}
                  aria-label="Reduzir 15 segundos"
                  className="min-h-11 min-w-11 px-2.5 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-0.5 tabular-nums"
                >
                  <Minus className="w-3.5 h-3.5" />
                  15s
                </button>
                <button
                  type="button"
                  onClick={() => adjustRestSeconds(15)}
                  aria-label="Adicionar 15 segundos"
                  className="min-h-11 min-w-11 px-2.5 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-0.5 tabular-nums"
                >
                  <Plus className="w-3.5 h-3.5" />
                  15s
                </button>

                {remainingRest > 0 || isRestPaused ? (
                  <button
                    type="button"
                    onClick={pauseOrResumeRest}
                    aria-label={isRestPaused ? 'Retomar descanso' : 'Pausar descanso'}
                    className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-cyan-600 text-white active:bg-cyan-500"
                  >
                    {isRestPaused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4" />}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => startRestTimer(currentExercise?.rest_seconds || localSession.rest_duration_seconds || 60)}
                    aria-label="Iniciar descanso"
                    className="min-h-11 px-3 rounded-xl bg-cyan-600 text-white text-xs font-semibold active:bg-cyan-500 inline-flex items-center gap-1"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Iniciar
                  </button>
                )}

                {restActive && (
                  <button
                    type="button"
                    onClick={resetRestTimer}
                    aria-label="Zerar descanso"
                    className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-slate-800 text-slate-200 active:bg-slate-700"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {[45, 60, 90, 120].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => startRestTimer(preset)}
                  className="min-h-10 px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-200 active:border-cyan-500 tabular-nums shrink-0"
                >
                  {preset}s
                </button>
              ))}
            </div>
          </section>

          {/* Current Exercise Card */}
          {currentExercise && (
            <section className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-4 flex items-start justify-between gap-3 border-b border-slate-800">
                <div className="min-w-0">
                  <div className="text-xs text-cyan-400 font-semibold tabular-nums">
                    Exercício {currentIdx + 1} de {exercises.length}
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-white mt-0.5">{currentExercise.exercise_name}</h2>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {currentExercise.primary_muscle || currentExercise.category || 'Musculação'}
                    {currentExercise.equipment ? ` · ${currentExercise.equipment}` : ''}
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">
                      Meta: {currentExercise.target_sets} × {currentExercise.target_reps}
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowMedia((v) => !v)}
                  className="min-h-11 px-3 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 shrink-0"
                >
                  {showMedia ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  <span className="hidden sm:inline">{showMedia ? 'Ocultar vídeo' : 'Ver vídeo'}</span>
                </button>
              </div>

              {showMedia && (
                <div className="bg-slate-950 border-b border-slate-800 max-h-64 sm:max-h-80 overflow-hidden flex items-center justify-center">
                  <ExerciseMedia
                    fileId={currentExercise.drive_file_id}
                    mediaType={currentExercise.media_type}
                    alt={currentExercise.exercise_name}
                    mode="player"
                    mediaMode={mediaMode}
                    driveMode={driveMode}
                    publicLink={currentExercise.public_link}
                    className="w-full max-h-64 sm:max-h-80"
                  />
                </div>
              )}

              {/* Interactive Set Logging Table */}
              <div className="p-3.5 sm:p-4 space-y-2.5">
                <div className="grid grid-cols-12 gap-2 px-1 text-xs font-medium text-slate-400">
                  <div className="col-span-2">Série</div>
                  <div className="col-span-4">Carga (kg)</div>
                  <div className="col-span-4">Reps</div>
                  <div className="col-span-2 text-right">Feito</div>
                </div>

                {currentExercise.sets.map((s) => {
                  const draft = getDraft(s, currentExercise);
                  const key = `${currentExercise.id}:${s.set_number}`;
                  const isBusy = savingSetKey === key;

                  return (
                    <div
                      key={s.id}
                      className={`grid grid-cols-12 gap-2 items-center rounded-xl p-2 border transition-colors ${
                        s.completed
                          ? 'bg-emerald-950/25 border-emerald-500/35'
                          : 'bg-slate-950 border-slate-800'
                      }`}
                    >
                      <div className="col-span-2 text-sm font-bold text-white pl-1 tabular-nums">
                        #{s.set_number}
                      </div>

                      <div className="col-span-4">
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          min={0}
                          max={2000}
                          aria-label={`Carga da série ${s.set_number} em kg`}
                          placeholder="0"
                          value={draft.weight}
                          onChange={(e) => setDraft(currentExercise.id, s.set_number, 'weight', e.target.value)}
                          onBlur={() => {
                            if (s.completed) void persistSet(currentExercise, s, true);
                          }}
                          className="w-full min-h-11 bg-slate-900 border border-slate-700 rounded-xl px-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-cyan-500"
                        />
                      </div>

                      <div className="col-span-4">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={1000}
                          aria-label={`Repetições da série ${s.set_number}`}
                          placeholder="10"
                          value={draft.reps}
                          onChange={(e) => setDraft(currentExercise.id, s.set_number, 'reps', e.target.value)}
                          onBlur={() => {
                            if (s.completed) void persistSet(currentExercise, s, true);
                          }}
                          className="w-full min-h-11 bg-slate-900 border border-slate-700 rounded-xl px-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-cyan-500"
                        />
                      </div>

                      <div className="col-span-2 flex justify-end">
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={s.completed ? `Desmarcar série ${s.set_number}` : `Concluir série ${s.set_number}`}
                          onClick={() => persistSet(currentExercise, s, !s.completed)}
                          className={`min-h-11 min-w-11 grid place-items-center rounded-xl transition-colors ${
                            s.completed
                              ? 'bg-emerald-600 text-white active:bg-emerald-500'
                              : 'bg-slate-800 text-slate-300 active:bg-cyan-600 active:text-white'
                          }`}
                        >
                          <Check className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => handleAddExtraSet(currentExercise)}
                  className="w-full min-h-11 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-slate-300 active:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar série extra
                </button>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Fixed Bottom Controls (Prev / Next / Finish) */}
      <footer
        className="bg-slate-900 border-t border-slate-800 shrink-0"
        style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}
      >
        <div className="max-w-4xl mx-auto px-3 sm:px-6 pt-3 grid grid-cols-12 gap-2">
          <button
            type="button"
            disabled={currentIdx <= 0}
            onClick={() => handleSelectExerciseIndex(currentIdx - 1)}
            className="col-span-3 min-h-12 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white disabled:opacity-35 inline-flex items-center justify-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Anterior</span>
          </button>

          {currentIdx < exercises.length - 1 ? (
            <button
              type="button"
              onClick={() => handleSelectExerciseIndex(currentIdx + 1)}
              className="col-span-5 min-h-12 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-1"
            >
              <span>Próximo</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={finishing}
              onClick={handleFinishSession}
              className="col-span-5 min-h-12 rounded-xl bg-emerald-600 active:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Flag className="w-4 h-4" />
              <span>{finishing ? 'Finalizando...' : 'Finalizar treino'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={finishing}
            onClick={handleFinishSession}
            className="col-span-4 min-h-12 rounded-xl bg-slate-800 active:bg-emerald-700 text-xs font-semibold text-emerald-300 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Dumbbell className="w-4 h-4" />
            <span>Concluir</span>
          </button>
        </div>
      </footer>

      {/* Explicit Confirmation Sheet to Abandon Workout */}
      {confirmAbandonOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setConfirmAbandonOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar encerramento do treino"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">Descartar treino em andamento?</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  As séries já marcadas ficarão salvas no histórico como sessão interrompida, ou você pode apenas pausar
                  para continuar depois.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setConfirmAbandonOpen(false)}
                className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmAbandonOpen(false)}
                className="min-h-12 rounded-xl bg-slate-800 text-sm font-semibold text-white active:bg-slate-700"
              >
                Continuar treino
              </button>
              <button
                type="button"
                disabled={finishing}
                onClick={handleAbandonSession}
                className="min-h-12 rounded-xl bg-rose-600 text-sm font-semibold text-white active:bg-rose-500 disabled:opacity-50"
              >
                {finishing ? 'Encerrando...' : 'Descartar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
