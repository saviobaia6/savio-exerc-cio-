/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Dumbbell,
  FolderSync,
  Info,
  Library,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, clearMediaSignatureCache } from './api';
import { googleSignIn, googleSignOut, initAuth } from './firebaseAuth';
import type { Exercise, LimitsInfo, MediaMode, ServiceAccountInfo, Source, Stats, ToastMessage, Workout } from './types';
import { BottomNav, type AppTab } from './components/BottomNav';
import { ExerciseModal } from './components/ExerciseModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';

const LibraryTab = lazy(() => import('./components/LibraryTab').then((m) => ({ default: m.LibraryTab })));
const SourcesTab = lazy(() => import('./components/SourcesTab').then((m) => ({ default: m.SourcesTab })));
const ValidationTab = lazy(() => import('./components/ValidationTab').then((m) => ({ default: m.ValidationTab })));
const WorkoutsTab = lazy(() => import('./components/WorkoutsTab').then((m) => ({ default: m.WorkoutsTab })));

const EMPTY_STATS: Stats = {
  totalExercises: 0,
  videoCount: 0,
  imageCount: 0,
  pendingIdentification: 0,
  lowConfidenceCount: 0,
  pendingValidation: 0,
  validatedCount: 0,
  connectedSources: 0,
  sourceCount: 0,
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('library');
  const [sources, setSources] = useState<Source[]>([]);
  const [serviceAccount, setServiceAccount] = useState<ServiceAccountInfo>({
    configured: false,
    mode: 'none',
    clientEmail: null,
  });
  const [mediaMode, setMediaMode] = useState<MediaMode>('proxy');
  const [limits, setLimits] = useState<LimitsInfo>({
    driveQuotaError: null,
    geminiQuotaError: null,
    pendingGeminiQuota: 0,
    lastBackupAt: null,
  });
  const [includeInactiveSources, setIncludeInactiveSources] = useState(false);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [workouts, setWorkouts] = useState<Workout[]>([]);

  const [selectedModal, setSelectedModal] = useState<{ exercise: Exercise; edit: boolean } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [syncingHeader, setSyncingHeader] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    return initAuth((u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        clearMediaSignatureCache();
      }
    });
  }, []);

  const loadCoreData = useCallback(async () => {
    if (!user) return;
    try {
      const [srcRes, statsRes, workoutsRes] = await Promise.all([
        api.getSources(includeInactiveSources),
        api.getStats(),
        api.getWorkouts(),
      ]);
      setSources(srcRes.sources);
      setServiceAccount(srcRes.serviceAccount);
      setMediaMode(srcRes.mediaMode || 'proxy');
      setLimits(srcRes.limits);
      setStats(statsRes);
      setWorkouts(workoutsRes);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao carregar dados do aplicativo.');
    }
  }, [user, includeInactiveSources, notify]);

  const refreshAll = useCallback(async () => {
    await loadCoreData();
    setRefreshTick((t) => t + 1);
  }, [loadCoreData]);

  useEffect(() => {
    if (user) {
      void loadCoreData();
    }
  }, [user, loadCoreData]);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await googleSignIn();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Falha ao entrar com Google.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await googleSignOut();
    clearMediaSignatureCache();
    setSources([]);
    setWorkouts([]);
    setStats(EMPTY_STATS);
  };

  const handleHeaderSync = async () => {
    if (!serviceAccount.configured) {
      setActiveTab('sources');
      notify('info', 'Configure GOOGLE_SERVICE_ACCOUNT_JSON_B64 ou GOOGLE_API_KEY no servidor');
      return;
    }
    setSyncingHeader(true);
    try {
      await api.startSync('all');
      notify('info', 'Sincronização das pastas iniciada em segundo plano.');
      setActiveTab('sources');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao iniciar sincronização.');
    } finally {
      setSyncingHeader(false);
    }
  };

  const handleSelectExerciseById = async (exerciseId: string) => {
    try {
      const page = await api.getExercises({ limit: 100, availability: 'Todos' });
      const found = page.items.find((e) => e.id === exerciseId);
      if (found) {
        setSelectedModal({ exercise: found, edit: false });
      } else {
        notify('info', 'Exercício não encontrado no catálogo ativo.');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao abrir exercício.');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-dvh bg-slate-950 flex items-center justify-center text-slate-200">
        <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-dvh bg-slate-950 flex flex-col items-center justify-center p-5 text-slate-100">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6 text-center shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 grid place-items-center mx-auto">
            <Dumbbell className="w-8 h-8 text-cyan-400" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-bold text-white">Biblioteca Inteligente de Exercícios</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Acesse o catálogo de movimentos, reproduza os vídeos direto no aplicativo e monte fichas de treino.
            </p>
          </div>

          <button
            type="button"
            disabled={signingIn}
            onClick={handleSignIn}
            className="w-full min-h-12 inline-flex items-center justify-center gap-3 rounded-full bg-white text-slate-900 font-semibold text-sm px-5 shadow active:bg-slate-200 disabled:opacity-60 transition-colors"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            {signingIn ? 'Entrando...' : 'Entrar com Google'}
          </button>

          <p className="text-xs text-slate-300">
            Autenticação segura para acesso ao catálogo. Nenhuma permissão de escrita no Drive é solicitada.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100 flex flex-col">
      {/* Toasts (top, aria-live="polite", zero alert()) */}
      <div
        aria-live="polite"
        className="fixed top-[calc(0.75rem+var(--safe-top))] inset-x-3 sm:left-auto sm:right-4 sm:w-96 z-50 space-y-2 pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-xs font-medium shadow-xl border ${
              t.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                : t.type === 'error'
                ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
                : 'bg-slate-900/95 border-cyan-500/50 text-slate-100'
            }`}
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              aria-label="Dispensar aviso"
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
              className="text-slate-300 active:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      {/* Compact Sticky Header */}
      <header
        className="sticky top-0 z-30 bg-slate-900/95 backdrop-blur border-b border-slate-800"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 min-h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 grid place-items-center shrink-0">
              <Dumbbell className="w-5 h-5 text-cyan-400" aria-hidden="true" />
            </div>
            <h1 className="font-bold text-sm sm:text-base text-white truncate">
              <span className="sm:hidden">Exercícios</span>
              <span className="hidden sm:inline">Biblioteca de Exercícios</span>
            </h1>
          </div>

          {/* Desktop Navigation Tabs (hidden on mobile; BottomNav handles mobile) */}
          <nav aria-label="Navegação principal" className="hidden md:flex items-center gap-1">
            {(
              [
                { id: 'library', label: 'Biblioteca', Icon: Library },
                { id: 'sources', label: 'Fontes', Icon: FolderSync },
                { id: 'validation', label: 'Validação', Icon: ShieldCheck },
                { id: 'workouts', label: 'Treinos', Icon: Dumbbell },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-11 px-3.5 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors ${
                    active ? 'bg-cyan-600 text-white' : 'text-slate-300 active:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{label}</span>
                  {id === 'validation' && stats.pendingValidation > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-bold">
                      {stats.pendingValidation}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Header Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label="Ir para busca"
              onClick={() => {
                setActiveTab('library');
                setSearchFocusTick((n) => n + 1);
              }}
              className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-200 active:bg-slate-800 md:hidden"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              disabled={syncingHeader}
              onClick={handleHeaderSync}
              className="min-h-11 px-3 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${syncingHeader ? 'animate-spin' : ''}`} />
              <span>Sincronizar</span>
            </button>

            <PWAInstallButton />

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sair da conta"
              title="Sair"
              className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Fluid Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-[calc(5rem+var(--safe-bottom))] md:pb-8">
        <Suspense
          fallback={
            <div className="py-16 flex justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            </div>
          }
        >
          {activeTab === 'library' && (
            <LibraryTab
              stats={stats}
              sources={sources}
              mediaMode={mediaMode}
              refreshTick={refreshTick}
              searchFocusTick={searchFocusTick}
              onSelectExercise={(exercise) => setSelectedModal({ exercise, edit: false })}
              onRefreshAll={refreshAll}
              onNotify={notify}
            />
          )}

          {activeTab === 'sources' && (
            <SourcesTab
              sources={sources}
              serviceAccount={serviceAccount}
              mediaMode={mediaMode}
              limits={limits}
              includeInactive={includeInactiveSources}
              onToggleIncludeInactive={setIncludeInactiveSources}
              onRefreshAll={refreshAll}
              onNotify={notify}
            />
          )}

          {activeTab === 'validation' && (
            <ValidationTab
              stats={stats}
              mediaMode={mediaMode}
              refreshTick={refreshTick}
              onSelectExercise={(exercise, openInEdit = false) =>
                setSelectedModal({ exercise, edit: openInEdit })
              }
              onRefreshAll={refreshAll}
              onNotify={notify}
            />
          )}

          {activeTab === 'workouts' && (
            <WorkoutsTab
              workouts={workouts}
              mediaMode={mediaMode}
              onRefreshAll={refreshAll}
              onSelectExerciseById={handleSelectExerciseById}
              onNotify={notify}
            />
          )}
        </Suspense>
      </main>

      {/* Mobile Bottom Navigation */}
      <BottomNav active={activeTab} onChange={setActiveTab} pending={stats.pendingValidation} />

      {/* Offline Indicator */}
      <OfflineIndicator />

      {/* Fullscreen Mobile / Centered Desktop Exercise Modal */}
      {selectedModal && (
        <ExerciseModal
          exercise={selectedModal.exercise}
          workouts={workouts}
          mediaMode={mediaMode}
          initialEdit={selectedModal.edit}
          onClose={() => setSelectedModal(null)}
          onUpdated={async () => {
            await refreshAll();
          }}
          onNotify={notify}
        />
      )}
    </div>
  );
}
