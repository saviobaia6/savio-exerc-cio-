import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Dumbbell,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DriveAuthMode,
  Exercise,
  MediaMode,
  Workout,
  WorkoutExercise,
  WorkoutSession,
} from '../types';
import { ExerciseMedia } from './ExerciseMedia';

interface WorkoutsTabProps {
  uid: string;
  workouts: Workout[];
  activeSession: WorkoutSession | null;
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  onStartSession: (workoutId: string, forceNew?: boolean) => Promise<void> | void;
  onResumeSession: () => void;
  onAbandonActiveSession: () => Promise<void> | void;
  onRefreshAll: () => Promise<void> | void;
  onSelectExerciseById: (exerciseId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function WorkoutsTab({
  uid,
  workouts,
  activeSession,
  mediaMode,
  driveMode,
  onStartSession,
  onResumeSession,
  onAbandonActiveSession,
  onRefreshAll,
  onSelectExerciseById,
  onNotify,
}: WorkoutsTabProps) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string>(workouts[0]?.id ?? '');
  const [confirmDeleteWorkout, setConfirmDeleteWorkout] = useState<Workout | null>(null);
  const [confirmReplaceSessionWorkoutId, setConfirmReplaceSessionWorkoutId] = useState<string | null>(null);
  const [confirmDiscardActive, setConfirmDiscardActive] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Add Exercise Picker Modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerItems, setPickerItems] = useState<Exercise[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  useEffect(() => {
    if (!selectedWorkoutId && workouts[0]) {
      setSelectedWorkoutId(workouts[0].id);
    } else if (selectedWorkoutId && !workouts.some((w) => w.id === selectedWorkoutId)) {
      setSelectedWorkoutId(workouts[0]?.id ?? '');
    }
  }, [workouts, selectedWorkoutId]);

  useEffect(() => {
    if (!pickerOpen) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      setPickerLoading(true);
      api
        .getExercises({ limit: 30, search: pickerSearch.trim(), availability: 'ativos' }, controller.signal, uid)
        .then((res) => setPickerItems(res.items))
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
        })
        .finally(() => setPickerLoading(false));
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [pickerOpen, pickerSearch, uid]);

  const activeWorkout = workouts.find((w) => w.id === selectedWorkoutId) ?? workouts[0] ?? null;

  const handleCreateWorkout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      onNotify('error', 'Informe o nome da ficha de treino.');
      return;
    }
    setCreating(true);
    try {
      const res = await api.createWorkout(newName.trim(), newDesc.trim());
      setNewName('');
      setNewDesc('');
      setSelectedWorkoutId(res.id);
      onNotify('success', 'Ficha de treino criada!');
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao criar ficha.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteWorkout = async () => {
    if (!confirmDeleteWorkout) return;
    setDeleting(true);
    try {
      await api.deleteWorkout(confirmDeleteWorkout.id);
      onNotify('success', `Ficha "${confirmDeleteWorkout.name}" removida.`);
      setConfirmDeleteWorkout(null);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao remover ficha.');
    } finally {
      setDeleting(false);
    }
  };

  const handleUpdateItem = async (
    workoutId: string,
    item: WorkoutExercise,
    patch: { sets?: number; reps?: string; rest_seconds?: number }
  ) => {
    try {
      await api.updateWorkoutExercise(workoutId, item.id, patch);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar série.');
    }
  };

  const handleMove = async (workout: Workout, index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= workout.exercises.length) return;
    const ids = workout.exercises.map((e) => e.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIndex, 0, moved);
    try {
      await api.reorderWorkout(workout.id, ids);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao reordenar exercícios.');
    }
  };

  const handleRemoveItem = async (workoutId: string, itemId: string) => {
    try {
      await api.removeWorkoutExercise(workoutId, itemId);
      onNotify('success', 'Exercício removido da ficha.');
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao remover exercício.');
    }
  };

  const handlePickExercise = async (ex: Exercise) => {
    if (!activeWorkout) return;
    try {
      await api.addWorkoutExercise(activeWorkout.id, {
        exercise_id: ex.id,
        sets: 3,
        reps: '10-12',
        rest_seconds: 60,
      });
      onNotify('success', `"${ex.name}" adicionado à ficha.`);
      setPickerOpen(false);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao adicionar exercício.');
    }
  };

  const handleClickStartWorkout = (workoutId: string) => {
    if (activeSession) {
      setConfirmReplaceSessionWorkoutId(workoutId);
      return;
    }
    void onStartSession(workoutId, false);
  };

  return (
    <div className="space-y-5">
      {/* Active / Paused Session Recovery Banner */}
      {activeSession && (
        <section
          aria-label="Treino em andamento"
          className="bg-amber-950/35 border border-amber-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-300">
              {activeSession.status === 'paused' ? 'Treino pausado' : 'Treino em andamento'}
            </div>
            <div className="text-base font-bold text-white">{activeSession.workout_name}</div>
            <div className="text-xs text-slate-300 tabular-nums">
              {activeSession.exercises.reduce((acc, ex) => acc + ex.sets.filter((s) => s.completed).length, 0)} séries
              concluídas · Exercício {Math.min(activeSession.current_exercise_index + 1, activeSession.exercises.length)}{' '}
              de {activeSession.exercises.length}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDiscardActive(true)}
              className="min-h-11 px-3.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-semibold text-rose-300 active:bg-rose-950/40"
            >
              Descartar
            </button>
            <button
              type="button"
              onClick={onResumeSession}
              className="min-h-11 px-4 rounded-xl bg-cyan-600 active:bg-cyan-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Play className="w-4 h-4 fill-current" />
              Continuar treino
            </button>
          </div>
        </section>
      )}

      {/* Create Workout Form */}
      <form
        onSubmit={handleCreateWorkout}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"
      >
        <div className="text-sm font-semibold text-white flex items-center gap-2">
          <Dumbbell className="w-4 h-4 text-cyan-400" />
          Nova Ficha de Treino
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nome da ficha (ex: Treino A - Peito e Tríceps)"
            className="sm:col-span-5 min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
          />
          <input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Objetivo / observação (opcional)"
            className="sm:col-span-5 min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={creating}
            className="sm:col-span-2 min-h-11 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Criar
          </button>
        </div>
      </form>

      {/* Workout Selector Chips */}
      {workouts.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <Dumbbell className="w-10 h-10 text-slate-500 mx-auto" />
          <h3 className="text-base font-semibold text-white">Nenhuma ficha criada</h3>
          <p className="text-sm text-slate-300">
            Crie sua primeira ficha acima para montar o treino com os vídeos da biblioteca.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {workouts.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setSelectedWorkoutId(w.id)}
                className={`min-h-11 px-4 rounded-xl text-sm font-semibold border shrink-0 transition-colors tabular-nums ${
                  activeWorkout?.id === w.id
                    ? 'bg-cyan-600 border-cyan-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-200 active:bg-slate-800'
                }`}
              >
                {w.name} ({w.exercises.length})
              </button>
            ))}
          </div>

          {activeWorkout && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <h3 className="text-base font-bold text-white">{activeWorkout.name}</h3>
                  {activeWorkout.description && (
                    <p className="text-xs text-slate-300 mt-0.5">{activeWorkout.description}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {activeWorkout.exercises.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleClickStartWorkout(activeWorkout.id)}
                      className="min-h-11 px-4 rounded-xl bg-emerald-600 active:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Iniciar treino
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Excluir ficha ${activeWorkout.name}`}
                    onClick={() => setConfirmDeleteWorkout(activeWorkout)}
                    className="min-h-11 min-w-11 px-3 rounded-xl bg-slate-900 border border-slate-800 text-rose-400 active:bg-rose-950/40 inline-flex items-center gap-1.5 text-xs font-semibold"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span className="hidden sm:inline">Excluir ficha</span>
                  </button>
                </div>
              </div>

              {activeWorkout.exercises.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-300">
                  Ficha vazia. Toque em <strong>Adicionar exercício</strong> abaixo para incluir movimentos.
                </div>
              ) : (
                <div className="space-y-3">
                  {activeWorkout.exercises.map((item, idx) => (
                    <div
                      key={item.id}
                      className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3"
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => onSelectExerciseById(item.exercise_id)}
                          aria-label={`Ver execução de ${item.name}`}
                          className="w-24 sm:w-32 aspect-video rounded-xl overflow-hidden bg-slate-950 shrink-0"
                        >
                          <ExerciseMedia
                            fileId={item.drive_file_id}
                            mediaType={item.media_type}
                            alt={item.name}
                            mode="thumb"
                            availability={item.availability}
                            mediaMode={mediaMode}
                            driveMode={driveMode}
                            publicLink={item.public_link}
                            className="w-full h-full"
                          />
                        </button>

                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onSelectExerciseById(item.exercise_id)}
                            className="text-left text-sm font-semibold text-white line-clamp-2"
                          >
                            {idx + 1}. {item.name}
                          </button>
                          <p className="text-xs text-slate-300 mt-0.5">
                            {item.category} · {item.primary_muscle}
                          </p>
                        </div>

                        {/* Reorder Up/Down + Remove */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMove(activeWorkout, idx, -1)}
                            aria-label="Subir exercício"
                            className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-slate-800 text-slate-200 disabled:opacity-30 active:bg-slate-700"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activeWorkout.exercises.length - 1}
                            onClick={() => handleMove(activeWorkout, idx, 1)}
                            aria-label="Descer exercício"
                            className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-slate-800 text-slate-200 disabled:opacity-30 active:bg-slate-700"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(activeWorkout.id, item.id)}
                            aria-label="Remover exercício da ficha"
                            className="min-h-11 min-w-11 grid place-items-center rounded-xl bg-slate-800 text-rose-400 active:bg-rose-950/50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Numeric inputs for sets, reps, rest */}
                      <div className="grid grid-cols-3 gap-2 items-end">
                        <div>
                          <label className="block text-xs text-slate-300 mb-1">Séries</label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={30}
                            defaultValue={item.sets}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (val >= 1 && val !== item.sets) {
                                void handleUpdateItem(activeWorkout.id, item, { sets: val });
                              }
                            }}
                            className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-300 mb-1">Reps</label>
                          <input
                            defaultValue={item.reps}
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              if (val && val !== item.reps) {
                                void handleUpdateItem(activeWorkout.id, item, { reps: val });
                              }
                            }}
                            className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-300 mb-1">Descanso (s)</label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={600}
                            defaultValue={item.rest_seconds}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val) && val !== item.rest_seconds) {
                                void handleUpdateItem(activeWorkout.id, item, { rest_seconds: val });
                              }
                            }}
                            className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Bottom Add Exercise Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="w-full min-h-12 rounded-2xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2"
                >
                  <Plus className="w-5 h-5" />
                  Adicionar exercício à ficha
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Exercise Picker Bottom Sheet / Modal */}
      {pickerOpen && activeWorkout && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Adicionar exercício da biblioteca"
            className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl max-h-[85dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between px-4 min-h-14 border-b border-slate-800">
              <h3 className="text-base font-bold text-white truncate">Adicionar a: {activeWorkout.name}</h3>
              <button
                type="button"
                aria-label="Fechar seleção"
                onClick={() => setPickerOpen(false)}
                className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="p-3 border-b border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Buscar exercício na biblioteca..."
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <div
              className="flex-1 overflow-y-auto p-3 space-y-2"
              style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}
            >
              {pickerLoading ? (
                <div className="py-10 text-center text-sm text-slate-300">Carregando...</div>
              ) : pickerItems.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-300">Nenhum exercício encontrado.</div>
              ) : (
                pickerItems.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => handlePickExercise(ex)}
                    className="w-full min-h-14 flex items-center gap-3 p-2.5 rounded-xl bg-slate-950 border border-slate-800 active:border-cyan-500 text-left"
                  >
                    <div className="w-20 aspect-video rounded-lg overflow-hidden bg-slate-900 shrink-0">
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
                      <div className="text-sm font-semibold text-white line-clamp-1">{ex.name}</div>
                      <div className="text-xs text-slate-300 line-clamp-1">
                        {ex.category} · {ex.primary_muscle}
                      </div>
                    </div>
                    <Plus className="w-5 h-5 text-cyan-400 shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Workout */}
      {confirmDeleteWorkout && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setConfirmDeleteWorkout(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar exclusão da ficha"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">Excluir ficha de treino?</h3>
            <p className="text-sm text-slate-300">
              A ficha <strong className="text-white">{confirmDeleteWorkout.name}</strong> será removida permanentemente.
              Os exercícios da biblioteca não serão apagados.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteWorkout(null)}
                className="min-h-12 rounded-xl bg-slate-800 text-sm font-semibold text-white active:bg-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteWorkout}
                className="min-h-12 rounded-xl bg-rose-600 text-sm font-semibold text-white active:bg-rose-500 disabled:opacity-50"
              >
                {deleting ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Replace Active Session */}
      {confirmReplaceSessionWorkoutId && activeSession && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setConfirmReplaceSessionWorkoutId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Substituir treino em andamento"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white">Você já tem um treino aberto</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Deseja retomar <strong className="text-white">{activeSession.workout_name}</strong> ou encerrá-lo para
                  iniciar este novo treino?
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReplaceSessionWorkoutId(null);
                  onResumeSession();
                }}
                className="min-h-12 rounded-xl bg-slate-800 text-sm font-semibold text-white active:bg-slate-700"
              >
                Retomar anterior
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmReplaceSessionWorkoutId;
                  setConfirmReplaceSessionWorkoutId(null);
                  void onStartSession(id, true);
                }}
                className="min-h-12 rounded-xl bg-cyan-600 text-sm font-semibold text-white active:bg-cyan-500"
              >
                Iniciar novo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Discard Active Session */}
      {confirmDiscardActive && activeSession && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setConfirmDiscardActive(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar descarte da sessão"
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">Descartar sessão em andamento?</h3>
            <p className="text-xs text-slate-300">
              A sessão atual de <strong className="text-white">{activeSession.workout_name}</strong> será marcada como
              interrompida no histórico.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardActive(false)}
                className="min-h-12 rounded-xl bg-slate-800 text-sm font-semibold text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmDiscardActive(false);
                  await onAbandonActiveSession();
                }}
                className="min-h-12 rounded-xl bg-rose-600 text-sm font-semibold text-white"
              >
                Descartar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
