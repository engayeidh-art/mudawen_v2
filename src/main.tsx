import {createRoot} from 'react-dom/client';
import {lazy, Suspense} from 'react';
import App from './App.tsx';
import './index.css';

// /import is the one-time data copy tool. A phone or browser whose old offline copy answers
// every address with the app still lands here, so open the tool from the app shell too.
const ImportApp = lazy(() => import('./importTool/ImportApp'));
const isImport = /^\/import(\.html)?\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  isImport ? (
    <Suspense fallback={null}>
      <ImportApp />
    </Suspense>
  ) : (
    <App />
  )
);
