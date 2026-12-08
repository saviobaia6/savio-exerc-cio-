import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Edit3, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../api';
import type { DriveAuthMode, Exercise, MediaMode, Stats } from '../types';
import { ExerciseMedia } from './ExerciseMedia';

interface ValidationTabProps {
  stats: Stats;
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  refreshTick: number;
  onSelectExercise: (exercise: Exercise, openInEdit?: boolean) => void;
  onRefreshAll: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ValidationTab({
  stats,
  mediaMode,
  driveMode,
  refreshTick,
  onSelectExercise,
  onRefreshAll,
  onNotify,
}: ValidationTabProps) {
  const [items, setItems] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'pending' | 'low_confidence' | 'all'>('pending');
  const touchStartX = useRef<Record<string, number>>({});

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getExercises({
        limit: 50,
        sort: 'confidence_asc',
        availability: 'ativos',
        validation_status: filterMode === 'all' ? 'Todos' : 'Aguardando validação',
      });
      const filtered =
        filterMode === 'low_confidence'
          ? res.items.filter(
              (ex) =>
                ex.identification_status === 'Identificado pela IA (baixa confiança)' ||
                (ex.ai_confidence > 0 && ex.ai_confidence < 0.6)
            )
          : res.items;
      setItems(filtered);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar fila de validação.');
    } finally {
      setLoading(false);
    }
  }, [filterMode, onNotify]);

  useEffect(() => {
    void loadItems();
  }, [loadItems, refreshTick]);

  const handleApprove = async (ex: Exercise) => {
    setBusyId(ex.id);
    try {
      await api.validateExercise(ex.id, 'Validado');
      setItems((prev) => prev.filter((item) => item.id !== ex.id));
      onNotify('success', `"${ex.name}" aprovado!`);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao aprovar exercício.');
    } finally {
      setBusyId(null);
    }
  };

  const progressPct =
    stats.totalExercises > 0 ? Math.round((stats.validatedCount / stats.totalExercises) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Progress Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">Validação Humana</h2>
          </div>
          <span className="text-xs font-semibold text-slate-200">
            {stats.validatedCount} de {stats.totalExercises} validados ({progressPct}%)
          </span>
        </div>
        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setFilterMode('pending')}
          className={`min-h-11 px-3.5 rounded-xl text-xs font-semibold border shrink-0 ${
            filterMode === 'pending'
              ? 'bg-cyan-600 border-cyan-500 text-white'
              : 'bg-slate-900 border-slate-800 text-slate-200'
          }`}
        >
          Aguardando revisão
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('low_confidence')}
          className={`min-h-11 px-3.5 rounded-xl text-xs font-semibold border shrink-0 ${
            filterMode === 'low_confidence'
              ? 'bg-orange-600 border-orange-500 text-white'
              : 'bg-slate-900 border-slate-800 text-slate-200'
          }`}
        >
          Baixa confiança (&lt;60%)
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`min-h-11 px-3.5 rounded-xl text-xs font-semibold border shrink-0 ${
            filterMode === 'all'
              ? 'bg-cyan-600 border-cyan-500 text-white'
              : 'bg-slate-900 border-slate-800 text-slate-200'
          }`}
        >
          Todos (menor confiança)
        </button>
      </div>

      {/* Queue List */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-36 bg-slate-900 border border-slate-800 rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <ShieldCheck className="w-10 h-10 text-emerald-400 mx-auto" />
          <h3 className="text-base font-semibold text-white">Fila de validação limpa</h3>
          <p className="text-sm text-slate-300">
            Nenhum exercício pendente nesta visualização.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {items.map((ex) => {
            const isLowConf =
              ex.identification_status === 'Identificado pela IA (baixa confiança)' ||
              (ex.ai_confidence > 0 && ex.ai_confidence < 0.6);

            return (
              <div
                key={ex.id}
                onTouchStart={(e) => {
                  touchStartX.current[ex.id] = e.touches[0]?.clientX ?? 0;
                }}
                onTouchEnd={(e) => {
                  const startX = touchStartX.current[ex.id] ?? 0;
                  const endX = e.changedTouches[0]?.clientX ?? startX;
                  const delta = endX - startX;
                  if (delta > 90 && busyId !== ex.id) {
                    void handleApprove(ex);
                  } else if (delta < -90) {
                    onSelectExercise(ex, true);
                  }
                }}
                className={`bg-slate-900 border rounded-2xl overflow-hidden flex flex-col ${
                  isLowConf ? 'border-orange-500/50' : 'border-slate-800'
                }`}
              >
                <div className="flex gap-3 p-3.5">
                  <button
                    type="button"
                    onClick={() => onSelectExercise(ex, false)}
                    aria-label={`Visualizar ${ex.name}`}
                    className="w-28 sm:w-36 aspect-video rounded-xl overflow-hidden bg-slate-950 shrink-0"
                  >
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
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-sm font-semibold text-white line-clamp-2">{ex.name}</h3>
                    <p className="text-xs text-slate-300 line-clamp-1">
                      {ex.category} • {ex.primary_muscle}
                    </p>
                    <p className="text-xs text-slate-300 line-clamp-1">{ex.equipment}</p>

                    <div className="pt-1">
                      {isLowConf ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-orange-500/15 text-orange-300 border border-orange-500/30">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Confiança: {Math.round(ex.ai_confidence * 100)}%
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          <Sparkles className="w-3.5 h-3.5" />
                          {ex.ai_confidence > 0 ? `IA ${Math.round(ex.ai_confidence * 100)}%` : ex.identification_status}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Two 48px Touch Action Buttons */}
                <div className="grid grid-cols-2 gap-2 p-3 pt-0">
                  <button
                    type="button"
                    onClick={() => onSelectExercise(ex, true)}
                    className="min-h-12 rounded-xl bg-slate-800 active:bg-slate-700 text-sm font-semibold text-white inline-flex items-center justify-center gap-1.5"
                  >
                    <Edit3 className="w-4 h-4" />
                    Corrigir
                  </button>
                  <button
                    type="button"
                    disabled={busyId === ex.id}
                    onClick={() => handleApprove(ex)}
                    className="min-h-12 rounded-xl bg-emerald-600 active:bg-emerald-500 text-sm font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    {busyId === ex.id ? 'Salvando...' : 'Aprovar'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
