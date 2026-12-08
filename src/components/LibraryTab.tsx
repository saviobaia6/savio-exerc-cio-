import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Filter,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Exercise, ExerciseFiltersData, MediaMode, Source, Stats } from '../types';
import { EXERCISE_CATEGORIES, formatDurationShort } from './ExerciseModal';
import { ExerciseMedia } from './ExerciseMedia';

interface LibraryTabProps {
  stats: Stats;
  sources: Source[];
  mediaMode: MediaMode;
  refreshTick: number;
  searchFocusTick: number;
  onSelectExercise: (exercise: Exercise) => void;
  onRefreshAll: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function LibraryTab({
  stats,
  sources,
  mediaMode,
  refreshTick,
  searchFocusTick,
  onSelectExercise,
  onRefreshAll,
  onNotify,
}: LibraryTabProps) {
  const [items, setItems] = useState<Exercise[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [filtersData, setFiltersData] = useState<ExerciseFiltersData>({
    paths: [],
    equipments: [],
    muscles: [],
  });
  const [showFiltersSheet, setShowFiltersSheet] = useState(false);

  // Filter states
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchMode, setSearchMode] = useState<'normal' | 'ai'>('normal');
  const [category, setCategory] = useState('Todos');
  const [muscle, setMuscle] = useState('Todos');
  const [equipment, setEquipment] = useState('Todos');
  const [mediaType, setMediaType] = useState('Todos');
  const [drivePath, setDrivePath] = useState('Todos');
  const [sourceId, setSourceId] = useState('Todos');
  const [availability, setAvailability] = useState('ativos');
  const [validationStatus, setValidationStatus] = useState('Todos');

  // Smart search & AI batch state
  const [smartMatchIds, setSmartMatchIds] = useState<string[] | null>(null);
  const [smartExplanation, setSmartExplanation] = useState<string | null>(null);
  const [smartLoading, setSmartLoading] = useState(false);
  const [identifyingBatch, setIdentifyingBatch] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (searchFocusTick > 0) {
      searchInputRef.current?.focus();
    }
  }, [searchFocusTick]);

  // Debounce search input (300ms)
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    api
      .getExerciseFilters()
      .then(setFiltersData)
      .catch(() => {
        // Ignore transient filter fetch errors
      });
  }, [refreshTick]);

  const loadExercises = useCallback(
    async (cursorArg: string | null = null, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);

      try {
        const res = await api.getExercises({
          limit: 24,
          cursor: cursorArg,
          search: smartMatchIds ? '' : debouncedSearch,
          category,
          muscle,
          equipment,
          media_type: mediaType,
          drive_path: drivePath,
          source_id: sourceId,
          availability,
          validation_status: validationStatus,
          sort: 'recent',
        });

        setTotal(res.total);
        setNextCursor(res.nextCursor);
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      } catch (err) {
        onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar exercícios.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      debouncedSearch,
      category,
      muscle,
      equipment,
      mediaType,
      drivePath,
      sourceId,
      availability,
      validationStatus,
      smartMatchIds,
      onNotify,
    ]
  );

  useEffect(() => {
    void loadExercises(null, false);
  }, [loadExercises, refreshTick]);

  // Infinite scroll with IntersectionObserver
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !nextCursor || loadingMore || smartMatchIds) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && nextCursor && !loadingMore) {
          void loadExercises(nextCursor, true);
        }
      },
      { rootMargin: '300px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nextCursor, loadingMore, smartMatchIds, loadExercises]);

  const handleSmartSearch = async () => {
    if (!searchInput.trim()) {
      onNotify('info', 'Digite o que procura para usar a busca inteligente.');
      return;
    }
    setSmartLoading(true);
    try {
      const res = await api.smartSearch(searchInput.trim());
      if (res.quotaExceeded) {
        onNotify('info', res.explanation);
      }
      setSmartMatchIds(res.matchingIds);
      setSmartExplanation(res.explanation);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro na busca inteligente.');
    } finally {
      setSmartLoading(false);
    }
  };

  const clearSmartSearch = () => {
    setSmartMatchIds(null);
    setSmartExplanation(null);
  };

  const handleIdentifyBatch = async () => {
    setIdentifyingBatch(true);
    try {
      const res = await api.identifyBatch(sourceId === 'Todos' ? undefined : sourceId, 10);
      if (res.quotaExceeded) {
        onNotify('info', res.message || 'Cota do Gemini atingida. Itens restantes continuam pendentes.');
      } else if (res.processed === 0) {
        onNotify('info', 'Não há exercícios pendentes de identificação.');
      } else {
        onNotify(
          'success',
          `Lote concluído: ${res.identified} identificados, ${res.lowConfidence} baixa confiança, ${res.errors} erros.`
        );
      }
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro na identificação por IA.');
    } finally {
      setIdentifyingBatch(false);
    }
  };

  const displayedItems = smartMatchIds
    ? items.filter((ex) => smartMatchIds.includes(ex.id))
    : items;

  const activeFiltersCount = [
    category !== 'Todos',
    muscle !== 'Todos',
    equipment !== 'Todos',
    mediaType !== 'Todos',
    drivePath !== 'Todos',
    sourceId !== 'Todos',
    availability !== 'ativos',
    validationStatus !== 'Todos',
  ].filter(Boolean).length;

  return (
    <div className="space-y-4">
      {/* Compact Stats Carousel (horizontal scroll on mobile, 4 cols on sm+) */}
      <div className="flex overflow-x-auto snap-x gap-3 pb-1 sm:grid sm:grid-cols-4 sm:overflow-visible">
        <div className="min-w-[160px] snap-start bg-slate-900 border border-slate-800 rounded-xl p-3.5 shrink-0 sm:min-w-0">
          <div className="text-xs text-slate-300">Catálogo ativo</div>
          <div className="text-xl font-bold text-white mt-0.5">{stats.totalExercises}</div>
          <div className="text-xs text-slate-300 mt-1">
            {stats.videoCount} vídeos • {stats.imageCount} img
          </div>
        </div>
        <div className="min-w-[160px] snap-start bg-slate-900 border border-slate-800 rounded-xl p-3.5 shrink-0 sm:min-w-0">
          <div className="text-xs text-slate-300">Validados</div>
          <div className="text-xl font-bold text-emerald-400 mt-0.5">{stats.validatedCount}</div>
          <div className="text-xs text-slate-300 mt-1">{stats.pendingValidation} pendentes</div>
        </div>
        <div className="min-w-[160px] snap-start bg-slate-900 border border-slate-800 rounded-xl p-3.5 shrink-0 sm:min-w-0">
          <div className="text-xs text-slate-300">Pendentes IA</div>
          <div className="text-xl font-bold text-amber-400 mt-0.5">{stats.pendingIdentification}</div>
          <div className="text-xs text-slate-300 mt-1">{stats.lowConfidenceCount} baixa conf.</div>
        </div>
        <div className="min-w-[180px] snap-start bg-slate-900 border border-slate-800 rounded-xl p-3.5 shrink-0 sm:min-w-0 flex flex-col justify-between">
          <div className="text-xs text-slate-300">Identificar por IA</div>
          <button
            type="button"
            disabled={identifyingBatch || stats.pendingIdentification === 0}
            onClick={handleIdentifyBatch}
            className="mt-2 min-h-11 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-40 transition-colors"
          >
            {identifyingBatch ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            {identifyingBatch ? 'Processando...' : 'Classificar lote (10)'}
          </button>
        </div>
      </div>

      {/* Sticky Search + Mode Toggle + Filter Trigger */}
      <div className="sticky top-[calc(3.5rem+var(--safe-top))] z-20 bg-slate-950/95 backdrop-blur py-2 -mx-1 px-1 space-y-2.5">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (smartMatchIds) clearSmartSearch();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchMode === 'ai') {
                  void handleSmartSearch();
                }
              }}
              placeholder={
                searchMode === 'ai'
                  ? 'Descreva o treino ou músculo para a IA...'
                  : 'Buscar exercício, músculo ou equipamento...'
              }
              className="w-full min-h-11 bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-11 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={() => {
                  setSearchInput('');
                  clearSmartSearch();
                }}
                className="absolute right-0 top-1/2 -translate-y-1/2 min-h-11 min-w-11 grid place-items-center text-slate-300 active:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Normal | IA mode toggle */}
            <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setSearchMode('normal');
                  clearSmartSearch();
                }}
                className={`min-h-10 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  searchMode === 'normal' ? 'bg-slate-800 text-white' : 'text-slate-300'
                }`}
              >
                Normal
              </button>
              <button
                type="button"
                onClick={() => setSearchMode('ai')}
                className={`min-h-10 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                  searchMode === 'ai' ? 'bg-indigo-600 text-white' : 'text-slate-300'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                IA
              </button>
            </div>

            {searchMode === 'ai' && (
              <button
                type="button"
                disabled={smartLoading}
                onClick={handleSmartSearch}
                className="min-h-11 px-3.5 rounded-xl text-xs font-semibold bg-indigo-600 active:bg-indigo-500 text-white disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {smartLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Buscar'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowFiltersSheet(true)}
              aria-label="Abrir filtros"
              className={`min-h-11 min-w-11 px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                activeFiltersCount > 0
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-900 text-slate-200 border-slate-800 active:bg-slate-800'
              }`}
            >
              <Filter className="w-4 h-4" />
              <span>Filtros{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}</span>
            </button>
          </div>
        </div>

        {/* Horizontal scrollable category chips */}
        <div className="flex items-center gap-2 overflow-x-auto snap-x pb-1">
          {['Todos', ...EXERCISE_CATEGORIES].map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`snap-start shrink-0 min-h-11 px-3.5 rounded-xl text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-cyan-600 border-cyan-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-200 active:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {smartExplanation && (
          <div className="flex items-center justify-between gap-3 bg-indigo-950/60 border border-indigo-500/40 rounded-xl px-3.5 py-2.5 text-xs text-indigo-100">
            <span>{smartExplanation}</span>
            <button
              type="button"
              onClick={clearSmartSearch}
              className="min-h-11 px-2 text-indigo-200 underline shrink-0 font-medium"
            >
              Limpar
            </button>
          </div>
        )}
      </div>

      {/* Results counter */}
      <div className="flex items-center justify-between text-xs text-slate-300 px-1">
        <span>
          Mostrando <strong className="text-white">{displayedItems.length}</strong> de{' '}
          <strong className="text-white">{total}</strong>
        </span>
        {activeFiltersCount > 0 && (
          <button
            type="button"
            onClick={() => {
              setCategory('Todos');
              setMuscle('Todos');
              setEquipment('Todos');
              setMediaType('Todos');
              setDrivePath('Todos');
              setSourceId('Todos');
              setAvailability('ativos');
              setValidationStatus('Todos');
            }}
            className="min-h-11 px-2 text-cyan-400 font-medium underline"
          >
            Limpar filtros
          </button>
        )}
      </div>

      {/* Responsive Grid: 2 cols mobile, 3 sm, 4 lg, 5 xl */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden animate-pulse">
              <div className="aspect-video bg-slate-800" />
              <div className="p-3 space-y-2">
                <div className="h-4 bg-slate-800 rounded w-3/4" />
                <div className="h-3 bg-slate-800 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <Film className="w-10 h-10 text-slate-500 mx-auto" />
          <h3 className="text-base font-semibold text-white">Nenhum exercício encontrado</h3>
          <p className="text-sm text-slate-300 max-w-md mx-auto">
            {total === 0
              ? 'Sincronize uma pasta autorizada na aba Fontes para importar os vídeos e imagens diretamente para o catálogo.'
              : 'Tente ajustar os filtros ou o termo de busca.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {displayedItems.map((ex) => {
            const isLowConf =
              ex.identification_status === 'Identificado pela IA (baixa confiança)' ||
              (ex.ai_confidence > 0 && ex.ai_confidence < 0.6);
            const durLabel = ex.media_type === 'video' ? formatDurationShort(ex.duration_ms) : '';

            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => onSelectExercise(ex)}
                className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-xl overflow-hidden transition-colors flex flex-col"
              >
                <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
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

                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950/85 text-xs font-medium text-slate-100 border border-slate-700/80">
                    {ex.media_type === 'image' ? (
                      <ImageIcon className="w-3.5 h-3.5 text-purple-400" aria-hidden="true" />
                    ) : (
                      <Film className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    )}
                    {durLabel || (ex.media_type === 'image' ? 'Img' : 'Vídeo')}
                  </span>

                  {ex.validation_status === 'Validado' && (
                    <span
                      aria-label="Validado"
                      className="absolute top-2 right-2 p-1 rounded-full bg-emerald-500 text-slate-950"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  )}
                </div>

                <div className="p-3 flex-1 flex flex-col justify-between gap-1.5">
                  <h3 className="text-sm font-semibold text-white line-clamp-2 leading-snug">{ex.name}</h3>
                  <div className="space-y-1">
                    <div className="text-xs text-slate-300 line-clamp-1">
                      {ex.category} • {ex.primary_muscle}
                    </div>
                    {isLowConf && (
                      <div className="inline-flex items-center gap-1 text-xs text-orange-300 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Baixa confiança</span>
                      </div>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Infinite Scroll Sentinel & Fallback Button */}
      {nextCursor && !smartMatchIds && (
        <div ref={sentinelRef} className="flex justify-center py-4">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => loadExercises(nextCursor, true)}
            className="min-h-11 inline-flex items-center gap-2 px-5 rounded-xl text-sm font-medium bg-slate-800 active:bg-slate-700 text-white disabled:opacity-50"
          >
            {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
            {loadingMore ? 'Carregando mais...' : 'Carregar mais'}
          </button>
        </div>
      )}

      {/* Filters Bottom Sheet (Mobile) / Modal (Desktop) */}
      {showFiltersSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowFiltersSheet(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filtros da biblioteca"
            className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl max-h-[85dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between px-4 min-h-14 border-b border-slate-800">
              <h3 className="text-base font-bold text-white">Filtros avançados</h3>
              <button
                type="button"
                aria-label="Fechar filtros"
                onClick={() => setShowFiltersSheet(false)}
                className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Músculo</label>
                <select
                  value={muscle}
                  onChange={(e) => setMuscle(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Todos</option>
                  {filtersData.muscles.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Equipamento</label>
                <select
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Todos</option>
                  {filtersData.equipments.map((eq) => (
                    <option key={eq} value={eq}>
                      {eq}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Subpasta (Drive)</label>
                <select
                  value={drivePath}
                  onChange={(e) => setDrivePath(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Todas</option>
                  {filtersData.paths.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Tipo de mídia</label>
                <select
                  value={mediaType}
                  onChange={(e) => setMediaType(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Vídeos e Imagens</option>
                  <option value="video">Somente Vídeos</option>
                  <option value="image">Somente Imagens</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Validação</label>
                <select
                  value={validationStatus}
                  onChange={(e) => setValidationStatus(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Todos</option>
                  <option value="Validado">Validados</option>
                  <option value="Aguardando validação">Aguardando validação</option>
                  <option value="Rejeitado">Rejeitados</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Fonte</label>
                <select
                  value={sourceId}
                  onChange={(e) => setSourceId(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="Todos">Todas as fontes</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1">Disponibilidade</label>
                <select
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value)}
                  className="w-full min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white"
                >
                  <option value="ativos">Ativos (ocultar removidos)</option>
                  <option value="disponivel">Disponíveis</option>
                  <option value="alterado">Alterados recentemente</option>
                  <option value="removido">Removidos do Drive</option>
                  <option value="Todos">Todos</option>
                </select>
              </div>
            </div>

            <footer
              className="grid grid-cols-2 gap-2 p-4 border-t border-slate-800"
              style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}
            >
              <button
                type="button"
                onClick={() => {
                  setCategory('Todos');
                  setMuscle('Todos');
                  setEquipment('Todos');
                  setMediaType('Todos');
                  setDrivePath('Todos');
                  setSourceId('Todos');
                  setAvailability('ativos');
                  setValidationStatus('Todos');
                }}
                className="min-h-12 rounded-xl bg-slate-800 text-sm font-semibold text-white active:bg-slate-700"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={() => setShowFiltersSheet(false)}
                className="min-h-12 rounded-xl bg-cyan-600 text-sm font-semibold text-white active:bg-cyan-500"
              >
                Aplicar
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
