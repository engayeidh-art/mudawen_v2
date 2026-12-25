import React from 'react';

/** Pink marks a note that comes from the linked client project's file, among the library's own. */
export const PROJECT_NOTE_CLASS =
  'border-[#DB2777]/60 bg-[#FDF2F8] dark:bg-[#DB2777]/20 text-[#0F172A] dark:text-[#F1F5F9]';

export const ProjectNoteDot: React.FC = () => (
  <span role="img" aria-label="من ملاحظات المشروع" className="inline-block w-2.5 h-2.5 rounded-full bg-[#DB2777] shrink-0" />
);
