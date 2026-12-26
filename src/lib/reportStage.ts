import { InspectionReport, ReportStage } from '../types/mudawwin';

export const STAGES: { id: ReportStage; tab: string; one: string }[] = [
  { id: 'active', tab: 'قائمة', one: 'قائم' },
  { id: 'draft', tab: 'مسودات', one: 'مسودة' },
  { id: 'done', tab: 'منتهية', one: 'منتهٍ' },
];

/** Where the engineer keeps the project. Until one is chosen, an issued report is finished work. */
export const reportStage = (r: InspectionReport): ReportStage => r.stage || (r.status === 'published' ? 'done' : 'active');
