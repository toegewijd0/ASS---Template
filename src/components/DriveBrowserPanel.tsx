import { type User } from 'firebase/auth';
import { Film, Music2, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatBytes } from '../utils/assGenerator';
import {
  DriveAuthError,
  type DriveMediaFile,
  downloadDriveFileAsBlobFile,
  initDriveAuth,
  listDriveMediaFiles,
  signInToGoogleDrive,
  signOutGoogleDrive,
} from '../utils/googleDrive';

interface DriveBrowserPanelProps {
  onSelectFile: (file: File) => void;
  disabled: boolean;
}

export function DriveBrowserPanel({ onSelectFile, disabled }: DriveBrowserPanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [files, setFiles] = useState<DriveMediaFile[]>([]);
  const [search, setSearch] = useState('');
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);

  const loadFiles = useCallback(async (accessToken: string, query: string) => {
    setIsLoadingFiles(true);
    setDriveError(null);
    try {
      const items = await listDriveMediaFiles(accessToken, query);
      setFiles(items);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setToken(null);
        setUser(null);
        setFiles([]);
        setAuthNotice(err.message);
      } else {
        setDriveError(err instanceof Error ? err.message : 'Failed to list Google Drive files.');
      }
    } finally {
      setIsLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setIsCheckingAuth(false);
        void loadFiles(accessToken, '');
      },
      () => {
        setUser(null);
        setToken(null);
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, [loadFiles]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    setDriveError(null);
    try {
      const session = await signInToGoogleDrive();
      setUser(session.user);
      setToken(session.accessToken);
      await loadFiles(session.accessToken, search);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      const message = err instanceof Error ? err.message : '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthNotice('Sign-in popup was closed before completing. Please try again.');
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice('Pop-up was blocked by the browser. Please allow pop-ups for this site and try again.');
      } else if (message) {
        setAuthNotice(`Google Drive sign-in failed: ${message}`);
      } else {
        setAuthNotice('Sign-in failed. Please allow pop-ups and try again.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutGoogleDrive();
    setUser(null);
    setToken(null);
    setFiles([]);
    setDriveError(null);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    void loadFiles(token, search);
  };

  const handleImport = async (item: DriveMediaFile) => {
    if (!token || disabled || downloadingId) return;
    setDownloadingId(item.id);
    setDriveError(null);
    try {
      const downloaded = await downloadDriveFileAsBlobFile(token, item);
      onSelectFile(downloaded);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setToken(null);
        setUser(null);
        setFiles([]);
        setAuthNotice(err.message);
      } else {
        setDriveError(err instanceof Error ? err.message : 'Could not import file from Drive.');
      }
    } finally {
      setDownloadingId(null);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="py-5 text-center text-xs text-[#8B939E]">
        Checking Google Drive connection…
      </div>
    );
  }

  if (!token || !user) {
    return (
      <div className="flex flex-col items-start gap-3 py-1">
        <p className="text-xs leading-relaxed text-[#A3ABB8]">
          Connect Google Drive to browse and import your private audio or video files. Videos are
          automatically extracted with <span className="font-mono text-[#E6E9ED]">ffmpeg -c:a copy</span>.
        </p>

        {authNotice && (
          <div className="w-full rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">
            {authNotice}
          </div>
        )}

        <button
          type="button"
          onClick={handleSignIn}
          disabled={isSigningIn}
          className="inline-flex h-10 items-center gap-2.5 rounded-md border border-[#DADCE0] bg-white px-4 text-xs font-medium text-[#1F1F1F] transition-colors hover:bg-[#F1F3F4] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 48 48"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </svg>
          <span>{isSigningIn ? 'Connecting…' : 'Sign in with Google'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="truncate text-[#A3ABB8]">
          Connected as <span className="font-medium text-[#E6E9ED]">{user.email}</span>
        </span>
        <button
          type="button"
          onClick={handleSignOut}
          className="text-[11px] font-medium text-[#9AA2AE] underline-offset-2 hover:text-[#E6E9ED] hover:underline"
        >
          Disconnect
        </button>
      </div>

      <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]"
            aria-hidden="true"
          />
          <input
            type="text"
            placeholder="Search audio or video files in Drive…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-full rounded-md border border-[#2F353F] bg-[#111315] pl-8 pr-3 text-xs text-[#E6E9ED] placeholder:text-[#5B636E] focus:border-[#E86A33] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={isLoadingFiles}
          className="h-8 rounded-md border border-[#323842] bg-[#1F2329] px-2.5 text-xs font-medium text-[#E6E9ED] hover:bg-[#262B33] disabled:opacity-50"
        >
          Search
        </button>
        <button
          type="button"
          aria-label="Refresh Google Drive files"
          onClick={() => void loadFiles(token, search)}
          disabled={isLoadingFiles}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#323842] bg-[#1F2329] text-[#CBD2DC] hover:bg-[#262B33] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoadingFiles ? 'animate-spin' : ''}`} aria-hidden="true" />
        </button>
      </form>

      {driveError && (
        <div
          role="alert"
          className="rounded-md border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]"
        >
          {driveError}
        </div>
      )}

      <div className="studio-scroll max-h-48 overflow-y-auto rounded-md border border-[#262A30] bg-[#111315]">
        {isLoadingFiles ? (
          <div className="divide-y divide-[#1E2228]">
            {[1, 2, 3].map((row) => (
              <div key={row} className="flex items-center justify-between px-3 py-2.5">
                <div className="h-3 w-48 animate-pulse rounded bg-[#22262C]" />
                <div className="h-3 w-12 animate-pulse rounded bg-[#22262C]" />
              </div>
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-[#8B939E]">
            No audio or video files found in your Google Drive.
          </div>
        ) : (
          <ul className="divide-y divide-[#1E2228]">
            {files.map((item) => {
              const isVideo = item.mimeType.startsWith('video/');
              const isBusy = downloadingId === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={disabled || downloadingId !== null}
                    onClick={() => void handleImport(item)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors hover:bg-[#1C2026] disabled:opacity-50"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isVideo ? (
                        <Film className="h-3.5 w-3.5 shrink-0 text-[#E86A33]" aria-hidden="true" />
                      ) : (
                        <Music2 className="h-3.5 w-3.5 shrink-0 text-[#9AA2AE]" aria-hidden="true" />
                      )}
                      <span className="truncate text-[#E6E9ED]">{item.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-[#8B939E] tabular-nums">
                      <span>{isBusy ? 'Importing…' : isVideo ? 'Video · -c copy' : 'Audio'}</span>
                      {item.size && <span>· {formatBytes(Number(item.size))}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
