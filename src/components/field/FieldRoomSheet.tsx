import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { RoomOptions, SpaceType } from '../../types/mudawwin';
import { inferSpaceTypeFromRoom } from '../../data/notesLibraryV5';
import { roomOptionsOf, roomQuestions } from '../../lib/fieldGuide';

interface FieldRoomSheetProps {
  floor: string;
  /** Rooms already on this floor: the same name again gets a number. */
  rooms: string[];
  /** The room whose choices are being changed; none = adding rooms. */
  editing?: { room: string; spaceType: SpaceType; options: RoomOptions };
  onSave: (room: string, spaceType: SpaceType, options: RoomOptions) => Promise<void>;
  onClose: () => void;
}

const NAMES = [
  'المدخل',
  'الصالة',
  'المجلس',
  'الممر',
  'المستودع',
  'غرفة النوم الرئيسية',
  'غرفة نوم',
  'دورة مياه',
  'المطبخ',
  'غرفة الغسيل',
  'غرفة الخادمة',
];

const WALLS: { value: NonNullable<RoomOptions['walls']>; label: string }[] = [
  { value: 'tile', label: 'بلاط' },
  { value: 'paint', label: 'دهان' },
  { value: 'mixed', label: 'بلاط ودهان' },
];

function freeName(name: string, rooms: string[]): string {
  if (!rooms.includes(name)) return name;
  let n = 2;
  while (rooms.includes(`${name} ${n}`)) n += 1;
  return `${name} ${n}`;
}

const Choice: React.FC<{
  title: string;
  options: { key: string; label: string; on: boolean; pick: () => void }[];
}> = ({ title, options }) => (
  <fieldset>
    <legend className="mb-1.5 text-sm font-bold text-[#334155] dark:text-[#CBD5E1]">{title}</legend>
    <div className="flex gap-2">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={o.on}
          onClick={o.pick}
          className={`flex-1 min-w-0 min-h-[48px] px-2 rounded-xl border-2 text-sm font-bold active:scale-[0.98] transition-transform ${
            o.on
              ? 'bg-[#0F5C4D] border-[#0F5C4D] text-white'
              : 'bg-white dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  </fieldset>
);

/** Adds a room by its name and says what it holds, so the guide asks only about that. */
export const FieldRoomSheet: React.FC<FieldRoomSheetProps> = ({ floor, rooms, editing, onSave, onClose }) => {
  const [name, setName] = useState(editing?.room || '');
  const [picked, setPicked] = useState<RoomOptions>(editing?.options || {});
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<string[]>([]);

  const clean = name.trim();
  const spaceType = editing?.spaceType || inferSpaceTypeFromRoom(floor, clean);
  const taken = [...new Set([...rooms, ...added])];
  const asks = roomQuestions(clean, spaceType);
  const panel = picked.panel ?? (clean ? Boolean(roomOptionsOf(undefined, floor, clean, taken).panel) : false);
  const walls = picked.walls || 'mixed';
  const cabinets = picked.cabinets ?? true;

  const save = async (more: boolean) => {
    if (!clean || saving) return;
    setSaving(true);
    try {
      const room = editing ? editing.room : freeName(clean, taken);
      await onSave(room, spaceType, {
        panel,
        ...(asks.walls ? { walls } : {}),
        ...(asks.cabinets ? { cabinets } : {}),
      });
      if (!more) return onClose();
      setAdded((list) => [...list, room]);
      setName('');
      setPicked({});
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] bg-black/60 flex items-end" dir="rtl" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={editing ? `خيارات ${editing.room}` : 'إضافة غرفة'}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
        className="w-full max-w-lg mx-auto max-h-[92dvh] flex flex-col rounded-t-3xl bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9]"
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
          <div className="min-w-0">
            <div className="text-lg font-display font-bold truncate">{editing ? editing.room : 'إضافة غرفة'}</div>
            <div className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
              {added.length ? `أضيفت: ${added.join('، ')}` : floor}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-11 h-11 rounded-xl bg-[#F1F4F6] dark:bg-[#1E293B] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 pb-4 space-y-4 overflow-y-auto">
          {!editing && (
            <div className="space-y-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="اكتب اسم الغرفة أو اختره"
                aria-label="اسم الغرفة"
                className="w-full min-h-[52px] px-3.5 rounded-xl border-2 border-[#0F5C4D] bg-[#F8F9FA] dark:bg-[#0B1117] text-base font-semibold focus:outline-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {NAMES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={clean === n}
                    onClick={() => {
                      setName(n);
                      setPicked({});
                    }}
                    className={`min-h-[44px] px-3 rounded-xl text-sm font-semibold active:scale-95 transition-transform ${
                      clean === n ? 'bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A]' : 'bg-[#F1F4F6] dark:bg-[#1E293B]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}

          {clean && (
            <>
              <Choice
                title="لوحة الكهرباء"
                options={[
                  { key: 'yes', label: 'موجودة هنا', on: panel, pick: () => setPicked({ ...picked, panel: true }) },
                  { key: 'no', label: 'غير موجودة', on: !panel, pick: () => setPicked({ ...picked, panel: false }) },
                ]}
              />
              {asks.walls && (
                <Choice
                  title="الجدران"
                  options={WALLS.map((w) => ({
                    key: w.value,
                    label: w.label,
                    on: walls === w.value,
                    pick: () => setPicked({ ...picked, walls: w.value }),
                  }))}
                />
              )}
              {asks.cabinets && (
                <Choice
                  title="الدواليب"
                  options={[
                    { key: 'yes', label: 'مركّبة', on: cabinets, pick: () => setPicked({ ...picked, cabinets: true }) },
                    { key: 'no', label: 'غير مركّبة', on: !cabinets, pick: () => setPicked({ ...picked, cabinets: false }) },
                  ]}
                />
              )}
            </>
          )}
        </div>

        <div className="flex gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-[#E2E8F0] dark:border-[#243240]">
          <button
            type="submit"
            disabled={!clean || saving}
            className="flex-1 min-h-[52px] rounded-2xl bg-[#0F5C4D] text-white text-base font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Check className="w-5 h-5" />
            {editing ? 'حفظ' : 'إضافة'}
          </button>
          {!editing && (
            <button
              type="button"
              disabled={!clean || saving}
              onClick={() => void save(true)}
              className="flex-1 min-h-[52px] rounded-2xl border-2 border-[#0F5C4D] text-[#0F5C4D] dark:text-[#34D399] text-base font-bold disabled:opacity-40"
            >
              إضافة وغرفة أخرى
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body
  );
};
