import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderPlus,
  FolderSync,
  Gauge,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import type { DriveStatusResponse, LimitsInfo, MediaMode, ServiceAccountInfo, Source, SyncRun } from '../types';

interface SourcesTabProps {
  sources: Source[];
  serviceAccount: ServiceAccountInfo;
  mediaMode: MediaMode;
  limits: LimitsInfo;
  includeInactive: boolean;
  onToggleIncludeInactive: (val: boolean) => void;
  onRefreshAll: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatDateBr(iso?: string | null): string {
  if (!iso) return 'Nunca';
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
  mediaMode,
  limits,
  includeInactive,
  onToggleIncludeInactive,
  onRefreshAll,
  onNotify,
}: SourcesTabProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [activeRuns, setActiveRuns] = useState<Record<string, SyncRun>>({});
  const [driveStatus, setDriveStatus] = useState<DriveStatusResponse | null>(null);
  const pollersRef = useRef<Record<string, ReturnType<typeof setInterval>>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    api
      .getDriveStatus()
      .then((res) => {
        if (mounted) setDriveStatus(res);
      })
      .catch(() => {
        // Fallback to props from /api/sources
      });
    const pollers = pollersRef.current;
    return () => {
      mounted = false;
      Object.values(pollers).forEach(clearInterval);
    };
  }, [serviceAccount.mode, serviceAccount.configured]);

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

  const handleExportBackup = async () => {
    setExporting(true);
    try {
      const data = await api.exportBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `biblioteca-exercicios-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      onNotify('success', 'Backup JSON exportado com sucesso.');
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao exportar backup.');
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await api.importBackup(parsed);
      onNotify(
        'success',
        `Backup restaurado: ${res.exercisesUpdated} validações/edições e ${res.workoutsRestored} fichas.`
      );
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Arquivo de backup inválido.');
    } finally {
      setImporting(false);
    }
  };

  const activeMethod = driveStatus?.method ?? (serviceAccount.mode === 'none' ? 'unconfigured' : serviceAccount.mode);
  const isDriveAuthenticated = driveStatus ? driveStatus.authenticated : serviceAccount.configured;
  const activeClientEmail = driveStatus?.clientEmail ?? serviceAccount.clientEmail;
  const activeModeLabel =
    activeMethod === 'service_account'
      ? 'Conta de serviço'
      : activeMethod === 'api_key'
      ? 'Chave de API'
      : 'Não configurado';

  return (
    <div className="space-y-5">
      {/* Drive Status & Auth Instructions Banner */}
      <div
        className={`rounded-2xl border p-4 sm:p-5 ${
          isDriveAuthenticated
            ? 'bg-emerald-950/25 border-emerald-500/30'
            : 'bg-amber-950/25 border-amber-500/30'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {isDriveAuthenticated ? (
              <ShieldCheck className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {!isDriveAuthenticated
                    ? 'Credencial do Google Drive precisa de ajuste'
                    : activeMethod === 'service_account'
                    ? 'Acesso Centralizado via Conta de Serviço'
                    : 'Acesso via Chave de API do Google Drive (Somente Leitura)'}
                </h3>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-slate-950 border border-slate-700 text-xs font-medium text-cyan-300">
                  Modo ativo: <strong className="ml-1 text-white">{activeModeLabel}</strong>
                </span>
              </div>

              {isDriveAuthenticated && activeMethod === 'service_account' ? (
                <p className="text-xs text-slate-200 leading-relaxed">
                  Os usuários visualizam tudo dentro do aplicativo. Para autorizar uma pasta privada, compartilhe-a no Drive
                  como <strong>Leitor</strong> com o e-mail abaixo:
                </p>
              ) : isDriveAuthenticated && activeMethod === 'api_key' ? (
                <p className="text-xs text-slate-200 leading-relaxed">
                  Usando <code className="bg-slate-900 px-1.5 py-0.5 rounded">GOOGLE_API_KEY</code> no servidor. As
                  pastas e mídias precisam estar compartilhadas no Drive como{' '}
                  <strong>Qualquer pessoa com o link (Leitor)</strong>.
                </p>
              ) : (
                <div className="space-y-2 text-xs text-amber-100 leading-relaxed">
                  <p>
                    {driveStatus?.message ||
                      'Configure GOOGLE_API_KEY ou GOOGLE_SERVICE_ACCOUNT_JSON_B64 no servidor para habilitar a leitura e sincronização de pastas.'}
                  </p>
                  <ul className="space-y-1.5 bg-slate-950/70 border border-amber-500/25 rounded-xl p-3 text-slate-200">
                    <li>
                      <strong className="text-white">Opção 1 — Pastas públicas (GOOGLE_API_KEY):</strong> crie uma chave
                      restrita à Google Drive API, configure{' '}
                      <code className="bg-slate-900 px-1 py-0.5 rounded">GOOGLE_API_KEY</code> nos segredos do servidor
                      e deixe a pasta no Drive como <em>Qualquer pessoa com o link (Leitor)</em>.
                    </li>
                    <li>
                      <strong className="text-white">Opção 2 — Pastas privadas (GOOGLE_SERVICE_ACCOUNT_JSON_B64):</strong>{' '}
                      codifique o JSON da conta de serviço em Base64 (<code className="bg-slate-900 px-1 py-0.5 rounded">base64 -w0 chave.json</code>)
                      e compartilhe a pasta no Drive com o <code className="bg-slate-900 px-1 py-0.5 rounded">client_email</code>{' '}
                      da conta como <em>Leitor</em>.
                    </li>
                  </ul>
                </div>
              )}

              {activeMethod === 'service_account' && activeClientEmail && (
                <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 max-w-full">
                  <code className="text-xs text-cyan-300 truncate select-all">{activeClientEmail}</code>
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
            disabled={!isDriveAuthenticated}
            className="min-h-11 inline-flex items-center justify-center gap-2 px-4 rounded-xl text-xs font-semibold bg-cyan-600 active:bg-cyan-500 text-white disabled:opacity-40 transition-colors shrink-0"
          >
            <FolderSync className="w-4 h-4" />
            Sincronizar fontes ativas
          </button>
        </div>
      </div>

      {/* Painel de Limites & Backup (Custo Zero) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-5 h-5 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Painel de Limites e Custo Zero</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-slate-200 w-fit">
              Drive: <strong className="text-white">{activeModeLabel}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs font-medium text-cyan-300 w-fit">
              MEDIA_MODE: <strong className="uppercase">{mediaMode}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1">
            <div className="text-slate-300">Fila / Cota Gemini</div>
            <div className="text-sm font-semibold text-white">
              {limits.pendingGeminiQuota} aguardando identificação
            </div>
            <div className={limits.geminiQuotaError ? 'text-amber-300' : 'text-emerald-400'}>
              {limits.geminiQuotaError ? limits.geminiQuotaError.value : 'Sem erro de cota recente'}
            </div>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1">
            <div className="text-slate-300">Limites Google Drive</div>
            <div className="text-sm font-semibold text-white">
              {mediaMode === 'embed'
                ? 'Modo Embed (0 bytes no servidor)'
                : mediaMode === 'auto'
                ? 'Auto (Embed público / Proxy privado)'
                : 'Proxy com cache LRU local'}
            </div>
            <div className={limits.driveQuotaError ? 'text-rose-300' : 'text-emerald-400'}>
              {limits.driveQuotaError ? limits.driveQuotaError.value : 'Sem erro de cota recente'}
            </div>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-slate-300">
              <Database className="w-3.5 h-3.5 text-cyan-400" />
              <span>Backup de Validações e Treinos</span>
            </div>
            <div className="text-slate-200">Automático: {formatDateBr(limits.lastBackupAt)}</div>
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                disabled={exporting}
                onClick={handleExportBackup}
                className="min-h-11 px-3 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Exportar JSON
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-11 px-3 rounded-xl bg-cyan-600/20 border border-cyan-500/40 active:bg-cyan-600/30 text-xs font-semibold text-cyan-200 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Importar backup
              </button>
            </div>
          </div>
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
                    disabled={isRunning || !isDriveAuthenticated}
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
                    Pastas lidas: <strong className="text-cyan-300">{run.folders_read ?? 0}</strong> • Arquivos
                    encontrados: <strong>{run.total}</strong> • Novos:{' '}
                    <strong className="text-emerald-400">{run.novos}</strong> • Alterados:{' '}
                    <strong className="text-cyan-400">{run.alterados}</strong> • Removidos:{' '}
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
