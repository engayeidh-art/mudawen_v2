import React, { useRef, useState } from 'react';
import { Check, GripVertical, X } from 'lucide-react';
import { FloorRoomGroup } from '../../data/notesLibraryV5';

/** Vertical list reordered by dragging the handle (touch, mouse) or with the arrow keys on it. */
const DragList: React.FC<{
  items: string[];
  activeItem?: string;
  onChange: (next: string[]) => void;
  onPick?: (item: string) => void;
}> = ({ items, activeItem, onChange, onPick }) => {
  const [dragging, setDragging] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const move = (item: string, to: number) => {
    const from = items.indexOf(item);
    if (from < 0 || to < 0 || to >= items.length || to === from) return;
    const next = [...items];
    next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };

  const handleMove = (e: React.PointerEvent) => {
    if (!dragging || !listRef.current) return;
    const rows = Array.from(listRef.current.children) as HTMLElement[];
    const from = items.indexOf(dragging);
    // Swap only once the finger passes the middle of the neighbouring row
    const to = rows.findIndex((row, i) => {
      const r = row.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      return i < from ? e.clientY < mid : i > from ? e.clientY > mid && (i === rows.length - 1 || e.clientY <= rows[i + 1].getBoundingClientRect().top + r.height / 2) : false;
    });
    if (to >= 0) move(dragging, to);
  };

  return (
    <div ref={listRef} className="space-y-1.5">
      {items.map((item, i) => (
        <div
          key={item}
          className={`flex items-center rounded-xl border select-none ${
            dragging === item
              ? 'border-[#0F5C4D] bg-[#0F5C4D]/10 shadow-md'
              : activeItem === item
                ? 'border-[#0F5C4D] bg-white dark:bg-[#0B1117]'
                : 'border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#0B1117]'
          }`}
        >
          <button
            type="button"
            aria-label={`اسحب لترتيب ${item}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(item);
            }}
            onPointerMove={handleMove}
            onPointerUp={() => setDragging(null)}
            onPointerCancel={() => setDragging(null)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              move(item, i + (e.key === 'ArrowUp' ? -1 : 1));
            }}
            className="touch-none cursor-grab min-w-[48px] min-h-[46px] flex items-center justify-center text-[#64748B] dark:text-[#94A3B8]"
          >
            <GripVertical className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={!onPick}
            onClick={() => onPick?.(item)}
            className="flex-1 min-h-[46px] pl-3 text-right text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9]"
          >
            {item}
          </button>
        </div>
      ))}
    </div>
  );
};

interface FieldPlacesOrderSheetProps {
  tree: FloorRoomGroup[];
  currentFloor: string;
  onSave: (floorOrder: string[], roomOrder: string[]) => void;
  onClose: () => void;
}

/** Order of the floors, and of the rooms of the floor being shown. Saved together; the report follows it. */
export const FieldPlacesOrderSheet: React.FC<FieldPlacesOrderSheetProps> = ({
  tree,
  currentFloor,
  onSave,
  onClose,
}) => {
  const hasRooms = tree.some((g) => !g.isSingleSpace && g.rooms.length > 1);
  const [tab, setTab] = useState<'rooms' | 'floors'>(hasRooms ? 'rooms' : 'floors');
  const [floors, setFloors] = useState(() => tree.map((g) => g.floor));
  const [rooms, setRooms] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(tree.map((g) => [g.floor, g.rooms]))
  );
  const withRooms = floors.filter((f) => (rooms[f]?.length || 0) > 1);
  const [floor, setFloor] = useState(() =>
    (tree.find((g) => g.floor === currentFloor)?.rooms.length || 0) > 1 ? currentFloor : withRooms[0] || currentFloor
  );

  const chip = (on: boolean) =>
    `min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
      on ? 'bg-[#0F5C4D] text-white' : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/65 flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ترتيب الأماكن"
        className="w-full max-w-lg max-h-[88vh] bg-[#F8F9FA] dark:bg-[#131C24] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 pt-3 pb-2.5 space-y-2.5 border-b border-[#E2E8F0] dark:border-[#243240]">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">ترتيب الأماكن</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#475569] dark:text-[#94A3B8]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          {hasRooms && (
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" className={chip(tab === 'rooms')} onClick={() => setTab('rooms')}>
                الغرف
              </button>
              <button type="button" className={chip(tab === 'floors')} onClick={() => setTab('floors')}>
                الأدوار
              </button>
            </div>
          )}
          {tab === 'rooms' && withRooms.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {withRooms.map((f) => (
                <button key={f} type="button" className={chip(f === floor)} onClick={() => setFloor(f)}>
                  {f}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {tab === 'floors' ? (
            <DragList items={floors} onChange={setFloors} />
          ) : (
            <DragList items={rooms[floor] || []} onChange={(next) => setRooms((r) => ({ ...r, [floor]: next }))} />
          )}
        </div>

        <div className="px-4 pt-3 pb-safe-3 border-t border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24]">
          <button
            type="button"
            onClick={() => onSave(floors, floors.flatMap((f) => (rooms[f] || []).map((r) => `${f}::${r}`)))}
            className="w-full min-h-[48px] rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>حفظ الترتيب</span>
          </button>
        </div>
      </div>
    </div>
  );
};
