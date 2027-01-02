import {createRoot} from 'react-dom/client';
import {lazy, Suspense} from 'react';
import App from './App.tsx';
import './index.css';

// iPhone Safari ignores user-scalable=no for pinch: block its page-zoom gesture.
// The photo viewer zooms with its own touch handlers, so it keeps working.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}

// /import is the one-time data copy tool. A phone or browser whose old offline copy answers
// every address with the app still lands here, so open the tool from the app shell too.
const ImportApp = lazy(() => import('./importTool/ImportApp'));
const RescueApp = lazy(() => import('./rescueTool/RescueApp'));
const ConnectApp = lazy(() => import('./connect/ConnectApp'));
const AppLogin = lazy(() => import('./appLogin/AppLogin'));
const isImport = /^\/import(\.html)?\/?$/.test(window.location.pathname);
const isRescue = /^\/rescue\/?$/.test(window.location.pathname);
// Claude, ChatGPT… open this to ask for the engineer's permission (worker/aiAuth.js)
const isConnect = window.location.pathname === '/api/oauth/authorize';
// Google sign-in for the iPhone app, in the system's browser sheet
const isAppLogin = /^\/app-login\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  isImport || isRescue || isConnect || isAppLogin ? (
    <Suspense fallback={null}>{isAppLogin ? <AppLogin /> : isConnect ? <ConnectApp /> : isRescue ? <RescueApp /> : <ImportApp />}</Suspense>
  ) : (
    <App />
  )
);
