import React from 'react';
import { InspectionReport, ReportStage } from '../types/mudawwin';
import { STAGES, reportStage } from '../lib/reportStage';

export type StageFilter = 'all' | ReportStage;

/** «الكل / قائمة / مسودات / منتهية», each with how many of the listed reports it holds. */
export const StageTabs: React.FC<{
  reports: InspectionReport[];
  value: StageFilter;
  onChange: (v: StageFilter) => void;
  /** Thumb-size buttons sharing the full width, for the phone. */
  touch?: boolean;
}> = ({ reports, value, onChange, touch }) => (
  <div className={`flex items-center gap-1 p-1 bg-[#F1F4F6] dark:bg-[#131C24] rounded-xl ${touch ? 'w-full' : ''}`}>
    {[{ id: 'all' as const, tab: 'الكل' }, ...STAGES].map((t) => {
      const count = t.id === 'all' ? reports.length : reports.filter((r) => reportStage(r) === t.id).length;
      return (
        <button
          key={t.id}
          type="button"
          aria-pressed={value === t.id}
          onClick={() => onChange(t.id)}
          className={`rounded-lg font-medium transition-colors whitespace-nowrap ${
            touch ? 'flex-1 min-w-0 h-11 px-1 text-[13px]' : 'px-3 py-1.5 text-xs'
          } ${
            value === t.id
              ? 'bg-white dark:bg-[#0F5C4D] text-[#0F172A] dark:text-white shadow-xs'
              : 'text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A]'
          }`}
        >
          {t.tab} <span className="tabular-nums text-[11px] opacity-70">{count}</span>
        </button>
      );
    })}
  </div>
);
