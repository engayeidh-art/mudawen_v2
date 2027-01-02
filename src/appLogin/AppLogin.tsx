import { useEffect, useState } from 'react';
import { initializeApp } from 'firebase/app';
import {
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { auth as siteAuth, googleProvider } from '../lib/firebase';

// /app-login?state=… : the iPhone app opens this page in the system's browser sheet, because Google
// refuses to sign in inside apps. It goes to Google, comes back here, and hands the result to the app.
// A separate Firebase app keeps it away from the account already open in the phone's Safari.

const CALLBACK = 'app.mudawen://auth';
const STATE_KEY = 'mudawen_app_login_state';
const loginAuth = getAuth(initializeApp(siteAuth.app.options, 'app-login'));

export default function AppLogin() {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const run = async () => {
      const asked = new URLSearchParams(window.location.search).get('state') || '';
      const result = await getRedirectResult(loginAuth);
      const state = sessionStorage.getItem(STATE_KEY) || '';
      if (result && state) {
        sessionStorage.removeItem(STATE_KEY);
        const c = GoogleAuthProvider.credentialFromResult(result);
        await signOut(loginAuth);
        if (!c?.idToken) throw new Error('no_id_token');
        const out = new URLSearchParams({ state, id_token: c.idToken });
        if (c.accessToken) out.set('access_token', c.accessToken);
        window.location.replace(`${CALLBACK}#${out}`);
        return;
      }
      // Back from Google without a result, or opened by hand
      if (!/^[A-Za-z0-9_-]{16,80}$/.test(asked) || state === asked) throw new Error('no_result');
      sessionStorage.setItem(STATE_KEY, asked);
      await setPersistence(loginAuth, browserSessionPersistence);
      await signInWithRedirect(loginAuth, googleProvider);
    };
    run().catch((err) => {
      console.error('App sign-in failed', err);
      sessionStorage.removeItem(STATE_KEY);
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6 text-center">
      <div className="space-y-2">
        <div className="text-lg font-display font-bold text-[#0F172A]">مدوّن</div>
        <p className="text-sm text-[#475569]">
          {failed ? 'لم يكتمل تسجيل الدخول. أغلق هذه النافذة وحاول من التطبيق مرة أخرى.' : 'جارٍ فتح تسجيل الدخول بحساب Google...'}
        </p>
      </div>
    </div>
  );
}
