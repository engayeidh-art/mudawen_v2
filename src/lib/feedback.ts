// «كيف كانت تجربتك؟» after an export: when to ask, and where the answer goes.
import { collection, db, doc, getDoc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, Timestamp } from './db';
import type { UserProfile } from '../types/mudawwin';

export type FeedbackSource = 'pdf' | 'zip';

export interface FeedbackAsk {
  workspaceId: string;
  reportId: string;
  source: FeedbackSource;
}

/** feedback/{uid}_{reportId}: one opinion per engineer per report; a later one replaces it. */
export interface EngineerFeedback extends FeedbackAsk {
  id: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  createdAt?: Timestamp | null;
}

export const FEEDBACK_COMMENT_MAX = 500;
const ASK_EVENT = 'mudawen:ask-feedback';
const DAY = 86_400_000;
const AFTER_ANSWER = 30 * DAY;
const AFTER_CLOSE = 14 * DAY;

const quietKey = (uid: string) => `mudawen_feedback_quiet_until_${uid}`;

/** Call after an export succeeds. The prompt itself decides whether it is time to ask. */
export function askForFeedback(ask: FeedbackAsk): void {
  window.dispatchEvent(new CustomEvent<FeedbackAsk>(ASK_EVENT, { detail: ask }));
}

export function onFeedbackAsk(cb: (ask: FeedbackAsk) => void): () => void {
  const listener = (e: Event) => cb((e as CustomEvent<FeedbackAsk>).detail);
  window.addEventListener(ASK_EVENT, listener);
  return () => window.removeEventListener(ASK_EVENT, listener);
}

export function isFeedbackDue(uid: string): boolean {
  try {
    return Date.now() >= Number(localStorage.getItem(quietKey(uid)) || 0);
  } catch {
    return false; // Nowhere to remember the answer: asking after every export would be worse than not asking
  }
}

export function quietFeedback(uid: string, why: 'answered' | 'closed'): void {
  try {
    localStorage.setItem(quietKey(uid), String(Date.now() + (why === 'answered' ? AFTER_ANSWER : AFTER_CLOSE)));
  } catch {
    // see isFeedbackDue
  }
}

/** Resolves 'sent' once the server has it, 'waiting' while it sits in the offline outbox. */
export async function sendFeedback(
  profile: UserProfile,
  ask: FeedbackAsk,
  rating: number,
  comment: string
): Promise<'sent' | 'waiting'> {
  const saved = setDoc(doc(db, 'feedback', `${profile.uid}_${ask.reportId}`), {
    userId: profile.uid,
    userName: profile.fullName,
    workspaceId: ask.workspaceId,
    reportId: ask.reportId,
    source: ask.source,
    rating,
    comment: comment.trim().slice(0, FEEDBACK_COMMENT_MAX),
    createdAt: serverTimestamp(),
  }).then(() => 'sent' as const);
  return Promise.race([saved, new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 6000))]);
}

// ---------- platformSettings/feedback: the WhatsApp number, empty until the owner fills it ----------

/** '' when empty, the wa.me digits when valid, null when it is not a phone number. */
export function normalizeWhatsapp(raw: string): string | null {
  let d = raw
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[\s()+\-\u200e\u200f\u202a-\u202e]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (/^0?5\d{8}$/.test(d)) d = `966${d.replace(/^0/, '')}`;
  d = d.replace(/^9660(?=5)/, '966');
  if (d.startsWith('966') && !/^9665\d{8}$/.test(d)) return null;
  return /^[1-9]\d{9,14}$/.test(d) ? d : null;
}

export function whatsappLink(number: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent('السلام عليكم، لدي ملاحظة على مدوّن: ')}`;
}

export async function fetchFeedbackWhatsapp(): Promise<string> {
  const snap = await getDoc(doc(db, 'platformSettings', 'feedback'));
  return (snap.exists() && normalizeWhatsapp(String(snap.data()?.whatsapp || ''))) || '';
}

export async function adminSaveFeedbackWhatsapp(number: string): Promise<void> {
  await setDoc(doc(db, 'platformSettings', 'feedback'), { whatsapp: number, updatedAt: serverTimestamp() });
}

export function subscribeFeedback(onNext: (list: EngineerFeedback[]) => void, onError: (err: Error) => void): () => void {
  return onSnapshot(
    query(collection(db, 'feedback'), orderBy('createdAt', 'desc'), limit(500)),
    (snap) => onNext(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EngineerFeedback, 'id'>) }))),
    onError
  );
}
