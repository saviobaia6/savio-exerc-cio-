import { BarChart3, Dumbbell, Home, Library, ShieldCheck } from 'lucide-react';
import type { AppTab } from '../types';

export type { AppTab };

export function BottomNav({
  active,
  onChange,
  isAdmin,
  pendingValidation,
}: {
  active: AppTab;
  onChange: (t: AppTab) => void;
  isAdmin: boolean;
  pendingValidation: number;
}) {
  const items: Array<{ id: AppTab; label: string; Icon: typeof Home }> = [
    { id: 'home', label: 'Início', Icon: Home },
    { id: 'library', label: 'Biblioteca', Icon: Library },
    { id: 'workouts', label: 'Treinos', Icon: Dumbbell },
    { id: 'progress', label: 'Progresso', Icon: BarChart3 },
    ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin', Icon: ShieldCheck }] : []),
  ];

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <ul className={`grid ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'}`}>
        {items.map(({ id, label, Icon }) => {
          const on = active === id;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => onChange(id)}
                aria-current={on ? 'page' : undefined}
                className={`relative w-full min-h-14 flex flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  on ? 'text-cyan-400' : 'text-slate-300 active:text-white'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="whitespace-nowrap truncate max-w-full px-1">{label}</span>
                {id === 'admin' && pendingValidation > 0 && (
                  <span className="absolute top-1.5 right-[14%] min-w-5 h-5 px-1 rounded-full bg-amber-500 text-slate-950 text-xs font-bold tabular-nums grid place-items-center">
                    {pendingValidation > 99 ? '99+' : pendingValidation}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
