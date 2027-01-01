import {
  GoogleAuthProvider,
  OAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  type AuthCredential,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import { hasNativeBridge, nativeSignIn } from './nativeApp';

export type SignInProvider = 'google' | 'apple';

async function nativeCredential(provider: SignInProvider): Promise<AuthCredential | null> {
  const c = await nativeSignIn(provider);
  if (!c) return null;
  return provider === 'apple'
    ? new OAuthProvider('apple.com').credential({ idToken: c.idToken, rawNonce: c.rawNonce })
    : GoogleAuthProvider.credential(c.idToken, c.accessToken);
}

const closedByUser = (err: unknown) =>
  /popup-closed-by-user|cancelled-popup-request/.test(err instanceof Error ? err.message : '');

/** False when the engineer closed the window without signing in. */
export async function signIn(provider: SignInProvider): Promise<boolean> {
  try {
    if (!hasNativeBridge) {
      await signInWithPopup(auth, googleProvider);
      return true;
    }
    const credential = await nativeCredential(provider);
    if (!credential) return false;
    await signInWithCredential(auth, credential);
    return true;
  } catch (err) {
    if (closedByUser(err)) return false;
    throw err;
  }
}

/** Asks for the same account once more before something that can't be taken back. */
export async function confirmIdentity(user: User): Promise<boolean> {
  const provider: SignInProvider = user.providerData.some((p) => p.providerId === 'google.com') ? 'google' : 'apple';
  try {
    if (!hasNativeBridge) {
      await reauthenticateWithPopup(user, provider === 'google' ? googleProvider : new OAuthProvider('apple.com'));
      return true;
    }
    const credential = await nativeCredential(provider);
    if (!credential) return false;
    await reauthenticateWithCredential(user, credential);
    return true;
  } catch (err) {
    if (closedByUser(err)) return false;
    throw err;
  }
}
