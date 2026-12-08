import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileText,
  Film,
  Filter,
  Heart,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { DriveAuthMode, Exercise, ExerciseFiltersData, MediaMode, Source, Stats } from '../types';
import { EXERCISE_CATEGORIES, formatDurationShort } from './ExerciseModal';
import { ExerciseMedia } from './ExerciseMedia';

interface LibraryTabProps {
  uid: string;
  isAdmin: boolean;
  stats: Stats | null;
  sources: Source[];
  mediaMode: MediaMode;
  driveMode: DriveAuthMode;
  initialViewMode?: 'grid' | 'list';
  initialSearchHistory?: string[];
  refreshTick: number;
  searchFocusTick: number;
  onSelectExercise: (exercise: Exercise) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function LibraryTab({
  uid,
  isAdmin,
  sources,
  mediaMode,
  driveMode,
  initialViewMode = 'grid',
  initialSearchHistory = [],
  refreshTick,
  searchFocusTick,
  onSelectExercise,
  onNotify,
}: LibraryTabProps) {
  const [items, setItems] = useState<Exercise[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filtersData, setFiltersData] = useState<ExerciseFiltersData>({
    paths: [],
    equipments: [],
    muscles: [],
  });
  const [showFiltersSheet, setShowFiltersSheet] = useState(false);

  // View mode & search history (persisted per user)
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(initialViewMode);
  const [searchHistory, setSearchHistory] = useState<string[]>(initialSearchHistory);
  const [searchFocused, setSearchFocused] = useState(false);

  // Filter states
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchMode, setSearchMode] = useState<'normal' | 'ai'>('normal');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [category, setCategory] = useState('Todos');
  const [muscle, setMuscle] = useState('Todos');
  const [equipment, setEquipment] = useState('Todos');
  const [mediaType, setMediaType] = useState('Todos');
  const [drivePath, setDrivePath] = useState('Todos');
  const [sourceId, setSourceId] = useState('Todos');
  const [availability, setAvailability] = useState('ativos');
  const [validationStatus, setValidationStatus] = useState('Todos');
  const [includeDuplicates, setIncludeDuplicates] = useState(false);

  // Smart search
  const [smartMatchIds, setSmartMatchIds] = useState<string[] | null>(null);
  const [smartExplanation, setSmartExplanation] = useState<string | null>(null);
  const [smartLoading, setSmartLoading] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    setSearchHistory(initialSearchHistory);
  }, [initialSearchHistory]);

  useEffect(() => {
    if (searchFocusTick > 0) {
      searchInputRef.current?.focus();
    }
  }, [searchFocusTick]);

  // Debounce search input (300ms) and record non-empty queries into search history
  useEffect(() => {
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedSearch(trimmed);
      if (trimmed.length >= 2) {
        setSearchHistory((prev) => {
          const next = [trimmed, ...prev.filter((q) => q.toLowerCase() !== trimmed.toLowerCase())].slice(0, 8);
          if (JSON.stringify(next) !== JSON.stringify(prev)) {
            void api.updatePreferences({ search_history: next }).catch(() => undefined);
          }
          return next;
        });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    api
      .getExerciseFilters()
      .then(setFiltersData)
      .catch(() => undefined);
  }, [refreshTick]);

  const loadExercises = useCallback(
    async (cursorArg: string | null = null, append = false) => {
      if (!append) {
        abortRef.current?.abort();
      }
      const controller = new AbortController();
      if (!append) {
        abortRef.current = controller;
        setLoading(true);
        setLoadError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        const res = await api.getExercises(
          {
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
            include_duplicates: includeDuplicates,
            favorites_only: favoritesOnly,
            sort: 'recent',
          },
          controller.signal,
          uid
        );

        if (controller.signal.aborted) return;
        setTotal(res.total);
        setNextCursor(res.nextCursor);
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Erro ao carregar exercícios.';
        setLoadError(msg);
        onNotify('error', msg);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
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
      includeDuplicates,
      favoritesOnly,
      smartMatchIds,
      uid,
      onNotify,
    ]
  );

  useEffect(() => {
    void loadExercises(null, false);
    return () => {
      abortRef.current?.abort();
    };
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

  const handleToggleViewMode = async (next: 'grid' | 'list') => {
    setViewMode(next);
    try {
      await api.updatePreferences({ library_view_mode: next });
    } catch {
      // Non-fatal
    }
  };

  const handleToggleFavorite = async (e: React.MouseEvent, ex: Exercise) => {
    e.stopPropagation();
    const nextFav = !ex.is_favorite;
    setItems((prev) =>
      prev
        .map((item) => (item.id === ex.id ? { ...item, is_favorite: nextFav } : item))
        .filter((item) => !(favoritesOnly && !item.is_favorite))
    );
    try {
      await api.setFavorite(ex.id, nextFav, uid);
      onNotify('success', nextFav ? `"${ex.name}" salvo nos favoritos.` : `"${ex.name}" removido dos favoritos.`);
    } catch (err) {
      setItems((prev) => prev.map((item) => (item.id === ex.id ? { ...item, is_favorite: !nextFav } : item)));
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar favorito.');
    }
  };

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

  const displayedItems = smartMatchIds ? items.filter((ex) => smartMatchIds.includes(ex.id)) : items;

  const activeFiltersCount = [
    category !== 'Todos',
    muscle !== 'Todos',
    equipment !== 'Todos',
    mediaType !== 'Todos',
    drivePath !== 'Todos',
    sourceId !== 'Todos',
    availability !== 'ativos',
    validationStatus !== 'Todos',
    includeDuplicates,
    favoritesOnly,
  ].filter(Boolean).length;

  const clearAllFilters = () => {
    setCategory('Todos');
    setMuscle('Todos');
    setEquipment('Todos');
    setMediaType('Todos');
    setDrivePath('Todos');
    setSourceId('Todos');
    setAvailability('ativos');
    setValidationStatus('Todos');
    setIncludeDuplicates(false);
    setFavoritesOnly(false);
  };

  return (
    <div className="space-y-4">
      {/* Sticky Search + Mode Toggle + View Toggle + Filter Trigger */}
      <div className="sticky top-[calc(3.5rem+var(--safe-top))] z-20 bg-slate-950/95 backdrop-blur-md py-2 -mx-1 px-1 space-y-2.5 border-b border-slate-900">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              value={searchInput}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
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
                  : 'Buscar por nome, músculo, equipamento ou categoria...'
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

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Normal | IA toggle */}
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
                Busca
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

            {/* Favorites Quick Filter */}
            <button
              type="button"
              onClick={() => setFavoritesOnly((v) => !v)}
              aria-pressed={favoritesOnly}
              aria-label="Filtrar favoritos"
              className={`min-h-11 px-3 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                favoritesOnly
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : 'bg-slate-900 text-slate-200 border-slate-800 active:bg-slate-800'
              }`}
            >
              <Heart className={`w-4 h-4 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
              <span className="hidden sm:inline">Favoritos</span>
            </button>

            {/* Grid / List View Switch */}
            <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5" role="group" aria-label="Modo de visualização">
              <button
                type="button"
                onClick={() => void handleToggleViewMode('grid')}
                aria-label="Visualização em grade"
                aria-pressed={viewMode === 'grid'}
                className={`min-h-10 min-w-10 grid place-items-center rounded-lg transition-colors ${
                  viewMode === 'grid' ? 'bg-slate-800 text-cyan-400' : 'text-slate-300'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleToggleViewMode('list')}
                aria-label="Visualização em lista"
                aria-pressed={viewMode === 'list'}
                className={`min-h-10 min-w-10 grid place-items-center rounded-lg transition-colors ${
                  viewMode === 'list' ? 'bg-slate-800 text-cyan-400' : 'text-slate-300'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>

            {/* Filters Bottom Sheet Trigger */}
            <button
              type="button"
              onClick={() => setShowFiltersSheet(true)}
              aria-label="Abrir filtros avançados"
              className={`min-h-11 px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 transition-colors ${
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

        {/* Search History Chips (shown when input focused or when history exists and query empty) */}
        {searchFocused && searchHistory.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <span className="inline-flex items-center gap-1 text-xs text-slate-400 shrink-0">
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Recentes:
            </span>
            {searchHistory.map((term) => (
              <button
                key={term}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setSearchInput(term);
                  setSearchFocused(false);
                }}
                className="min-h-9 px-3 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 whitespace-nowrap shrink-0 active:bg-slate-800"
              >
                {term}
              </button>
            ))}
          </div>
        )}

        {/* Horizontal scrollable category buttons */}
        <div className="flex items-center gap-2 overflow-x-auto snap-x no-scrollbar pb-1">
          {['Todos', ...EXERCISE_CATEGORIES].map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`snap-start shrink-0 min-h-11 px-3.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-colors ${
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
        <span className="tabular-nums">
          Mostrando <strong className="text-white">{displayedItems.length}</strong> de{' '}
          <strong className="text-white">{total}</strong>
        </span>
        {activeFiltersCount > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="min-h-11 px-2 text-cyan-400 font-medium underline"
          >
            Limpar filtros
          </button>
        )}
      </div>

      {/* Loading / Error / Empty / Grid or List */}
      {loading ? (
        <div
          className={
            viewMode === 'list'
              ? 'space-y-2.5'
              : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3'
          }
        >
          {Array.from({ length: 8 }).map((_, idx) =>
            viewMode === 'list' ? (
              <div key={idx} className="h-20 bg-slate-900 border border-slate-800 rounded-xl animate-pulse" />
            ) : (
              <div key={idx} className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden animate-pulse">
                <div className="aspect-video bg-slate-800" />
                <div className="p-3 space-y-2">
                  <div className="h-4 bg-slate-800 rounded w-3/4" />
                  <div className="h-3 bg-slate-800 rounded w-1/2" />
                </div>
              </div>
            )
          )}
        </div>
      ) : loadError && items.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm text-rose-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadExercises(null, false)}
            className="min-h-11 px-4 rounded-xl bg-cyan-600 text-sm font-semibold text-white inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            Tentar novamente
          </button>
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <Film className="w-10 h-10 text-slate-500 mx-auto" />
          <h3 className="text-base font-semibold text-white">Nenhum exercício encontrado</h3>
          <p className="text-sm text-slate-300 max-w-md mx-auto">
            {favoritesOnly
              ? 'Você ainda não marcou exercícios como favoritos.'
              : 'Tente ajustar os filtros ou o termo de busca.'}
          </p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl divide-y divide-slate-800/80 overflow-hidden">
          {displayedItems.map((ex) => {
            const durLabel = ex.media_type === 'video' ? formatDurationShort(ex.duration_ms) : '';
            return (
              <div
                key={ex.id}
                onClick={() => onSelectExercise(ex)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectExercise(ex);
                  }
                }}
                className="flex items-center gap-3 p-3 active:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <div className="relative w-20 sm:w-24 aspect-video rounded-lg overflow-hidden bg-slate-950 shrink-0">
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
                <div className="min-w-0 flex-1 space-y-0.5">
                  <h3 className="text-sm font-semibold text-white line-clamp-1">{ex.name}</h3>
                  <div className="text-xs text-slate-300 line-clamp-1">
                    {ex.primary_muscle} · {ex.equipment}
                  </div>
                  <div className="text-xs text-slate-400 line-clamp-1 tabular-nums">
                    {ex.category}
                    {durLabel ? ` · ${durLabel}` : ex.media_type === 'pdf' ? ' · PDF' : ex.media_type === 'image' ? ' · Imagem' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={ex.is_favorite ? `Remover ${ex.name} dos favoritos` : `Favoritar ${ex.name}`}
                  onClick={(e) => void handleToggleFavorite(e, ex)}
                  className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800 shrink-0"
                >
                  <Heart className={`w-5 h-5 ${ex.is_favorite ? 'fill-rose-500 text-rose-500' : ''}`} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {displayedItems.map((ex) => {
            const isLowConf =
              isAdmin &&
              (ex.identification_status === 'Identificado pela IA (baixa confiança)' ||
                (ex.ai_confidence > 0 && ex.ai_confidence < 0.6));
            const durLabel = ex.media_type === 'video' ? formatDurationShort(ex.duration_ms) : '';

            return (
              <div
                key={ex.id}
                onClick={() => onSelectExercise(ex)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectExercise(ex);
                  }
                }}
                className="text-left bg-slate-900 border border-slate-800 active:border-cyan-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-xl overflow-hidden transition-colors flex flex-col cursor-pointer"
              >
                <div className="relative aspect-video w-full bg-slate-950 overflow-hidden">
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

                  <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/85 text-xs font-medium text-slate-100 tabular-nums">
                    {ex.media_type === 'pdf' ? (
                      <FileText className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                    ) : ex.media_type === 'image' ? (
                      <ImageIcon className="w-3.5 h-3.5 text-purple-400" aria-hidden="true" />
                    ) : (
                      <Film className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    )}
                    {durLabel || (ex.media_type === 'pdf' ? 'PDF' : ex.media_type === 'image' ? 'Img' : 'Vídeo')}
                  </span>

                  <button
                    type="button"
                    aria-label={ex.is_favorite ? `Remover ${ex.name} dos favoritos` : `Favoritar ${ex.name}`}
                    onClick={(e) => void handleToggleFavorite(e, ex)}
                    className="absolute top-0 right-0 min-h-11 min-w-11 grid place-items-center text-white drop-shadow"
                  >
                    <Heart
                      className={`w-5 h-5 ${
                        ex.is_favorite ? 'fill-rose-500 text-rose-500' : 'text-white/85'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-3 flex-1 flex flex-col justify-between gap-1.5">
                  <h3 className="text-sm font-semibold text-white line-clamp-2 leading-snug">{ex.name}</h3>
                  <div className="text-xs text-slate-300 line-clamp-1">
                    {ex.category} · {ex.primary_muscle}
                  </div>
                  {isLowConf && (
                    <div className="inline-flex items-center gap-1 text-xs text-orange-300 font-medium">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Baixa confiança</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Incremental Pagination / Infinite Scroll */}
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
            aria-label="Filtros avançados"
            className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[85dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden pt-3">
              <div className="w-10 h-1.5 bg-slate-700 rounded-full mx-auto" />
            </div>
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
                <label className="block text-xs font-medium text-slate-300 mb-1">Subpasta</label>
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
                  <option value="Todos">Vídeos, Imagens e PDFs</option>
                  <option value="video">Somente Vídeos</option>
                  <option value="image">Somente Imagens</option>
                  <option value="pdf">Somente PDFs</option>
                </select>
              </div>

              {isAdmin && (
                <>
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

                  <div className="sm:col-span-2 pt-1">
                    <label className="min-h-11 inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeDuplicates}
                        onChange={(e) => setIncludeDuplicates(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-cyan-500"
                      />
                      Mostrar duplicadas
                    </label>
                  </div>
                </>
              )}
            </div>

            <footer
              className="grid grid-cols-2 gap-2 p-4 border-t border-slate-800"
              style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}
            >
              <button
                type="button"
                onClick={clearAllFilters}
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
