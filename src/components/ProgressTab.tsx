import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { api } from '../api';
import type { ExerciseProgressPoint, ProgressSummary, WorkoutSession } from '../types';

interface ProgressTabProps {
  refreshTick: number;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatDurationMinutes(seconds: number): string {
  if (!seconds || seconds <= 0) return '0 min';
  const min = Math.max(1, Math.round(seconds / 60));
  return `${min} min`;
}

function formatDateBr(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatShortWeek(weekStart: string): string {
  try {
    return new Date(`${weekStart}T12:00:00`).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return weekStart;
  }
}

function statusLabel(status: string): { text: string; tone: string } {
  if (status === 'completed') return { text: 'Concluído', tone: 'text-emerald-400' };
  if (status === 'paused') return { text: 'Pausado', tone: 'text-amber-300' };
  if (status === 'active') return { text: 'Em andamento', tone: 'text-cyan-400' };
  return { text: 'Interrompido', tone: 'text-slate-400' };
}

export function ProgressTab({ refreshTick, onNotify }: ProgressTabProps) {
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartPeriod, setChartPeriod] = useState<'weekly' | 'monthly'>('weekly');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>('');
  const [exercisePoints, setExercisePoints] = useState<ExerciseProgressPoint[]>([]);
  const [loadingExercise, setLoadingExercise] = useState(false);

  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [sessionDetails, setSessionDetails] = useState<Record<string, WorkoutSession>>({});

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getProgressSummary();
      setSummary(data);
      if (data.exercisesWithLogs.length > 0) {
        setSelectedExerciseId((prev) =>
          prev && data.exercisesWithLogs.some((e) => e.exercise_id === prev)
            ? prev
            : data.exercisesWithLogs[0].exercise_id
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar progresso.');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, refreshTick]);

  useEffect(() => {
    if (!selectedExerciseId) {
      setExercisePoints([]);
      return;
    }
    let active = true;
    setLoadingExercise(true);
    api
      .getExerciseProgress(selectedExerciseId)
      .then((res) => {
        if (active) setExercisePoints(res.points);
      })
      .catch(() => {
        if (active) setExercisePoints([]);
      })
      .finally(() => {
        if (active) setLoadingExercise(false);
      });
    return () => {
      active = false;
    };
  }, [selectedExerciseId]);

  const handleToggleSessionDetail = async (sessionId: string) => {
    if (expandedSessionId === sessionId) {
      setExpandedSessionId(null);
      return;
    }
    setExpandedSessionId(sessionId);
    if (!sessionDetails[sessionId]) {
      try {
        const res = await api.getWorkoutSessionById(sessionId);
        setSessionDetails((prev) => ({ ...prev, [sessionId]: res.session }));
      } catch {
        // ignore
      }
    }
  };

  const chartBars = useMemo(() => {
    if (!summary) return [];
    if (chartPeriod === 'weekly') {
      return summary.weeklyFrequency.map((w) => ({
        key: w.week_key,
        label: formatShortWeek(w.week_start),
        sessions: w.sessions,
        volume: Math.round(w.volume_kg),
      }));
    }
    return summary.monthlyFrequency.map((m) => ({
      key: m.month_key,
      label: m.month_key.slice(5) + '/' + m.month_key.slice(2, 4),
      sessions: m.sessions,
      volume: Math.round(m.volume_kg),
    }));
  }, [summary, chartPeriod]);

  const maxBarSessions = Math.max(1, ...chartBars.map((b) => b.sessions));
  const maxBarVolume = Math.max(1, ...chartBars.map((b) => b.volume));

  const lineGeometry = useMemo(() => {
    if (exercisePoints.length === 0) return null;
    const width = 320;
    const height = 140;
    const padX = 20;
    const padY = 18;
    const weights = exercisePoints.map((p) => p.max_weight);
    const minW = Math.min(...weights);
    const maxW = Math.max(...weights);
    const span = Math.max(1, maxW - minW);

    const coords = exercisePoints.map((p, idx) => {
      const x =
        exercisePoints.length === 1
          ? width / 2
          : padX + (idx / (exercisePoints.length - 1)) * (width - padX * 2);
      const y = height - padY - ((p.max_weight - minW) / span) * (height - padY * 2);
      return { x, y, point: p };
    });

    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    return { width, height, coords, polyline, minW, maxW };
  }, [exercisePoints]);

  if (loading && !summary) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
          ))}
        </div>
        <div className="h-56 rounded-2xl bg-slate-900 border border-slate-800 animate-pulse" />
      </div>
    );
  }

  const totals = summary?.totals ?? {
    completedSessions: 0,
    interruptedSessions: 0,
    totalDurationSeconds: 0,
    totalSetsCompleted: 0,
    totalVolumeKg: 0,
    totalReps: 0,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white">Meu Progresso</h2>
          <p className="text-xs text-slate-300">
            Evolução baseada apenas nas séries e sessões registradas por você.
          </p>
        </div>
        <button
          type="button"
          onClick={loadSummary}
          aria-label="Atualizar dados de progresso"
          className="min-h-11 px-3.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Atualizar</span>
        </button>
      </div>

      {/* Totals Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-300">Treinos concluídos</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{totals.completedSessions}</div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">
            {totals.interruptedSessions} interrompidos
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-300">Séries concluídas</div>
          <div className="text-2xl font-bold text-cyan-400 mt-1 tabular-nums">{totals.totalSetsCompleted}</div>
          <div className="text-xs text-slate-400 mt-1 tabular-nums">{totals.totalReps} repetições</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-300">Volume acumulado</div>
          <div className="text-2xl font-bold text-white mt-1 tabular-nums">{totals.totalVolumeKg} kg</div>
          <div className="text-xs text-slate-400 mt-1">Carga × repetições</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <div className="text-xs text-slate-300">Tempo total</div>
          <div className="text-2xl font-bold text-amber-300 mt-1 tabular-nums">
            {formatDurationMinutes(totals.totalDurationSeconds)}
          </div>
          <div className="text-xs text-slate-400 mt-1">Em execução</div>
        </div>
      </div>

      {/* Frequency & Volume SVG Bar Chart */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-cyan-400" />
            <h3 className="text-base font-bold text-white">Frequência e Volume</h3>
          </div>

          <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setChartPeriod('weekly')}
              className={`min-h-9 px-3 rounded-lg text-xs font-semibold ${
                chartPeriod === 'weekly' ? 'bg-cyan-600 text-white' : 'text-slate-300'
              }`}
            >
              Semanal
            </button>
            <button
              type="button"
              onClick={() => setChartPeriod('monthly')}
              className={`min-h-9 px-3 rounded-lg text-xs font-semibold ${
                chartPeriod === 'monthly' ? 'bg-cyan-600 text-white' : 'text-slate-300'
              }`}
            >
              Mensal
            </button>
          </div>
        </div>

        {chartBars.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-300">
            Complete ou registre séries em um treino para visualizar sua frequência aqui.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Frequency Bars */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-medium text-slate-300">Sessões por período</div>
              <svg
                viewBox="0 0 320 130"
                className="w-full h-36"
                role="img"
                aria-label="Gráfico de frequência de treinos"
              >
                {chartBars.map((bar, idx) => {
                  const colW = 300 / chartBars.length;
                  const barW = Math.min(28, colW * 0.55);
                  const x = 10 + idx * colW + (colW - barW) / 2;
                  const h = Math.max(4, (bar.sessions / maxBarSessions) * 82);
                  const y = 98 - h;
                  return (
                    <g key={bar.key}>
                      <rect x={x} y={y} width={barW} height={h} rx={5} fill="#06b6d4" />
                      <text
                        x={x + barW / 2}
                        y={Math.max(12, y - 5)}
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="10"
                      >
                        {bar.sessions}
                      </text>
                      <text x={x + barW / 2} y={118} textAnchor="middle" fill="#94a3b8" fontSize="9.5">
                        {bar.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Volume Bars */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-medium text-slate-300">Volume de carga (kg)</div>
              <svg
                viewBox="0 0 320 130"
                className="w-full h-36"
                role="img"
                aria-label="Gráfico de volume de carga"
              >
                {chartBars.map((bar, idx) => {
                  const colW = 300 / chartBars.length;
                  const barW = Math.min(28, colW * 0.55);
                  const x = 10 + idx * colW + (colW - barW) / 2;
                  const h = Math.max(4, (bar.volume / maxBarVolume) * 82);
                  const y = 98 - h;
                  return (
                    <g key={bar.key}>
                      <rect x={x} y={y} width={barW} height={h} rx={5} fill="#10b981" />
                      <text
                        x={x + barW / 2}
                        y={Math.max(12, y - 5)}
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="9.5"
                      >
                        {bar.volume}
                      </text>
                      <text x={x + barW / 2} y={118} textAnchor="middle" fill="#94a3b8" fontSize="9.5">
                        {bar.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        )}
      </section>

      {/* Per-Exercise Load Progression */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold text-white">Evolução de Carga por Exercício</h3>
          </div>

          {summary && summary.exercisesWithLogs.length > 0 && (
            <select
              aria-label="Selecionar exercício para ver evolução de carga"
              value={selectedExerciseId}
              onChange={(e) => setSelectedExerciseId(e.target.value)}
              className="min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white sm:max-w-xs"
            >
              {summary.exercisesWithLogs.map((ex) => (
                <option key={ex.exercise_id} value={ex.exercise_id}>
                  {ex.exercise_name} (máx: {ex.max_weight} kg)
                </option>
              ))}
            </select>
          )}
        </div>

        {!summary || summary.exercisesWithLogs.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-300">
            Registre cargas e repetições durante um treino para acompanhar sua evolução por exercício.
          </div>
        ) : loadingExercise ? (
          <div className="h-36 bg-slate-950 border border-slate-800 rounded-xl animate-pulse" />
        ) : !lineGeometry ? (
          <div className="py-6 text-center text-sm text-slate-300">
            Sem pontos registrados para este exercício.
          </div>
        ) : (
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2">
            <svg
              viewBox={`0 0 ${lineGeometry.width} ${lineGeometry.height}`}
              className="w-full h-40"
              role="img"
              aria-label="Gráfico de evolução de carga máxima"
            >
              {lineGeometry.coords.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#06b6d4"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={lineGeometry.polyline}
                />
              )}
              {lineGeometry.coords.map((c) => (
                <g key={c.point.session_id}>
                  <circle cx={c.x} cy={c.y} r="4.5" fill="#10b981" stroke="#090b0f" strokeWidth="1.5" />
                  <text
                    x={c.x}
                    y={Math.max(12, c.y - 8)}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="10"
                  >
                    {c.point.max_weight}kg
                  </text>
                  <text x={c.x} y={134} textAnchor="middle" fill="#94a3b8" fontSize="9">
                    {formatDateBr(c.point.started_at)}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        )}
      </section>

      {/* Session History List */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 px-1">
          <Calendar className="w-4 h-4 text-cyan-400" />
          <h3 className="text-base font-bold text-white">Histórico de Sessões</h3>
        </div>

        {!summary || summary.sessions.length === 0 ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
            <Dumbbell className="w-8 h-8 text-slate-500 mx-auto" />
            <p className="text-sm text-slate-300">
              Você ainda não iniciou nenhuma sessão de treino.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {summary.sessions.map((s) => {
              const badge = statusLabel(s.status);
              const isOpen = expandedSessionId === s.id;
              const detail = sessionDetails[s.id];

              return (
                <div key={s.id} className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => handleToggleSessionDetail(s.id)}
                    className="w-full p-4 flex items-center justify-between gap-3 text-left active:bg-slate-800/60"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`font-semibold ${badge.tone}`}>{badge.text}</span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-300 tabular-nums">{formatDateBr(s.started_at)}</span>
                      </div>
                      <div className="text-sm font-bold text-white truncate">{s.workout_name}</div>
                      <div className="text-xs text-slate-300 tabular-nums">
                        {s.sets_completed} séries · {Math.round(s.volume_kg ?? 0)} kg ·{' '}
                        {formatDurationMinutes(s.duration_seconds)}
                      </div>
                    </div>

                    {isOpen ? (
                      <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-800 bg-slate-950/60 p-4 space-y-3">
                      {!detail ? (
                        <div className="text-xs text-slate-400 flex items-center gap-2">
                          <Activity className="w-4 h-4 animate-pulse" />
                          Carregando séries...
                        </div>
                      ) : (
                        detail.exercises.map((ex) => {
                          const doneSets = ex.sets.filter((st) => st.completed);
                          return (
                            <div key={ex.id} className="space-y-1">
                              <div className="text-xs font-semibold text-white">{ex.exercise_name}</div>
                              {doneSets.length === 0 ? (
                                <div className="text-xs text-slate-400">Nenhuma série concluída</div>
                              ) : (
                                <div className="flex flex-wrap gap-2 text-xs text-slate-300 tabular-nums">
                                  {doneSets.map((st) => (
                                    <span
                                      key={st.id}
                                      className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800"
                                    >
                                      #{st.set_number}: {st.weight ?? 0} kg × {st.repetitions ?? 0}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
