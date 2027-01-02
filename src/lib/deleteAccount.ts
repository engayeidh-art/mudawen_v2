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

/** Takes «مدوّن» off the person's Apple ID. Needs the Apple key in Firebase's Apple provider settings. */
async function revokeApple(user: User, code: string): Promise<void> {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v2/accounts:revokeToken?key=${auth.app.options.apiKey}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ providerId: 'apple.com', tokenType: 'CODE', token: code, idToken: await user.getIdToken() }),
  });
  if (!res.ok) throw new Error(`revoke_${res.status}`);
}

/** Deletes the account for good. False when the engineer closed the sign-in window: nothing was deleted. */
export async function deleteAccount(user: User): Promise<boolean> {
  const confirmed = await confirmIdentity(user);
  if (!confirmed) return false;
  await user.getIdToken(true); // carries the time of the sign-in that just happened
  await callWorkerApi('/api/account/delete', { confirm: 'delete' });
  // The data is gone from here on: what follows only tidies up this device
  if (confirmed.appleCode) await revokeApple(user, confirmed.appleCode).catch((err) => console.warn('Apple access not revoked:', err));
  await deleteUser(user).catch((err) => console.warn('Sign-in record not removed:', err));
  await signOut(auth).catch(() => {});
  if (hasNativeBridge) await removeNativeMedia({ all: true }).catch(() => {});
  await Promise.all(['mudawwin_photo_vault_v1', 'mudawen_d1_offline_v1'].map(dropDatabase));
  window.location.replace('/');
  return true;
}
