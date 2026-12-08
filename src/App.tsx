/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Dumbbell,
  Home,
  Info,
  Library,
  Loader2,
  LogOut,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ApiError, api, clearMediaSignatureCache, replayPendingMutations } from './api';
import { googleSignIn, googleSignOut, initAuth } from './firebaseAuth';
import { clearUserOfflineData, getOfflineQueue } from './offline/syncQueue';
import type {
  AppTab,
  Exercise,
  LimitsInfo,
  ServiceAccountInfo,
  Source,
  Stats,
  ToastMessage,
  UserProfile,
  Workout,
  WorkoutSession,
} from './types';
import { BottomNav } from './components/BottomNav';
import { ExerciseModal } from './components/ExerciseModal';
import { OfflineIndicator, PWAInstallButton, ServiceWorkerUpdateBanner } from './components/PWAControls';
import { WorkoutExecutionView } from './components/WorkoutExecutionView';

const HomeTab = lazy(() => import('./components/HomeTab').then((m) => ({ default: m.HomeTab })));
const LibraryTab = lazy(() => import('./components/LibraryTab').then((m) => ({ default: m.LibraryTab })));
const WorkoutsTab = lazy(() => import('./components/WorkoutsTab').then((m) => ({ default: m.WorkoutsTab })));
const ProgressTab = lazy(() => import('./components/ProgressTab').then((m) => ({ default: m.ProgressTab })));
const AdminTab = lazy(() => import('./components/AdminTab').then((m) => ({ default: m.AdminTab })));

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

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [sources, setSources] = useState<Source[]>([]);
  const [serviceAccount, setServiceAccount] = useState<ServiceAccountInfo>({
    configured: false,
    mode: 'none',
    clientEmail: null,
  });
  const [limits, setLimits] = useState<LimitsInfo>({
    driveQuotaError: null,
    geminiQuotaError: null,
    pendingGeminiQuota: 0,
    lastBackupAt: null,
  });
  const [includeInactiveSources, setIncludeInactiveSources] = useState(false);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [activeSession, setActiveSession] = useState<WorkoutSession | null>(null);
  const [executionOpen, setExecutionOpen] = useState(false);

  const [selectedModal, setSelectedModal] = useState<{ exercise: Exercise; edit: boolean } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const lastUidRef = useRef<string | null>(null);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshOfflineBadge = useCallback((uid?: string) => {
    if (!uid) {
      setPendingOfflineCount(0);
      return;
    }
    setPendingOfflineCount(getOfflineQueue(uid).length);
  }, []);

  useEffect(() => {
    return initAuth((u) => {
      const nextUid = u?.uid ?? null;
      if (lastUidRef.current && lastUidRef.current !== nextUid) {
        // Reset user-scoped state cleanly on account switch or logout
        clearMediaSignatureCache();
        setProfile(null);
        setSources([]);
        setWorkouts([]);
        setActiveSession(null);
        setExecutionOpen(false);
        setSelectedModal(null);
        setStats(EMPTY_STATS);
        setActiveTab('home');
      }
      lastUidRef.current = nextUid;
      setUser(u);
      setAuthReady(true);
      refreshOfflineBadge(nextUid ?? undefined);
    });
  }, [refreshOfflineBadge]);

  const loadCoreData = useCallback(async () => {
    if (!user) return;
    try {
      const me = await api.getMe();
      setProfile(me);
      setServiceAccount((prev) => ({
        ...prev,
        mode: me.driveMode,
        configured: me.driveMode !== 'none',
      }));

      const [statsRes, workoutsRes, activeRes] = await Promise.all([
        api.getStats().catch(() => EMPTY_STATS),
        api.getWorkouts(user.uid),
        api.getActiveSession(user.uid),
      ]);

      setStats(statsRes);
      setWorkouts(workoutsRes);
      setActiveSession(activeRes.session);

      if (me.isAdmin) {
        const srcRes = await api.getSources(includeInactiveSources);
        setSources(srcRes.sources);
        setServiceAccount(srcRes.serviceAccount);
        setLimits(srcRes.limits);
      } else {
        setSources([]);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao carregar dados do aplicativo.');
    } finally {
      refreshOfflineBadge(user.uid);
    }
  }, [user, includeInactiveSources, notify, refreshOfflineBadge]);

  const refreshAll = useCallback(async () => {
    await loadCoreData();
    setRefreshTick((t) => t + 1);
  }, [loadCoreData]);

  const handleSyncOfflineQueue = useCallback(
    async (silent = false) => {
      if (!user) return;
      const result = await replayPendingMutations(user.uid);
      refreshOfflineBadge(user.uid);
      if (result.synced > 0) {
        notify('success', `${result.synced} alteração(ões) offline sincronizada(s).`);
        await refreshAll();
      } else if (result.conflicts > 0 && !silent) {
        notify('info', 'Algumas ações offline antigas foram descartadas por conflito.');
      }
    },
    [user, notify, refreshAll, refreshOfflineBadge]
  );

  useEffect(() => {
    if (!user) return;
    void loadCoreData().then(() => {
      if (navigator.onLine && getOfflineQueue(user.uid).length > 0) {
        void handleSyncOfflineQueue(true);
      }
    });
  }, [user, loadCoreData, handleSyncOfflineQueue]);

  useEffect(() => {
    if (!user) return undefined;
    const onOnline = () => {
      void handleSyncOfflineQueue(false);
    };
    const onOffline = () => {
      refreshOfflineBadge(user.uid);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [user, handleSyncOfflineQueue, refreshOfflineBadge]);

  // Prevent non-admins from lingering on admin route
  useEffect(() => {
    if (profile && !profile.isAdmin && activeTab === 'admin') {
      setActiveTab('home');
    }
  }, [profile, activeTab]);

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
    const uid = user?.uid;
    await googleSignOut();
    if (uid) {
      clearUserOfflineData(uid);
    }
    clearMediaSignatureCache();
    setProfile(null);
    setSources([]);
    setWorkouts([]);
    setActiveSession(null);
    setExecutionOpen(false);
    setStats(EMPTY_STATS);
    setPendingOfflineCount(0);
  };

  const handleSelectExerciseById = async (exerciseId: string) => {
    if (!user) return;
    try {
      const found = await api.getExerciseById(exerciseId, true, user.uid);
      setSelectedModal({ exercise: found, edit: false });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao abrir exercício.');
    }
  };

  const handleStartSession = async (workoutId: string, forceNew = false) => {
    if (!user) return;
    try {
      const res = await api.startWorkoutSession(workoutId, forceNew);
      setActiveSession(res.session);
      setExecutionOpen(true);
      setActiveTab('workouts');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const active = await api.getActiveSession(user.uid);
        setActiveSession(active.session);
        setActiveTab('workouts');
        notify('info', 'Você já possui um treino aberto. Retome ou descarte na aba Treinos.');
        return;
      }
      notify('error', err instanceof Error ? err.message : 'Não foi possível iniciar o treino.');
    }
  };

  const handleResumeSession = () => {
    if (activeSession) {
      setExecutionOpen(true);
    }
  };

  const handleAbandonActiveSession = async () => {
    if (!user || !activeSession) return;
    try {
      await api.updateWorkoutSession(
        activeSession.id,
        { status: 'abandoned', rest_ends_at: null, rest_paused_remaining_seconds: null },
        user.uid
      );
      setActiveSession(null);
      setExecutionOpen(false);
      notify('info', 'Sessão encerrada e registrada no histórico.');
      await refreshAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao descartar sessão.');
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
              Acesse o catálogo de movimentos, reproduza os vídeos direto no aplicativo, execute treinos com
              cronômetro de descanso e acompanhe sua evolução.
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
            Autenticação segura por conta. Seus treinos, favoritos e histórico ficam isolados no seu perfil.
          </p>
        </div>
      </div>
    );
  }

  const isAdmin = Boolean(profile?.isAdmin);
  const mediaMode = profile?.mediaMode ?? 'auto';
  const driveMode = profile?.driveMode ?? serviceAccount.mode;

  const navItems: Array<{ id: AppTab; label: string; Icon: typeof Home }> = [
    { id: 'home', label: 'Início', Icon: Home },
    { id: 'library', label: 'Biblioteca', Icon: Library },
    { id: 'workouts', label: 'Treinos', Icon: Dumbbell },
    { id: 'progress', label: 'Progresso', Icon: BarChart3 },
    ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin', Icon: ShieldCheck }] : []),
  ];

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
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 grid place-items-center shrink-0">
              <Dumbbell className="w-5 h-5 text-cyan-400" aria-hidden="true" />
            </div>
            <h1 className="font-bold text-sm sm:text-base text-white truncate">
              <span className="sm:hidden">Exercícios</span>
              <span className="hidden sm:inline">Biblioteca de Exercícios</span>
            </h1>
          </button>

          {/* Desktop Navigation Tabs (hidden on mobile; BottomNav handles mobile) */}
          <nav aria-label="Navegação principal" className="hidden md:flex items-center gap-1">
            {navItems.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-11 px-3.5 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                    active ? 'bg-cyan-600 text-white' : 'text-slate-300 active:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{label}</span>
                  {id === 'admin' && stats.pendingValidation > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-bold tabular-nums">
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
              aria-label="Ir para busca na biblioteca"
              onClick={() => {
                setActiveTab('library');
                setSearchFocusTick((n) => n + 1);
              }}
              className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-200 active:bg-slate-800 md:hidden"
            >
              <Search className="w-5 h-5" />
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
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 pt-4 pb-[calc(5.25rem+var(--safe-bottom))] md:pb-8">
        <Suspense
          fallback={
            <div className="py-16 flex justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            </div>
          }
        >
          {activeTab === 'home' && !profile && (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            </div>
          )}

          {activeTab === 'home' && profile && (
            <HomeTab
              profile={profile}
              mediaMode={mediaMode}
              driveMode={driveMode}
              refreshTick={refreshTick}
              onNavigate={setActiveTab}
              onSelectExercise={(exercise) => setSelectedModal({ exercise, edit: false })}
              onStartWorkout={(workoutId) => handleStartSession(workoutId, false)}
              onResumeActiveSession={handleResumeSession}
            />
          )}

          {activeTab === 'library' && (
            <LibraryTab
              uid={user.uid}
              isAdmin={isAdmin}
              stats={stats}
              sources={sources}
              mediaMode={mediaMode}
              driveMode={driveMode}
              initialViewMode={profile?.preferences.library_view_mode}
              initialSearchHistory={profile?.preferences.search_history}
              refreshTick={refreshTick}
              searchFocusTick={searchFocusTick}
              onSelectExercise={(exercise) => setSelectedModal({ exercise, edit: false })}
              onNotify={notify}
            />
          )}

          {activeTab === 'workouts' && (
            <WorkoutsTab
              uid={user.uid}
              workouts={workouts}
              activeSession={activeSession}
              mediaMode={mediaMode}
              driveMode={driveMode}
              onStartSession={handleStartSession}
              onResumeSession={handleResumeSession}
              onAbandonActiveSession={handleAbandonActiveSession}
              onRefreshAll={refreshAll}
              onSelectExerciseById={handleSelectExerciseById}
              onNotify={notify}
            />
          )}

          {activeTab === 'progress' && (
            <ProgressTab refreshTick={refreshTick} onNotify={notify} />
          )}

          {activeTab === 'admin' && isAdmin && (
            <AdminTab
              currentUid={user.uid}
              stats={stats}
              sources={sources}
              serviceAccount={serviceAccount}
              mediaMode={mediaMode}
              limits={limits}
              includeInactiveSources={includeInactiveSources}
              refreshTick={refreshTick}
              onToggleIncludeInactiveSources={setIncludeInactiveSources}
              onSelectExercise={(exercise, openInEdit = false) =>
                setSelectedModal({ exercise, edit: openInEdit })
              }
              onRefreshAll={refreshAll}
              onNotify={notify}
            />
          )}
        </Suspense>
      </main>

      {/* Mobile Bottom Navigation */}
      <BottomNav
        active={activeTab}
        onChange={setActiveTab}
        isAdmin={isAdmin}
        pendingValidation={stats.pendingValidation}
      />

      {/* PWA Update Banner & Offline Status / Pending Queue Indicator */}
      <ServiceWorkerUpdateBanner />
      <OfflineIndicator
        pendingCount={pendingOfflineCount}
        onSyncPending={() => void handleSyncOfflineQueue(false)}
      />

      {/* Fullscreen Workout Execution Player */}
      {executionOpen && activeSession && (
        <WorkoutExecutionView
          session={activeSession}
          uid={user.uid}
          mediaMode={mediaMode}
          driveMode={driveMode}
          vibrationEnabled={profile?.preferences.vibration_enabled ?? true}
          onSessionChange={(next) => setActiveSession(next)}
          onCloseToWorkouts={() => {
            setExecutionOpen(false);
            void refreshAll();
          }}
          onFinishSuccess={refreshAll}
          onNotify={notify}
        />
      )}

      {/* Fullscreen Mobile / Centered Desktop Exercise Modal */}
      {selectedModal && (
        <ExerciseModal
          exercise={selectedModal.exercise}
          uid={user.uid}
          isAdmin={isAdmin}
          workouts={workouts}
          mediaMode={mediaMode}
          driveMode={driveMode}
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
