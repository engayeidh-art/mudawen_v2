import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, LucideIcon, Wrench } from 'lucide-react';
import { BTN } from './ui';

export interface ToolItem {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}

/** The less frequent commands of the report, behind one button. */
export const ToolsMenu: React.FC<{ items: ToolItem[] }> = ({ items }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', away);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button type="button" className={BTN} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Wrench className="w-4 h-4" />
        <span>أدوات</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full mt-1.5 z-30 w-60 p-1.5 rounded-xl border border-[#E2E8F0] bg-white shadow-lg"
        >
          {items.map(({ label, icon: Icon, onClick, disabled }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onClick();
              }}
              className="w-full h-10 px-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F1F4F6] disabled:opacity-40"
            >
              <Icon className="w-4 h-4 text-[#64748B]" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
