import React from 'react';
import { Clock, Home, ReceiptText, Users } from 'lucide-react';

export type GuestTab = 'menu' | 'shared' | 'tracking' | 'bill';

const TABS: {
  id: GuestTab;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'menu', label: 'Carte', Icon: Home },
  { id: 'shared', label: 'Partagé', Icon: Users },
  { id: 'tracking', label: 'Suivi', Icon: Clock },
  { id: 'bill', label: 'Addition', Icon: ReceiptText },
];

/**
 * Iconic connected matte-black floating bottom dock with vivid orange active circle
 * inspired directly by Screens 1 & 2 of the user's visual design reference.
 */
export function ConnectedBottomDock({
  activeTab,
  onSelect,
  sharedCount = 0,
  trackingCount = 0,
}: {
  activeTab: GuestTab;
  onSelect: (tab: GuestTab) => void;
  sharedCount?: number;
  trackingCount?: number;
}) {
  return (
    <nav
      aria-label="Navigation table"
      className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 lg:hidden"
    >
      <div className="flex items-center rounded-full bg-[#111111] p-1.5 shadow-[0_14px_32px_rgba(0,0,0,0.28)]">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          const badge = id === 'shared' ? sharedCount : id === 'tracking' ? trackingCount : 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              className={`relative flex h-12 w-14 items-center justify-center rounded-full transition-all duration-200 ${
                active
                  ? 'bg-[#F25F18] text-white shadow-md shadow-[#F25F18]/40'
                  : 'text-white/80 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {badge > 0 && !active && (
                <span className="font-mono absolute right-2 top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#F25F18] px-1 text-[10px] font-bold text-white">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
