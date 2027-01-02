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

async function nativeCredential(provider: SignInProvider): Promise<{ credential: AuthCredential; appleCode?: string } | null> {
  const c = await nativeSignIn(provider);
  if (!c) return null;
  return provider === 'apple'
    ? { credential: new OAuthProvider('apple.com').credential({ idToken: c.idToken, rawNonce: c.rawNonce }), appleCode: c.authorizationCode }
    : { credential: GoogleAuthProvider.credential(c.idToken, c.accessToken) };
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
    const c = await nativeCredential(provider);
    if (!c) return false;
    await signInWithCredential(auth, c.credential);
    return true;
  } catch (err) {
    if (closedByUser(err)) return false;
    throw err;
  }
}

/** Asks for the same account once more before something that can't be taken back. Null = closed the window. */
export async function confirmIdentity(user: User): Promise<{ appleCode?: string } | null> {
  const provider: SignInProvider = user.providerData.some((p) => p.providerId === 'google.com') ? 'google' : 'apple';
  try {
    if (!hasNativeBridge) {
      await reauthenticateWithPopup(user, provider === 'google' ? googleProvider : new OAuthProvider('apple.com'));
      return {};
    }
    const c = await nativeCredential(provider);
    if (!c) return null;
    await reauthenticateWithCredential(user, c.credential);
    return { appleCode: c.appleCode };
  } catch (err) {
    if (closedByUser(err)) return null;
    throw err;
  }
}
