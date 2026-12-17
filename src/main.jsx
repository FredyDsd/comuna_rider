import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { isNativeAndroid } from './lib/nativePlatform.js';

// Si un nuevo deploy en Vercel invalida un chunk JS previo, recarga limpiamente una sola vez
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    const markerKey = 'comuna_rider_chunk_reload_at';
    try {
      const lastReload = Number(sessionStorage.getItem(markerKey) || 0);
      if (Date.now() - lastReload > 15000) {
        sessionStorage.setItem(markerKey, String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (isNativeAndroid()) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});
  } else if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
}
