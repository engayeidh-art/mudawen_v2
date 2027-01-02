// «صفحة المهندس»: the app's side of worker/engineerPage.js.
import { callWorkerApi } from './db';
import type { EngineerPage, EngineerPageOwner, SampleItem } from './engineerPageHtml';
import { engineerPageUrl } from './publicUrl';

export interface PageReport {
  id: string;
  title: string;
  city: string;
  issuedAt: string;
}

export interface MyEngineerPage {
  page: EngineerPage | null;
  owner: EngineerPageOwner;
  reports: PageReport[];
}

export interface SampleChoices {
  total: number;
  propertyType: string;
  city: string;
  items: (SampleItem & { photoUrl: string })[];
}

export type EngineerPageInput = Omit<EngineerPage, 'sample'> & { sample: { reportId: string; defectIds: string[] } | null };

export const loadMyPage = (workspaceId: string) => callWorkerApi<MyEngineerPage>('/api/page/mine', { workspaceId });

export const loadSampleChoices = (workspaceId: string, reportId: string) =>
  callWorkerApi<SampleChoices>('/api/page/sample', { workspaceId, reportId });

export const saveMyPage = (workspaceId: string, page: EngineerPageInput) =>
  callWorkerApi<MyEngineerPage>('/api/page/save', { workspaceId, ...page });

/** The server's own Arabic text is shown as it is. */
export function pageErrorText(err: unknown): string {
  const m = err instanceof Error ? err.message : '';
  return /[\u0600-\u06FF]/.test(m) ? m : 'تعذر الاتصال. تحقق من الشبكة وأعد المحاولة.';
}

/** Address of the engineer's page for a client's report, or '' (hidden, ended, offline). Never holds the report up. */
export async function pageUrlOfReport(verifyCode?: string): Promise<string> {
  if (!verifyCode) return '';
  const late = new Promise<null>((ok) => setTimeout(() => ok(null), 4000));
  const res = await Promise.race([callWorkerApi<{ slug: string | null }>('/api/page/of-report', { code: verifyCode }), late]).catch(() => null);
  return res?.slug ? engineerPageUrl(res.slug) : '';
}
