import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

const provider = new GoogleAuthProvider();
provider.addScope(DRIVE_READONLY_SCOPE);
provider.setCustomParameters({
  prompt: 'select_account',
  include_granted_scopes: 'true',
});

// Access token is kept strictly in JS memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export interface AuthSessionResult {
  user: User;
  accessToken: string;
  serverConfig?: {
    folderId?: string;
    audioFileId?: string;
    pdfFileId?: string;
    alignmentFileId?: string;
    language?: string;
    accessMode?: string;
    fallbackStreamUrl?: string;
  };
}

export async function establishBackendStreamSession(accessToken: string): Promise<AuthSessionResult['serverConfig']> {
  const res = await fetch('/api/auth/stream-session', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.message || `Stream session handshake failed (${res.status})`);
  }

  const data = await res.json();
  return data.serverConfig;
}

export function initAuth(
  onAuthSuccess: (user: User, token: string) => void,
  onAuthRequired: () => void,
) {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        // User has a Firebase session across page reload, but OAuth Drive access token
        // was cleared from memory on reload. Require quick 1-tap Google re-auth for Drive token.
        cachedAccessToken = null;
        onAuthRequired();
      }
    } else {
      cachedAccessToken = null;
      onAuthRequired();
    }
  });
}

export async function googleSignIn(): Promise<AuthSessionResult> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in completed, but no Drive access token was returned.');
    }

    cachedAccessToken = credential.accessToken;
    const serverConfig = await establishBackendStreamSession(cachedAccessToken);

    return {
      user: result.user,
      accessToken: cachedAccessToken,
      serverConfig,
    };
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearInMemoryAccessToken(): void {
  cachedAccessToken = null;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await fetch('/api/auth/logout-session', {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
  await auth.signOut();
}
