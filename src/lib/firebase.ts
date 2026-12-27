import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Google sign-in runs through /__/auth on the same site (proxied by the
// Cloudflare worker to <project>.firebaseapp.com), so the Google screen shows
// our own domain instead of firebaseapp.com. Non-worker hosts (AI Studio preview,
// localhost, etc.) keep firebaseConfig.authDomain so /__/auth/handler resolves.
const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
const host = typeof window !== 'undefined' ? window.location.host : '';
// workers.dev previews use firebaseapp.com: their /__/auth/handler is not an
// allowed Google redirect, so only the Firebase authorized-domain entry is needed.
const useOwnAuthDomain =
  Boolean(host) && /(^|\.)mudawen\.app$/i.test(hostname) && hostname !== 'demo.mudawen.app';
const app = initializeApp({
  ...firebaseConfig,
  authDomain: useOwnAuthDomain ? host : firebaseConfig.authDomain,
});

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Database Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
