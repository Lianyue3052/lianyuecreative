import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import appletFirebaseConfig from '../firebase-applet-config.json';

/**
 * Firebase Web App Config
 *
 * Provisioned automatically via firebase-applet-config.json.
 * To use a separate Firebase project manually, replace firebase-applet-config.json
 * or fill in the placeholder values below and pass MANUAL_FIREBASE_CONFIG to initializeApp:
 *
 * const MANUAL_FIREBASE_CONFIG = {
 *   apiKey: 'YOUR_API_KEY',
 *   authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
 *   projectId: 'YOUR_PROJECT_ID',
 *   storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
 *   messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
 *   appId: 'YOUR_APP_ID',
 *   firestoreDatabaseId: '(default)',
 * };
 */
export const FIREBASE_CONFIG: FirebaseOptions & { firestoreDatabaseId?: string } = {
  apiKey: appletFirebaseConfig.apiKey || 'YOUR_API_KEY',
  authDomain: appletFirebaseConfig.authDomain || 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: appletFirebaseConfig.projectId || 'YOUR_PROJECT_ID',
  storageBucket: appletFirebaseConfig.storageBucket || 'YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: appletFirebaseConfig.messagingSenderId || 'YOUR_MESSAGING_SENDER_ID',
  appId: appletFirebaseConfig.appId || 'YOUR_APP_ID',
  firestoreDatabaseId: appletFirebaseConfig.firestoreDatabaseId || undefined,
};

export const firebaseApp = initializeApp(FIREBASE_CONFIG);

function createFirestoreInstance(): Firestore {
  const databaseId = FIREBASE_CONFIG.firestoreDatabaseId || undefined;
  const settings: FirestoreSettings = {
    ...(typeof window !== 'undefined'
      ? { experimentalForceLongPolling: true }
      : {}),
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  };
  try {
    return databaseId
      ? initializeFirestore(firebaseApp, settings, databaseId)
      : initializeFirestore(firebaseApp, settings);
  } catch {
    return databaseId
      ? getFirestore(firebaseApp, databaseId)
      : getFirestore(firebaseApp);
  }
}

export const db: Firestore = createFirestoreInstance();
export const auth = getAuth(firebaseApp);

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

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
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}
