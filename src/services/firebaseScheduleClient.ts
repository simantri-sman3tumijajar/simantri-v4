import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseAppletConfig);

// CRITICAL: pass explicit firestoreDatabaseId from firebase-applet-config.json
export const scheduleDb = getFirestore(app, firebaseAppletConfig.firestoreDatabaseId);
export const scheduleAuth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export const SCHEDULE_FIREBASE_PROJECT_ID = firebaseAppletConfig.projectId;
export const SCHEDULE_FIRESTORE_DATABASE_ID = firebaseAppletConfig.firestoreDatabaseId;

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
      userId: scheduleAuth.currentUser?.uid,
      email: scheduleAuth.currentUser?.email,
      emailVerified: scheduleAuth.currentUser?.emailVerified,
      isAnonymous: scheduleAuth.currentUser?.isAnonymous,
      tenantId: scheduleAuth.currentUser?.tenantId,
      providerInfo:
        scheduleAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testScheduleFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(scheduleDb, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return false;
    }
    // Permission errors on unauthenticated ping are expected before Google sign-in
    return true;
  }
}

export async function signInScheduleGoogle(): Promise<FirebaseUser | null> {
  const result = await signInWithPopup(scheduleAuth, googleProvider);
  return result.user;
}

export async function signOutScheduleGoogle(): Promise<void> {
  await signOut(scheduleAuth);
}

export { onAuthStateChanged };
export type { FirebaseUser };
