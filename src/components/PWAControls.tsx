import { useEffect, useState } from 'react';
import { CloudOff, Download, RefreshCw, Share, WifiOff, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  return isOnline;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl bg-cyan-600 active:bg-cyan-500 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        <Download className="w-4 h-4" aria-hidden="true" />
        <span>Instalar</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Como instalar no iPhone"
          className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 active:bg-slate-700"
        >
          <Download className="w-4 h-4 text-cyan-400" aria-hidden="true" />
          <span className="hidden sm:inline">Instalar App</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Instalar aplicativo no iPhone"
            className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
              style={{ paddingBottom: 'calc(1.25rem + var(--safe-bottom))' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Instalar no iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fechar"
                  className="min-h-11 min-w-11 grid place-items-center rounded-xl text-slate-300 active:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="text-sm text-slate-200 space-y-2 list-decimal list-inside">
                <li>
                  Toque no botão <Share className="w-4 h-4 inline text-cyan-400 mx-1" />{' '}
                  <strong>Compartilhar</strong> na barra do Safari.
                </li>
                <li>
                  Role para baixo e toque em <strong>Adicionar à Tela de Início</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-12 rounded-xl bg-cyan-600 text-sm font-semibold text-white active:bg-cyan-500"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function ServiceWorkerUpdateBanner() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;

    let cancelled = false;
    const attachReg = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && !cancelled) {
        setWaitingWorker(reg.waiting);
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller && !cancelled) {
            setWaitingWorker(installing);
          }
        });
      });
    };

    navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg) attachReg(reg);
    });

    const onControllerChange = () => {
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  if (!waitingWorker) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] md:bottom-4 right-4 z-40 flex items-center gap-3 rounded-xl bg-cyan-950 border border-cyan-500/40 px-3.5 py-2.5 text-xs text-cyan-100 shadow-xl"
    >
      <span className="font-medium">Nova versão disponível</span>
      <button
        type="button"
        onClick={() => waitingWorker.postMessage({ type: 'SKIP_WAITING' })}
        className="min-h-10 px-3 rounded-lg bg-cyan-600 text-white font-semibold active:bg-cyan-500 inline-flex items-center gap-1.5"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Atualizar
      </button>
    </div>
  );
}

export function OfflineIndicator({
  pendingCount = 0,
  onSyncPending,
}: {
  pendingCount?: number;
  onSyncPending?: () => void;
}) {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingCount === 0) return null;

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] md:bottom-4 left-4 right-4 sm:right-auto z-40 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-lg"
      >
        <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>
          Modo offline — dados salvos em cache
          {pendingCount > 0 ? ` (${pendingCount} pendente${pendingCount > 1 ? 's' : ''})` : ''}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] md:bottom-4 left-4 z-40 inline-flex items-center gap-2.5 rounded-xl bg-slate-900 border border-cyan-500/40 px-3.5 py-2 text-xs font-medium text-slate-100 shadow-lg"
    >
      <CloudOff className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
      <span className="tabular-nums">
        {pendingCount} alteração{pendingCount > 1 ? 'ões' : ''} pendente{pendingCount > 1 ? 's' : ''}
      </span>
      {onSyncPending && (
        <button
          type="button"
          onClick={onSyncPending}
          className="px-2.5 py-1 rounded-lg bg-cyan-600 text-white font-semibold active:bg-cyan-500"
        >
          Sincronizar
        </button>
      )}
    </div>
  );
}
