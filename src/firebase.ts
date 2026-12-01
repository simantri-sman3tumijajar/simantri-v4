// =========================================================
// [BLANKO KONFIGURASI FIREBASE BARU - ISI DATA PROJECT BARU]
// =========================================================
const firebaseConfig = {
  apiKey: "AIzaSyC8rZzdA41h0ojBCikYIzdp64_g-dDdjgY",
  authDomain: "simantri-update.firebaseapp.com",
  databaseURL: "https://simantri-update-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "simantri-update",
  storageBucket: "simantri-update.firebasestorage.app",
  messagingSenderId: "274594375759",
  appId: "1:274594375759:web:0114eebb8deb421a87a23a"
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
