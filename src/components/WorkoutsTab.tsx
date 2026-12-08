import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Dumbbell,
  Loader2,
  Plus,
  Search,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Exercise, MediaMode, Workout, WorkoutExercise } from '../types';
import { ExerciseMedia } from './ExerciseMedia';

interface WorkoutsTabProps {
  workouts: Workout[];
  mediaMode: MediaMode;
  onRefreshAll: () => Promise<void> | void;
  onSelectExerciseById: (exerciseId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function WorkoutsTab({
  workouts,
  mediaMode,
  onRefreshAll,
  onSelectExerciseById,
  onNotify,
}: WorkoutsTabProps) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string>(workouts[0]?.id ?? '');
  const [confirmDeleteWorkout, setConfirmDeleteWorkout] = useState<Workout | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Add Exercise Picker Modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerItems, setPickerItems] = useState<Exercise[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  // Optional Rest Timer
  const [timerSeconds, setTimerSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedWorkoutId && workouts[0]) {
      setSelectedWorkoutId(workouts[0].id);
    } else if (selectedWorkoutId && !workouts.some((w) => w.id === selectedWorkoutId)) {
      setSelectedWorkoutId(workouts[0]?.id ?? '');
    }
  }, [workouts, selectedWorkoutId]);

  useEffect(() => {
    if (timerSeconds === null || timerSeconds <= 0) return undefined;
    const t = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev === null || prev <= 1) {
          onNotify('info', 'Tempo de descanso concluído!');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [timerSeconds, onNotify]);

  useEffect(() => {
    if (!pickerOpen) return;
    const t = setTimeout(() => {
      setPickerLoading(true);
      api
        .getExercises({ limit: 30, search: pickerSearch.trim(), availability: 'ativos' })
        .then((res) => setPickerItems(res.items))
        .catch(() => undefined)
        .finally(() => setPickerLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [pickerOpen, pickerSearch]);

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

  return (
    <div className="space-y-5">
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

      {/* Optional Rest Timer Banner */}
      {timerSeconds !== null && (
        <div className="bg-cyan-950/60 border border-cyan-500/40 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-cyan-200">
            <Timer className="w-5 h-5 text-cyan-400" />
            Descanso restante: <span className="text-white text-base">{timerSeconds}s</span>
          </div>
          <button
            type="button"
            onClick={() => setTimerSeconds(null)}
            className="min-h-11 px-3 rounded-xl bg-slate-900 text-xs font-semibold text-slate-200"
          >
            Parar
          </button>
        </div>
      )}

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
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {workouts.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setSelectedWorkoutId(w.id)}
                className={`min-h-11 px-4 rounded-xl text-sm font-semibold border shrink-0 transition-colors ${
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
              <div className="flex items-center justify-between gap-2 px-1">
                <div>
                  <h3 className="text-base font-bold text-white">{activeWorkout.name}</h3>
                  {activeWorkout.description && (
                    <p className="text-xs text-slate-300 mt-0.5">{activeWorkout.description}</p>
                  )}
                </div>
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
                            {item.category} • {item.primary_muscle}
                          </p>
                        </div>

                        {/* Reorder Up/Down + Remove (no drag dependency) */}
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

                      {/* Numeric inputs for sets, reps, rest + rest timer button */}
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 items-end">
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
                            className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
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
                            className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setTimerSeconds(item.rest_seconds || 60)}
                          className="col-span-3 sm:col-span-1 min-h-11 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-cyan-300 inline-flex items-center justify-center gap-1.5"
                        >
                          <Timer className="w-4 h-4" />
                          Iniciar descanso
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Sticky Add Exercise button above BottomNav */}
              <div className="sticky bottom-[calc(4.5rem+var(--safe-bottom))] md:bottom-4 pt-2 z-20">
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="w-full min-h-12 rounded-2xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white shadow-lg inline-flex items-center justify-center gap-2"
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
              <h3 className="text-base font-bold text-white">Adicionar a: {activeWorkout.name}</h3>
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
                        publicLink={ex.public_link}
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-white line-clamp-1">{ex.name}</div>
                      <div className="text-xs text-slate-300 line-clamp-1">
                        {ex.category} • {ex.primary_muscle}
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

      {/* Custom Bottom-Sheet Confirmation for Deleting Workout (No window.confirm!) */}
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
    </div>
  );
}
