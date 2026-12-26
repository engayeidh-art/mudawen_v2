import React, { useMemo, useState } from 'react';
import { ArrowRight, Camera, Check, CircleSlash, RotateCcw } from 'lucide-react';
import { CoverageItem, CoverageSpace } from '../../lib/coverage';
import { AnnotatedImage } from '../AnnotatedImage';

interface FieldCoverageViewProps {
  spaces: CoverageSpace[];
  currentFloor: string;
  currentRoom: string;
  workspaceId: string;
  reportId: string;
  onPhotograph: (item: CoverageItem) => void;
  onNotPresent: (item: CoverageItem) => void;
  onUndo: (item: CoverageItem) => void;
  onClose: () => void;
}

/**
 * Full coverage screen (الإعدادات ← تخصيص ← التغطية الكاملة), separate from the recording screen.
 * Lists, per space, the library items with no note yet: «باقي تصوّر فتحة الصيانة».
 * A photo marks the item as sound (سليم); «غير موجود» clears items the property doesn't have.
 */
export const FieldCoverageView: React.FC<FieldCoverageViewProps> = ({
  spaces,
  currentFloor,
  currentRoom,
  workspaceId,
  reportId,
  onPhotograph,
  onNotPresent,
  onUndo,
  onClose,
}) => {
  const [onlyMissing, setOnlyMissing] = useState(true);

  const totalItems = spaces.reduce((n, s) => n + s.items.length, 0);
  const totalMissing = spaces.reduce((n, s) => n + s.missing, 0);
  const done = totalItems - totalMissing;

  // Current space first, then the rest in walking order
  const ordered = useMemo(() => {
    const isCurrent = (s: CoverageSpace) => s.floor === currentFloor && s.room === currentRoom;
    return [...spaces.filter(isCurrent), ...spaces.filter((s) => !isCurrent(s))];
  }, [spaces, currentFloor, currentRoom]);

  return (
    <div className="fixed inset-0 z-50 bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col" dir="rtl">
      <header className="pt-safe bg-white dark:bg-[#131C24] border-b border-[#E2E8F0] dark:border-[#243240]">
        <div className="max-w-3xl mx-auto px-3 h-[52px] flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#CBD5E1]"
            aria-label="رجوع للتسجيل"
          >
            <ArrowRight className="w-5 h-5" />
          </button>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-display font-bold">التغطية الكاملة</div>
            <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              {totalMissing === 0 ? 'كل البنود مغطاة ✓' : `باقي ${totalMissing} بند من ${totalItems}`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOnlyMissing((v) => !v)}
            className={`min-h-[34px] px-3 rounded-xl text-[11px] font-semibold border ${
              onlyMissing
                ? 'bg-[#0F5C4D] border-[#0F5C4D] text-white'
                : 'border-[#CBD5E1] dark:border-[#334155] text-[#334155] dark:text-[#CBD5E1]'
            }`}
          >
            {onlyMissing ? 'الباقي فقط' : 'كل البنود'}
          </button>
        </div>
        <div className="h-1 bg-[#E2E8F0] dark:bg-[#1E293B]">
          <div
            className={`h-full ${totalMissing === 0 ? 'bg-[#16A34A]' : 'bg-[#0F5C4D]'}`}
            style={{ width: `${totalItems ? Math.round((done / totalItems) * 100) : 100}%` }}
          />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-3 py-3 space-y-3 pb-24">
          {ordered.map((space) => {
            const items = onlyMissing ? space.items.filter((i) => i.status === 'missing') : space.items;
            if (onlyMissing && items.length === 0) return null;
            const isCurrent = space.floor === currentFloor && space.room === currentRoom;
            return (
              <section
                key={`${space.floor}::${space.room}`}
                className={`rounded-2xl border bg-white dark:bg-[#131C24] p-3 space-y-2 ${
                  isCurrent ? 'border-[#0F5C4D]' : 'border-[#E2E8F0] dark:border-[#243240]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0F5C4D] dark:text-[#34D399] truncate">
                    {space.floor === space.room ? space.floor : `${space.floor} · ${space.room}`}
                    {isCurrent && <span className="text-[10px] text-[#64748B] font-medium"> (أنت هنا)</span>}
                  </div>
                  <div
                    className={`text-[11px] font-semibold shrink-0 ${
                      space.missing === 0 ? 'text-[#16A34A]' : 'text-[#B45309] dark:text-[#FBBF24]'
                    }`}
                  >
                    {space.missing === 0 ? 'مكتمل ✓' : `باقي ${space.missing}`}
                  </div>
                </div>

                {items.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 py-1.5 border-t border-[#F1F4F6] dark:border-[#1E293B] first-of-type:border-t-0"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      {item.status === 'photo' && item.mark?.photoId && (
                        <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 border border-[#E2E8F0] dark:border-[#243240]">
                          <AnnotatedImage
                            photoUrl={item.mark.photoUrl}
                            photoId={item.mark.photoId}
                            alt={item.component}
                            workspaceId={workspaceId}
                            reportId={reportId}
                            className="w-full h-full"
                          />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold leading-snug">
                          {item.status === 'missing' ? `متبقٍ: ${item.component}` : item.component}
                        </div>
                        {item.status !== 'missing' && (
                          <div
                            className={`text-[10.5px] font-semibold ${
                              item.status === 'absent' ? 'text-[#64748B]' : 'text-[#16A34A] dark:text-[#4ADE80]'
                            }`}
                          >
                            {item.status === 'noted'
                              ? 'عليه ملاحظة ✓'
                              : item.status === 'photo'
                              ? 'سليم بصورة ✓'
                              : 'غير موجود'}
                          </div>
                        )}
                      </div>
                    </div>

                    {item.status === 'missing' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onNotPresent(item)}
                          className="min-h-[38px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-semibold text-[#475569] dark:text-[#CBD5E1] flex items-center gap-1"
                        >
                          <CircleSlash className="w-3.5 h-3.5" />
                          <span>غير موجود</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onPhotograph(item)}
                          className="min-h-[38px] px-3 rounded-xl bg-[#0F5C4D] text-white text-[11px] font-bold flex items-center gap-1"
                        >
                          <Camera className="w-4 h-4" />
                          <span>تصوير كسليم</span>
                        </button>
                      </div>
                    ) : item.status === 'noted' ? (
                      <Check className="w-4 h-4 text-[#16A34A] shrink-0" />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onUndo(item)}
                        className="min-h-[34px] px-2 rounded-lg text-[11px] font-semibold text-[#64748B] flex items-center gap-1 shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>تراجع</span>
                      </button>
                    )}
                  </div>
                ))}
              </section>
            );
          })}
          {onlyMissing && totalMissing === 0 && (
            <div className="text-center py-10 text-sm font-semibold text-[#16A34A]">
              جميع البنود في جميع الفراغات موثّقة بملاحظة أو صورة. يمكنك المغادرة ✓
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
