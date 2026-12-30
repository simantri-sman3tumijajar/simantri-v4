// ==============================================================================
// Konfigurasi Opsional Firebase Client (via Environment Variables VITE_FIREBASE_*)
// ==============================================================================
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyC8rZzdA41h0ojBCikYIzdp64_g-dDdjgY',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'simantri-update.firebaseapp.com',
  databaseURL: env.VITE_FIREBASE_DATABASE_URL || 'https://simantri-update-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'simantri-update',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'simantri-update.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '274594375759',
  appId: env.VITE_FIREBASE_APP_ID || '1:274594375759:web:0114eebb8deb421a87a23a',
};

export { firebaseConfig };

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      !firebaseConfig.apiKey.startsWith('ISI_') &&
      firebaseConfig.projectId &&
      !firebaseConfig.projectId.startsWith('ISI_')
  );
}
