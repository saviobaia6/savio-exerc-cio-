import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderPlus,
  FolderSync,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';
import type { ServiceAccountInfo, Source, SyncRun } from '../types';

interface SourcesTabProps {
  sources: Source[];
  serviceAccount: ServiceAccountInfo;
  includeInactive: boolean;
  onToggleIncludeInactive: (val: boolean) => void;
  onRefreshAll: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatDateBr(iso?: string | null): string {
  if (!iso) return 'Nunca sincronizado';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function SourcesTab({
  sources,
  serviceAccount,
  includeInactive,
  onToggleIncludeInactive,
  onRefreshAll,
  onNotify,
}: SourcesTabProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [activeRuns, setActiveRuns] = useState<Record<string, SyncRun>>({});
  const pollersRef = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  useEffect(() => {
    const pollers = pollersRef.current;
    return () => {
      Object.values(pollers).forEach(clearInterval);
    };
  }, []);

  const pollRun = (sourceId: string, runId: string) => {
    if (pollersRef.current[runId]) {
      clearInterval(pollersRef.current[runId]);
    }

    const check = async () => {
      try {
        const run = await api.getSyncRun(runId);
        setActiveRuns((prev) => ({ ...prev, [sourceId]: run }));

        if (run.status !== 'executando') {
          clearInterval(pollersRef.current[runId]);
          delete pollersRef.current[runId];

          if (run.status === 'concluido') {
            onNotify(
              'success',
              `Sincronização concluída: ${run.total} encontrados (${run.novos} novos, ${run.alterados} alterados, ${run.removidos} removidos).`
            );
          } else {
            onNotify('error', run.error || 'Erro durante a sincronização.');
          }
          await onRefreshAll();
        }
      } catch {
        clearInterval(pollersRef.current[runId]);
        delete pollersRef.current[runId];
      }
    };

    void check();
    pollersRef.current[runId] = setInterval(check, 2000);
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) {
      onNotify('error', 'Informe o nome e o link ou ID da pasta do Google Drive.');
      return;
    }
    setAdding(true);
    try {
      const res = await api.createSource(name.trim(), url.trim());
      if (res.status === 'Conectado') {
        onNotify('success', res.message);
      } else {
        onNotify('info', res.message);
      }
      setName('');
      setUrl('');
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao cadastrar pasta.');
    } finally {
      setAdding(false);
    }
  };

  const handleTestAccess = async (sourceId: string) => {
    setTestingId(sourceId);
    try {
      const res = await api.testSourceAccess(sourceId);
      onNotify('success', res.message);
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Sem acesso à pasta.');
      await onRefreshAll();
    } finally {
      setTestingId(null);
    }
  };

  const handleSync = async (sourceId: string) => {
    try {
      const res = await api.startSync(sourceId);
      onNotify('info', 'Sincronização iniciada em segundo plano.');
      if (sourceId === 'all') {
        const activeSources = sources.filter((s) => s.active === 1);
        res.runIds.forEach((runId, idx) => {
          const targetSourceId = activeSources[idx]?.id ?? runId;
          pollRun(targetSourceId, runId);
        });
      } else if (res.runIds[0]) {
        pollRun(sourceId, res.runIds[0]);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Não foi possível iniciar a sincronização.');
    }
  };

  const copyServiceEmail = async () => {
    if (!serviceAccount.clientEmail) return;
    try {
      await navigator.clipboard.writeText(serviceAccount.clientEmail);
      onNotify('success', 'E-mail da conta de serviço copiado!');
    } catch {
      onNotify('info', serviceAccount.clientEmail);
    }
  };

  return (
    <div className="space-y-5">
      {/* Service Account Status Banner */}
      <div
        className={`rounded-2xl border p-4 sm:p-5 ${
          serviceAccount.configured
            ? 'bg-emerald-950/25 border-emerald-500/30'
            : 'bg-amber-950/25 border-amber-500/30'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            {serviceAccount.configured ? (
              <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white">
                {serviceAccount.configured
                  ? 'Acesso Centralizado via Conta de Serviço'
                  : 'Conta de Serviço do Google Drive não configurada'}
              </h3>
              {serviceAccount.configured ? (
                <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                  Os usuários visualizam tudo dentro do aplicativo. Para autorizar uma pasta, compartilhe-a no Drive como{' '}
                  <strong>Leitor</strong> com o e-mail abaixo:
                </p>
              ) : (
                <p className="text-xs text-amber-200 mt-1 leading-relaxed">
                  Configure <code className="bg-slate-900 px-1.5 py-0.5 rounded">GOOGLE_SERVICE_ACCOUNT_JSON_B64</code> no
                  servidor para habilitar a leitura e sincronização de pastas.
                </p>
              )}

              {serviceAccount.clientEmail && (
                <div className="mt-2.5 flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 max-w-full">
                  <code className="text-xs text-cyan-300 truncate select-all">{serviceAccount.clientEmail}</code>
                  <button
                    type="button"
                    onClick={copyServiceEmail}
                    aria-label="Copiar e-mail da conta de serviço"
                    className="min-h-11 min-w-11 grid place-items-center text-slate-300 active:text-white shrink-0"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleSync('all')}
            disabled={!serviceAccount.configured}
            className="min-h-11 inline-flex items-center justify-center gap-2 px-4 rounded-xl text-xs font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-40 transition-colors shrink-0"
          >
            <FolderSync className="w-4 h-4" />
            Sincronizar fontes ativas
          </button>
        </div>
      </div>

      {/* Add new source */}
      <form
        onSubmit={handleAddSource}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <FolderPlus className="w-4 h-4 text-cyan-400" />
          Cadastrar Nova Pasta do Google Drive
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome da fonte (ex: Treinos Funcionais)"
            className="sm:col-span-4 min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
          />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="URL compartilhada ou ID da pasta do Drive"
            className="sm:col-span-6 min-h-11 bg-slate-950 border border-slate-800 rounded-xl px-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={adding}
            className="sm:col-span-2 min-h-11 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl text-sm font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-50"
          >
            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Adicionar'}
          </button>
        </div>
      </form>

      {/* Sources Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="text-sm font-semibold text-white">Fontes Cadastradas</h3>
        <label className="min-h-11 inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => onToggleIncludeInactive(e.target.checked)}
            className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-cyan-500"
          />
          Mostrar pastas legadas inativas
        </label>
      </div>

      {/* Sources List */}
      <div className="space-y-3">
        {sources.map((src) => {
          const run = activeRuns[src.id];
          const isRunning = run?.status === 'executando';
          const isOk = src.status === 'Conectado' || src.status === 'Sincronizado';

          return (
            <div
              key={src.id}
              className={`bg-slate-900 border rounded-2xl p-4 sm:p-5 space-y-3 ${
                src.active === 0 ? 'border-slate-800/50 opacity-75' : 'border-slate-800'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-semibold text-white">{src.name}</h4>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-medium border ${
                        isOk
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : src.status === 'Sem permissão' || src.status === 'Erro de acesso'
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {isOk ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                      {src.status}
                    </span>
                    {src.active === 0 && (
                      <span className="px-2 py-0.5 rounded text-xs bg-slate-800 text-slate-300">
                        Legado (inativa)
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
                    <span>ID: <code className="text-slate-200">{src.folder_id}</code></span>
                    <span>•</span>
                    <span>{src.file_count} mídias</span>
                    <span>•</span>
                    <span>{formatDateBr(src.last_synced_at)}</span>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 min-h-11 text-cyan-400 underline"
                    >
                      Administrar pasta <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={testingId === src.id}
                    onClick={() => handleTestAccess(src.id)}
                    className="min-h-11 inline-flex items-center gap-1.5 px-3.5 rounded-xl text-xs font-semibold bg-slate-800 active:bg-slate-700 text-slate-100 disabled:opacity-50"
                  >
                    {testingId === src.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4" />
                    )}
                    Testar acesso
                  </button>

                  <button
                    type="button"
                    disabled={isRunning || !serviceAccount.configured}
                    onClick={() => handleSync(src.id)}
                    className="min-h-11 inline-flex items-center gap-1.5 px-4 rounded-xl text-xs font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-40"
                  >
                    {isRunning ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FolderSync className="w-4 h-4" />
                    )}
                    {isRunning ? 'Sincronizando...' : 'Sincronizar'}
                  </button>
                </div>
              </div>

              {src.last_error && (
                <div className="bg-rose-950/40 border border-rose-500/30 rounded-xl px-3.5 py-2.5 text-xs text-rose-200">
                  {src.last_error}
                </div>
              )}

              {run && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Execução: <strong className="text-white">{run.status}</strong>
                  </span>
                  <span>
                    Total: <strong>{run.total}</strong> • Novos: <strong className="text-emerald-400">{run.novos}</strong> •
                    Alterados: <strong className="text-cyan-400">{run.alterados}</strong> • Removidos:{' '}
                    <strong className="text-amber-400">{run.removidos}</strong>
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
