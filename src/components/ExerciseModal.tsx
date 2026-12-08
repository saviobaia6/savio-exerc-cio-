import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  FolderOpen,
  Plus,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { Exercise, Workout } from '../types';
import { ExerciseMedia } from './ExerciseMedia';

export const EXERCISE_CATEGORIES = [
  'Peitoral',
  'Costas',
  'Ombros',
  'Bíceps',
  'Tríceps',
  'Antebraços',
  'Quadríceps',
  'Posteriores de coxa',
  'Glúteos',
  'Adutores',
  'Abdutores',
  'Panturrilhas',
  'Abdômen',
  'Core',
  'Corpo inteiro / Cardio',
  'Não classificado',
];

interface ExerciseModalProps {
  exercise: Exercise;
  workouts: Workout[];
  mediaMode: import('../types').MediaMode;
  initialEdit?: boolean;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '-';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function formatDurationShort(ms?: number | null): string {
  if (!ms || ms <= 0) return '';
  const sec = Math.round(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ExerciseModal({
  exercise,
  workouts,
  mediaMode,
  initialEdit = false,
  onClose,
  onUpdated,
  onNotify,
}: ExerciseModalProps) {
  const [editing, setEditing] = useState(initialEdit);
  const [showAddWorkout, setShowAddWorkout] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: exercise.name,
    category: exercise.category,
    primary_muscle: exercise.primary_muscle,
    secondary_muscles: exercise.secondary_muscles ?? '',
    equipment: exercise.equipment,
    movement_pattern: exercise.movement_pattern ?? '',
    joint_actions: exercise.joint_actions ?? '',
    execution_type: exercise.execution_type ?? '',
    body_position: exercise.body_position ?? '',
    description: exercise.description ?? '',
  });

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string>(workouts[0]?.id ?? '');
  const [sets, setSets] = useState(3);
  const [reps, setReps] = useState('10-12');
  const [restSeconds, setRestSeconds] = useState(60);
  const [addingToWorkout, setAddingToWorkout] = useState(false);

  const handleSave = async () => {
    if (!form.name.trim()) {
      onNotify('error', 'Informe um nome para o exercício.');
      return;
    }
    setSaving(true);
    try {
      await api.updateExercise(exercise.id, {
        ...form,
        validation_status: 'Validado',
      });
      onNotify('success', 'Exercício atualizado e validado.');
      setEditing(false);
      await onUpdated();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao salvar alterações.');
    } finally {
      setSaving(false);
    }
  };

  const handleValidate = async (status: 'Validado' | 'Rejeitado') => {
    setSaving(true);
    try {
      await api.validateExercise(exercise.id, status);
      onNotify('success', status === 'Validado' ? 'Exercício validado!' : 'Exercício marcado como rejeitado.');
      await onUpdated();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar status.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddToWorkout = async () => {
    if (!selectedWorkoutId) {
      onNotify('info', 'Crie uma ficha de treino primeiro na aba Treinos.');
      return;
    }
    setAddingToWorkout(true);
    try {
      await api.addWorkoutExercise(selectedWorkoutId, {
        exercise_id: exercise.id,
        sets,
        reps,
        rest_seconds: restSeconds,
      });
      onNotify('success', 'Exercício adicionado à ficha de treino.');
      setShowAddWorkout(false);
      await onUpdated();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao adicionar exercício à ficha.');
    } finally {
      setAddingToWorkout(false);
    }
  };

  const isLowConf =
    exercise.identification_status === 'Identificado pela IA (baixa confiança)' ||
    (exercise.ai_confidence > 0 && exercise.ai_confidence < 0.6);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={exercise.name}
        className="fixed inset-0 z-50 bg-slate-950 flex flex-col md:inset-6 md:max-w-4xl md:mx-auto md:rounded-2xl md:border md:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header
          className="flex items-center gap-2 px-3 sm:px-5 min-h-14 border-b border-slate-800 bg-slate-900 shrink-0"
          style={{ paddingTop: 'var(--safe-top)' }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do exercício"
            className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <X className="w-6 h-6" />
          </button>
          <div className="min-w-0 flex-1 py-2">
            <h2 className="font-semibold text-base text-white line-clamp-1">{exercise.name}</h2>
            <p className="text-xs text-slate-300 line-clamp-1">
              {exercise.category} • {exercise.primary_muscle}
            </p>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <ExerciseMedia
            fileId={exercise.drive_file_id}
            mediaType={exercise.media_type}
            alt={exercise.name}
            mode="player"
            availability={exercise.availability}
            mediaMode={mediaMode}
            publicLink={exercise.public_link}
            className="w-full"
          />

          <div className="p-4 sm:p-6 space-y-5">
            {/* Status & quick validation */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {exercise.validation_status === 'Validado' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-4 h-4" /> Validado
                  </span>
                ) : exercise.validation_status === 'Rejeitado' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30">
                    <XCircle className="w-4 h-4" /> Rejeitado
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    <ShieldAlert className="w-4 h-4" /> Aguardando validação
                  </span>
                )}

                {exercise.ai_confidence > 0 && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border ${
                      isLowConf
                        ? 'bg-orange-500/15 text-orange-300 border-orange-500/30'
                        : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                    IA: {Math.round(exercise.ai_confidence * 100)}%
                    {isLowConf ? ' (baixa confiança)' : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleValidate('Validado')}
                  className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3.5 rounded-xl text-xs font-semibold bg-emerald-600 active:bg-emerald-500 text-white disabled:opacity-50"
                >
                  <Check className="w-4 h-4" /> Aprovar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleValidate('Rejeitado')}
                  className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3.5 rounded-xl text-xs font-semibold bg-rose-600/85 active:bg-rose-600 text-white disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" /> Rejeitar
                </button>
              </div>
            </div>

            {editing ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nome do exercício</label>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Categoria</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  >
                    {EXERCISE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Equipamento</label>
                  <input
                    value={form.equipment}
                    onChange={(e) => setForm({ ...form, equipment: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Músculo principal</label>
                  <input
                    value={form.primary_muscle}
                    onChange={(e) => setForm({ ...form, primary_muscle: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Músculos secundários</label>
                  <input
                    value={form.secondary_muscles}
                    onChange={(e) => setForm({ ...form, secondary_muscles: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Padrão de movimento</label>
                  <input
                    value={form.movement_pattern}
                    onChange={(e) => setForm({ ...form, movement_pattern: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Posição corporal</label>
                  <input
                    value={form.body_position}
                    onChange={(e) => setForm({ ...form, body_position: e.target.value })}
                    className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-300 mb-1">Observações / Execução</label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="min-h-11 px-4 rounded-xl text-sm font-medium text-slate-300 active:bg-slate-800"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    className="min-h-11 px-5 rounded-xl text-sm font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-50"
                  >
                    {saving ? 'Salvando...' : 'Salvar e validar'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Músculo Principal</div>
                    <div className="font-semibold text-white mt-0.5">{exercise.primary_muscle || '-'}</div>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Equipamento</div>
                    <div className="font-semibold text-white mt-0.5">{exercise.equipment || '-'}</div>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Secundários</div>
                    <div className="font-medium text-slate-200 mt-0.5">{exercise.secondary_muscles || '-'}</div>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Padrão de Movimento</div>
                    <div className="font-medium text-slate-200 mt-0.5">{exercise.movement_pattern || '-'}</div>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Mídia / Tamanho</div>
                    <div className="font-medium text-slate-200 mt-0.5">
                      {exercise.media_type === 'image' ? 'Imagem' : 'Vídeo'} • {formatBytes(exercise.drive_size)}
                    </div>
                  </div>
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                    <div className="text-xs text-slate-300">Pasta / Duração</div>
                    <div className="font-medium text-slate-200 mt-0.5 flex items-center gap-1 truncate">
                      {exercise.drive_path ? (
                        <>
                          <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          <span className="truncate">{exercise.drive_path}</span>
                        </>
                      ) : (
                        formatDurationShort(exercise.duration_ms) || '-'
                      )}
                    </div>
                  </div>
                </div>

                {exercise.description && (
                  <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <div className="text-xs font-medium text-slate-300 mb-1">Descrição técnica</div>
                    <p className="text-sm text-slate-200 leading-relaxed">{exercise.description}</p>
                  </div>
                )}
              </>
            )}

            {/* Add to Workout panel (opened from footer CTA or toggle) */}
            {showAddWorkout && (
              <div className="bg-slate-900 border border-cyan-500/40 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-semibold text-white">Adicionar à Ficha de Treino</div>
                  <button
                    type="button"
                    onClick={() => setShowAddWorkout(false)}
                    className="min-h-11 min-w-11 grid place-items-center text-slate-300 rounded-xl active:bg-slate-800"
                    aria-label="Fechar seleção de ficha"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {workouts.length === 0 ? (
                  <p className="text-xs text-slate-300">
                    Nenhuma ficha criada ainda. Acesse a aba <strong className="text-white">Treinos</strong> para criar uma ficha.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-5">
                      <label className="block text-xs text-slate-300 mb-1">Ficha</label>
                      <select
                        value={selectedWorkoutId}
                        onChange={(e) => setSelectedWorkoutId(e.target.value)}
                        className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white"
                      >
                        {workouts.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 sm:col-span-4 gap-2">
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Séries</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={30}
                          value={sets}
                          onChange={(e) => setSets(Number(e.target.value) || 3)}
                          className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Reps</label>
                        <input
                          value={reps}
                          onChange={(e) => setReps(e.target.value)}
                          className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-300 mb-1">Desc. (s)</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={600}
                          value={restSeconds}
                          onChange={(e) => setRestSeconds(Number(e.target.value) || 60)}
                          className="w-full min-h-11 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-sm text-white"
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        disabled={addingToWorkout}
                        onClick={handleAddToWorkout}
                        className="w-full min-h-11 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl text-sm font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-50"
                      >
                        <Plus className="w-4 h-4" />
                        {addingToWorkout ? 'Incluindo...' : 'Confirmar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Fixed Mobile-First Footer */}
        <footer
          className="grid grid-cols-2 gap-2 p-3 border-t border-slate-800 bg-slate-900 shrink-0"
          style={{ paddingBottom: 'calc(0.75rem + var(--safe-bottom))' }}
        >
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="min-h-12 rounded-xl bg-slate-800 active:bg-slate-700 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Edit3 className="w-4 h-4" />
            {editing ? 'Ver detalhes' : 'Editar'}
          </button>
          <button
            type="button"
            onClick={() => setShowAddWorkout((v) => !v)}
            className="min-h-12 rounded-xl bg-cyan-600 active:bg-cyan-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Plus className="w-4 h-4" />
            Adicionar ao treino
          </button>
        </footer>
      </div>
    </div>
  );
}
