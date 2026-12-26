/** One look for every control of the report page: same height, corners and text size. */
const BASE =
  'h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 disabled:pointer-events-none';
export const BTN = `${BASE} border-[#CBD5E1] bg-white text-[#334155] hover:border-[#0F5C4D] hover:text-[#0F5C4D]`;
export const BTN_MAIN = `${BASE} border-[#0F5C4D] bg-[#0F5C4D] text-white hover:bg-[#0B463B]`;
export const BTN_ICON =
  'w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0 text-[#64748B] hover:bg-[#F1F4F6] hover:text-[#0F172A] transition-colors';
export const FIELD = 'h-9 w-full px-2.5 rounded-lg border text-xs text-[#0F172A] focus:outline-none focus:border-[#0F5C4D]';
export const FIELD_IDLE = 'border-[#CBD5E1] bg-white';
export const LABEL = 'block text-[11px] font-medium text-[#64748B] mb-1';
/** A small set of choices side by side. */
export const SEGMENT = 'inline-flex items-center gap-0.5 h-9 p-0.5 rounded-lg bg-[#F1F4F6]';
export const segmentItem = (on: boolean) =>
  `h-8 px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
    on ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B] hover:text-[#0F172A]'
  }`;
