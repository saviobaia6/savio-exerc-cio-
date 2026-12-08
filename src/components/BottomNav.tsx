import { Dumbbell, FolderSync, Library, ShieldCheck } from 'lucide-react';

export type AppTab = 'library' | 'sources' | 'validation' | 'workouts';

const ITEMS: { id: AppTab; label: string; Icon: typeof Library }[] = [
  { id: 'library', label: 'Biblioteca', Icon: Library },
  { id: 'sources', label: 'Fontes', Icon: FolderSync },
  { id: 'validation', label: 'Validação', Icon: ShieldCheck },
  { id: 'workouts', label: 'Treinos', Icon: Dumbbell },
];

export function BottomNav({
  active,
  onChange,
  pending,
}: {
  active: AppTab;
  onChange: (t: AppTab) => void;
  pending: number;
}) {
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur border-t border-slate-800 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <ul className="grid grid-cols-4">
        {ITEMS.map(({ id, label, Icon }) => {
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
                <Icon className="w-6 h-6" aria-hidden="true" />
                <span>{label}</span>
                {id === 'validation' && pending > 0 && (
                  <span className="absolute top-1.5 right-[18%] min-w-5 h-5 px-1 rounded-full bg-amber-500 text-slate-950 text-xs font-bold grid place-items-center">
                    {pending > 99 ? '99+' : pending}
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
