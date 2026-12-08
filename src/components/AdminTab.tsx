import { useCallback, useEffect, useState } from 'react';
import { FolderSync, Loader2, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { api } from '../api';
import type {
  AdminUserRecord,
  Exercise,
  LimitsInfo,
  MediaMode,
  ServiceAccountInfo,
  Source,
  Stats,
  UserRole,
} from '../types';
import { SourcesTab } from './SourcesTab';
import { ValidationTab } from './ValidationTab';

type AdminSection = 'sources' | 'validation' | 'users';

interface AdminTabProps {
  currentUid: string;
  stats: Stats;
  sources: Source[];
  serviceAccount: ServiceAccountInfo;
  mediaMode: MediaMode;
  limits: LimitsInfo;
  includeInactiveSources: boolean;
  refreshTick: number;
  onToggleIncludeInactiveSources: (val: boolean) => void;
  onSelectExercise: (exercise: Exercise, openInEdit?: boolean) => void;
  onRefreshAll: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function AdminTab({
  currentUid,
  stats,
  sources,
  serviceAccount,
  mediaMode,
  limits,
  includeInactiveSources,
  refreshTick,
  onToggleIncludeInactiveSources,
  onSelectExercise,
  onRefreshAll,
  onNotify,
}: AdminTabProps) {
  const [section, setSection] = useState<AdminSection>('sources');
  const [identifyingBatch, setIdentifyingBatch] = useState(false);

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [updatingRoleUid, setUpdatingRoleUid] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await api.getAdminUsers();
      setUsers(res.users);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao listar usuários.');
    } finally {
      setLoadingUsers(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (section === 'users') {
      void loadUsers();
    }
  }, [section, loadUsers]);

  const handleIdentifyBatch = async () => {
    setIdentifyingBatch(true);
    try {
      const res = await api.identifyBatch(undefined, 10);
      if (res.quotaExceeded) {
        onNotify('info', res.message || 'Limite diário do Gemini atingido. Tente novamente amanhã.');
      } else {
        onNotify('success', `Lote concluído: ${res.identified} identificados, ${res.lowConfidence} baixa confiança.`);
      }
      await onRefreshAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao identificar lote.');
    } finally {
      setIdentifyingBatch(false);
    }
  };

  const handleToggleRole = async (target: AdminUserRecord) => {
    const nextRole: UserRole = target.role === 'admin' ? 'student' : 'admin';
    setUpdatingRoleUid(target.uid);
    try {
      await api.updateUserRole(target.uid, nextRole);
      setUsers((prev) => prev.map((u) => (u.uid === target.uid ? { ...u, role: nextRole } : u)));
      onNotify(
        'success',
        `${target.display_name || target.email || target.uid} agora é ${nextRole === 'admin' ? 'Administrador' : 'Aluno'}.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao alterar perfil.');
    } finally {
      setUpdatingRoleUid(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Admin Sub-Navigation + AI Batch Quick Trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => setSection('sources')}
            className={`min-h-11 px-4 rounded-xl text-xs font-semibold border shrink-0 inline-flex items-center gap-1.5 ${
              section === 'sources'
                ? 'bg-cyan-600 border-cyan-500 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-200'
            }`}
          >
            <FolderSync className="w-4 h-4" />
            Fontes &amp; Backup
          </button>

          <button
            type="button"
            onClick={() => setSection('validation')}
            className={`min-h-11 px-4 rounded-xl text-xs font-semibold border shrink-0 inline-flex items-center gap-1.5 ${
              section === 'validation'
                ? 'bg-cyan-600 border-cyan-500 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Validação
            {stats.pendingValidation > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-bold tabular-nums">
                {stats.pendingValidation}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSection('users')}
            className={`min-h-11 px-4 rounded-xl text-xs font-semibold border shrink-0 inline-flex items-center gap-1.5 ${
              section === 'users'
                ? 'bg-cyan-600 border-cyan-500 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-200'
            }`}
          >
            <Users className="w-4 h-4" />
            Usuários
          </button>
        </div>

        {stats.pendingIdentification > 0 && (
          <button
            type="button"
            disabled={identifyingBatch}
            onClick={handleIdentifyBatch}
            className="min-h-11 px-4 rounded-xl bg-indigo-600 active:bg-indigo-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0 tabular-nums"
          >
            <Sparkles className={`w-4 h-4 ${identifyingBatch ? 'animate-spin' : ''}`} />
            {identifyingBatch ? 'Classificando...' : `Classificar lote IA (${stats.pendingIdentification})`}
          </button>
        )}
      </div>

      {section === 'sources' && (
        <SourcesTab
          sources={sources}
          serviceAccount={serviceAccount}
          mediaMode={mediaMode}
          limits={limits}
          includeInactive={includeInactiveSources}
          onToggleIncludeInactive={onToggleIncludeInactiveSources}
          onRefreshAll={onRefreshAll}
          onNotify={onNotify}
        />
      )}

      {section === 'validation' && (
        <ValidationTab
          stats={stats}
          mediaMode={mediaMode}
          driveMode={serviceAccount.mode}
          refreshTick={refreshTick}
          onSelectExercise={onSelectExercise}
          onRefreshAll={onRefreshAll}
          onNotify={onNotify}
        />
      )}

      {section === 'users' && (
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white">Contas e Perfis (RBAC)</h3>
              <p className="text-xs text-slate-300">
                Defina quem tem acesso administrativo para sincronizar pastas, validar catálogo e gerenciar usuários.
              </p>
            </div>
            <button
              type="button"
              onClick={loadUsers}
              className="min-h-11 px-3 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200"
            >
              Atualizar
            </button>
          </div>

          {loadingUsers ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
            </div>
          ) : users.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-300">Nenhum usuário registrado ainda.</div>
          ) : (
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
              {users.map((u) => {
                const isSelf = u.uid === currentUid;
                const isAdm = u.role === 'admin';
                return (
                  <div
                    key={u.uid}
                    className="bg-slate-950/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {u.display_name || u.email || u.uid}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-xs font-semibold ${
                            isAdm
                              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {isAdm ? 'Administrador' : 'Aluno'}
                        </span>
                        {isSelf && <span className="text-xs text-slate-400">(você)</span>}
                      </div>
                      <div className="text-xs text-slate-300 truncate">
                        {u.email || u.uid}
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">
                          {u.workouts_count} fichas · {u.sessions_count} treinos concluídos
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={updatingRoleUid === u.uid}
                      onClick={() => handleToggleRole(u)}
                      className="min-h-11 px-3.5 rounded-xl bg-slate-800 active:bg-slate-700 text-xs font-semibold text-white disabled:opacity-50 shrink-0"
                    >
                      {updatingRoleUid === u.uid
                        ? 'Salvando...'
                        : isAdm
                        ? 'Rebaixar para Aluno'
                        : 'Promover a Admin'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
