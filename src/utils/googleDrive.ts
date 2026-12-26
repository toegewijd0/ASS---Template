import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'] as const;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Keep access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

export interface DriveMediaFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

export class DriveAuthError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthSignedOut?: () => void,
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthSignedOut?.();
    }
  });
}

export async function signInToGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive permission token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

function escapeDriveQuery(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function listDriveMediaFiles(
  accessToken: string,
  search = '',
): Promise<DriveMediaFile[]> {
  let q = "trashed = false and (mimeType contains 'audio/' or mimeType contains 'video/')";
  const trimmed = search.trim();
  if (trimmed) {
    q += ` and name contains '${escapeDriveQuery(trimmed)}'`;
  }

  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const resp = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!resp.ok) {
    throw new Error(`Google Drive request failed (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as { files?: DriveMediaFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function listDriveVisualMediaFiles(
  accessToken: string,
  search = '',
): Promise<DriveMediaFile[]> {
  let q = "trashed = false and (mimeType contains 'video/' or mimeType contains 'image/')";
  const trimmed = search.trim();
  if (trimmed) {
    q += ` and name contains '${escapeDriveQuery(trimmed)}'`;
  }

  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const resp = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!resp.ok) {
    throw new Error(`Google Drive request failed (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as { files?: DriveMediaFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function listDriveFontFiles(
  accessToken: string,
  search = '',
): Promise<DriveMediaFile[]> {
  let q =
    "trashed = false and (name contains '.ttf' or name contains '.otf' or name contains '.ttc' or name contains '.woff' or mimeType contains 'font/')";
  const trimmed = search.trim();
  if (trimmed) {
    q += ` and name contains '${escapeDriveQuery(trimmed)}'`;
  }

  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,size,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const resp = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!resp.ok) {
    throw new Error(`Google Drive request failed (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as { files?: DriveMediaFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function downloadDriveFileAsBlobFile(
  accessToken: string,
  item: DriveMediaFile,
): Promise<File> {
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!resp.ok) {
    throw new Error(`Could not download "${item.name}" from Google Drive (HTTP ${resp.status}).`);
  }

  const blob = await resp.blob();
  return new File([blob], item.name, { type: item.mimeType || blob.type || 'application/octet-stream' });
}

/**
 * Walks parent folder metadata from a Google Drive file ID up to My Drive
 * so generated ONE-GO Colab cells receive the exact `/content/drive/MyDrive/...` path.
 */
export async function resolveDriveFileColabPath(
  accessToken: string,
  fileId: string,
  fileName: string,
): Promise<string> {
  const parts: string[] = [fileName];
  let currentId: string | null = fileId;
  const visited = new Set<string>();
  try {
    for (let depth = 0; depth < 12 && currentId; depth++) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const params = new URLSearchParams({
        fields: 'id,name,parents',
        supportsAllDrives: 'true',
      });
      const resp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?${params.toString()}`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!resp.ok) break;
      const data = (await resp.json()) as { id?: string; name?: string; parents?: string[] };
      const parentId = Array.isArray(data.parents) && data.parents.length > 0 ? data.parents[0] : null;
      if (!parentId) break;
      // Fetch parent name
      const pResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parentId)}?fields=id,name,parents&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!pResp.ok) break;
      const pData = (await pResp.json()) as { id?: string; name?: string; parents?: string[] };
      if (!pData.name || pData.name === 'My Drive' || !Array.isArray(pData.parents) || pData.parents.length === 0) {
        break;
      }
      parts.unshift(pData.name);
      currentId = pData.id || null;
    }
  } catch {
    // Fall back gracefully to MyDrive root + filename
  }
  return `/content/drive/MyDrive/${parts.join('/')}`;
}
