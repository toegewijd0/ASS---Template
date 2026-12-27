import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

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

export async function getDriveFileParentId(
  accessToken: string,
  fileId: string,
): Promise<string | null> {
  if (!fileId.trim()) return null;
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!resp.ok) return null;
  const data = (await resp.json()) as { parents?: string[] };
  return Array.isArray(data.parents) && data.parents.length > 0 ? data.parents[0] : null;
}

export async function ensureDriveMusicFolder(
  accessToken: string,
  folderName = 'EQ_ASS_Music',
): Promise<string | null> {
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQuery(folderName)}' and trashed = false`;
  const searchParams = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    pageSize: '5',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const searchResp = await fetch(`https://www.googleapis.com/drive/v3/files?${searchParams.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (searchResp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (searchResp.ok) {
    const data = (await searchResp.json()) as { files?: Array<{ id?: string }> };
    if (data.files && data.files[0]?.id) {
      return data.files[0].id;
    }
  }

  const createResp = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (createResp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (createResp.status === 403) {
    throw new DriveAuthError('Google Drive upload permission is required. Please sign in again to allow saving music to Drive.');
  }
  if (!createResp.ok) return null;
  const created = (await createResp.json()) as { id?: string };
  return created.id || null;
}

export async function uploadAudioFileToGoogleDrive(
  accessToken: string,
  options: {
    blob: Blob;
    filename: string;
    mimeType?: string;
    preferredParentId?: string | null;
  },
): Promise<{ id: string; name: string; colabPath: string }> {
  const safeName = options.filename.trim() || 'bg_music.mp3';
  const mimeType = options.mimeType || options.blob.type || 'audio/mpeg';

  let parentId: string | null = options.preferredParentId || null;
  if (!parentId) {
    parentId = await ensureDriveMusicFolder(accessToken, 'EQ_ASS_Music').catch(() => null);
  }

  const doUpload = async (targetParentId: string | null) => {
    const metadata: Record<string, unknown> = { name: safeName, mimeType };
    if (targetParentId) metadata.parents = [targetParentId];
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', options.blob, safeName);
    return fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,parents&supportsAllDrives=true',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      },
    );
  };

  let resp = await doUpload(parentId);
  // If user's main video parent folder isn't writable with drive.file, fall back to EQ_ASS_Music / My Drive root.
  if (resp.status === 403 && parentId && options.preferredParentId) {
    const fallbackFolder = await ensureDriveMusicFolder(accessToken, 'EQ_ASS_Music').catch(() => null);
    resp = await doUpload(fallbackFolder);
  }
  if (resp.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (resp.status === 403) {
    throw new DriveAuthError('Google Drive upload permission is required. Please sign in again to allow saving music to Drive.');
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google Drive upload failed (HTTP ${resp.status})${errText ? `: ${errText.slice(0, 140)}` : '.'}`);
  }

  const created = (await resp.json()) as { id?: string; name?: string };
  if (!created.id) {
    throw new Error('Google Drive upload did not return a file ID.');
  }
  const uploadedName = created.name || safeName;
  const colabPath = await resolveDriveFileColabPath(accessToken, created.id, uploadedName).catch(
    () => `/content/drive/MyDrive/${uploadedName}`,
  );
  return { id: created.id, name: uploadedName, colabPath };
}
