import { createRoot } from 'react-dom/client';
import { firebaseConfig } from './firebase';
import App from './App.tsx';
import './index.css';
import { ViewErrorBoundary } from './components/ViewErrorBoundary';

// Ensure blanko Firebase configuration object is registered cleanly for future setup
void firebaseConfig;

// Suppress benign network/WS notices in iframe proxy environment
if (typeof window !== 'undefined') {
  if (!window.name) {
    window.name = 'smantri_tab_' + Date.now() + '_' + Math.random().toString(36).substring(2, 11);
  }

  const isIgnorableText = (msg: string): boolean => {
    if (!msg) return false;
    const lower = msg.toLowerCase();
    return (
      lower.includes('websocket closed without opened') ||
      lower.includes('timed out waiting for new targets')
    );
  };

  // Intercept window error events
  window.addEventListener(
    'error',
    (e) => {
      const msg = e.message || String(e.error || '');
      if (isIgnorableText(msg)) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    true
  );

  // Intercept unhandled promise rejections
  window.addEventListener(
    'unhandledrejection',
    (e) => {
      const reason = e.reason ? String(e.reason?.message || e.reason) : '';
      if (isIgnorableText(reason)) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    true
  );

  // Intercept console.error to prevent clutter from proxy ws close
  const originalConsoleError = console.error;
  console.error = function (...args: any[]) {
    const fullMsg = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a) || '')).join(' ');
    if (isIgnorableText(fullMsg)) {
      return;
    }
    if (originalConsoleError) {
      originalConsoleError.apply(console, args);
    }
  };
}

createRoot(document.getElementById('root')!).render(
  <ViewErrorBoundary viewName="Sistem Utama SiMantri">
    <App />
  </ViewErrorBoundary>
);
