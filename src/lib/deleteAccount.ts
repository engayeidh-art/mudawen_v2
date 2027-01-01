import { deleteUser, signOut, type User } from 'firebase/auth';
import { callWorkerApi } from './db';
import { auth } from './firebase';
import { hasNativeBridge, removeNativeMedia } from './nativeApp';
import { confirmIdentity } from './signIn';

const MESSAGES: Record<string, string> = {
  sign_in_again: 'انتهت مهلة التأكيد. أعد المحاولة.',
  has_members: 'في مساحة عملك أعضاء آخرون. أزلهم أولاً ثم احذف الحساب.',
  platform_admin: 'هذا حساب إدارة المنصة ولا يُحذف من التطبيق.',
};

export function deleteAccountError(err: unknown): string {
  const m = err instanceof Error ? err.message : '';
  if (/user-mismatch/.test(m)) return 'اخترت حساباً آخر. أعد المحاولة بالحساب نفسه المفتوح هنا.';
  return MESSAGES[m] || 'تعذر حذف الحساب. تأكد من الاتصال بالإنترنت وأعد المحاولة.';
}

const dropDatabase = (name: string) =>
  new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    // Open connections finish the deletion when the page reloads
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });

/** Deletes the account for good. False when the engineer closed the sign-in window: nothing was deleted. */
export async function deleteAccount(user: User): Promise<boolean> {
  if (!(await confirmIdentity(user))) return false;
  await user.getIdToken(true); // carries the time of the sign-in that just happened
  await callWorkerApi('/api/account/delete', { confirm: 'delete' });
  // The data is gone from here on: what follows only tidies up this device
  await deleteUser(user).catch((err) => console.warn('Sign-in record not removed:', err));
  await signOut(auth).catch(() => {});
  if (hasNativeBridge) await removeNativeMedia({ all: true }).catch(() => {});
  await Promise.all(['mudawwin_photo_vault_v1', 'mudawen_d1_offline_v1'].map(dropDatabase));
  window.location.replace('/');
  return true;
}
