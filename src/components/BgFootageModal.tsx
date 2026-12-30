import {
  Check,
  CloudUpload,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DriveAuthError,
  type DriveBankSubFolder,
  type DriveMediaFile,
  downloadDriveFileAsBlobFile,
  getCachedDriveToken,
  listDriveFootageBankFiles,
  signInToGoogleDrive,
  uploadMediaToDriveBank,
} from '../utils/googleDrive';

export interface BgCacheItem {
  id: string;
  name: string;
  folder: string;
  relPath: string;
  kind: 'video' | 'image' | 'audio';
  sizeBytes: number;
  mtimeMs: number;
  streamUrl: string;
}

export interface AppliedBgSelection {
  id: string;
  name: string;
  savedPath: string;
  streamUrl: string;
  kind: 'video' | 'image';
  sourceLabel?: string;
}

export interface AppliedBgMusicSelection {
  id: string;
  name: string;
  savedPath?: string;
  streamUrl?: string;
  driveColabPath?: string;
  driveFileId?: string;
  directUrl?: string;
  directExt?: string;
  title?: string;
  sourceLabel?: string;
}

interface StockProviderInfo {
  id: string;
  label: string;
  supportsVideo: boolean;
  supportsImage: boolean;
  requiresKey: boolean;
  envVar: string | null;
  configured: boolean;
  note: string;
}

interface StockSearchResult {
  id: string;
  provider: string;
  kind: 'video' | 'image';
  title: string;
  previewUrl: string;
  downloadUrl: string;
  width?: number;
  height?: number;
  durationSec?: number;
  ext: string;
}

interface MusicSearchCandidate {
  id: string;
  provider: string;
  title: string;
  artist?: string;
  durationSec?: number;
  license?: string;
  ext: string;
  downloadUrl: string;
  streamUrl: string;
}

interface DriveBankItem extends DriveMediaFile {
  subFolder: DriveBankSubFolder;
  colabPath: string;
}

interface BgFootageModalProps {
  open: boolean;
  onClose: () => void;
  onUseBackground: (item: AppliedBgSelection) => void;
  onUseBgMusic?: (item: AppliedBgMusicSelection) => void;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function withDriveToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
  let token = getCachedDriveToken();
  if (!token) {
    const auth = await signInToGoogleDrive();
    token = auth.accessToken;
  }
  try {
    return await fn(token);
  } catch (err) {
    if (err instanceof DriveAuthError) {
      const auth = await signInToGoogleDrive();
      return await fn(auth.accessToken);
    }
    throw err;
  }
}

export function BgFootageModal({ open, onClose, onUseBackground, onUseBgMusic }: BgFootageModalProps) {
  const [activeTab, setActiveTab] = useState<'cache' | 'search' | 'music' | 'drive'>('cache');

  // Cached backgrounds & audio state
  const [cacheItems, setCacheItems] = useState<BgCacheItem[]>([]);
  const [loadingCache, setLoadingCache] = useState(false);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [cacheStatus, setCacheStatus] = useState<string | null>(null);
  const [busyDelete, setBusyDelete] = useState<string | null>(null);
  const [busyImportKey, setBusyImportKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  // Free API visual search state
  const [providers, setProviders] = useState<StockProviderInfo[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>('auto');
  const [searchKind, setSearchKind] = useState<'video' | 'image'>('video');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const [results, setResults] = useState<StockSearchResult[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);

  // Playable Music tab state
  const [musicQuery, setMusicQuery] = useState('ambient cinematic drone');
  const [musicProvider, setMusicProvider] = useState<string>('auto');
  const [musicInstrumental, setMusicInstrumental] = useState(true);
  const [musicSearching, setMusicSearching] = useState(false);
  const [musicResults, setMusicResults] = useState<MusicSearchCandidate[]>([]);
  const [musicWarnings, setMusicWarnings] = useState<string[]>([]);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [musicStatus, setMusicStatus] = useState<string | null>(null);
  const [busyMusicId, setBusyMusicId] = useState<string | null>(null);

  // Drive Footage Bank tab state
  const [driveItems, setDriveItems] = useState<DriveBankItem[]>([]);
  const [driveFilter, setDriveFilter] = useState<'all' | DriveBankSubFolder>('all');
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveStatus, setDriveStatus] = useState<string | null>(null);
  const [busyDriveUseId, setBusyDriveUseId] = useState<string | null>(null);

  const loadCache = useCallback(async () => {
    setLoadingCache(true);
    setCacheError(null);
    try {
      const resp = await fetch('/api/bg-cache');
      const data = (await resp.json().catch(() => ({}))) as { items?: BgCacheItem[]; error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCacheItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : 'Failed to load cached media.');
    } finally {
      setLoadingCache(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai/providers');
      if (!resp.ok) return;
      const data = (await resp.json()) as { providers?: StockProviderInfo[] };
      if (Array.isArray(data.providers)) setProviders(data.providers);
    } catch {
      // keep empty list on offline errors
    }
  }, []);

  const loadDriveBank = useCallback(async (sub?: DriveBankSubFolder) => {
    setLoadingDrive(true);
    setDriveError(null);
    setDriveStatus(null);
    try {
      const list = await withDriveToken((token) => listDriveFootageBankFiles(token, sub));
      setDriveItems(list);
      if (list.length === 0) {
        setDriveStatus('No files found in EQ_ASS/footage_bank yet. Use "Import to Drive Bank" on any cached or searched item.');
      }
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to load Drive Footage Bank.');
    } finally {
      setLoadingDrive(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadCache();
    void loadProviders();
  }, [open, loadCache, loadProviders]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const handleUploadToCache = async (file: File) => {
    setUploading(true);
    setCacheError(null);
    setCacheStatus(null);
    try {
      const form = new FormData();
      form.append('media', file, file.name);
      const resp = await fetch('/api/bg-cache/upload', { method: 'POST', body: form });
      const data = (await resp.json().catch(() => ({}))) as { item?: BgCacheItem; error?: string };
      if (!resp.ok || !data.item) throw new Error(data.error || `Upload failed (HTTP ${resp.status}).`);
      setCacheItems((prev) => [data.item!, ...prev.filter((i) => i.relPath !== data.item!.relPath)]);
      setCacheStatus(`Saved "${data.item.name}" to bg_cache/.`);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteCached = async (item: BgCacheItem) => {
    setBusyDelete(item.relPath);
    setCacheError(null);
    setCacheStatus(null);
    try {
      const resp = await fetch(`/api/bg-cache?path=${encodeURIComponent(item.relPath)}`, {
        method: 'DELETE',
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) throw new Error(data.error || `Delete failed (HTTP ${resp.status}).`);
      setCacheItems((prev) => prev.filter((i) => i.relPath !== item.relPath));
      setCacheStatus(`Removed "${item.name}".`);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyDelete(null);
    }
  };

  const handleImportCachedToDrive = async (item: BgCacheItem) => {
    setBusyImportKey(item.relPath);
    setCacheError(null);
    setCacheStatus(null);
    try {
      const resp = await fetch(item.streamUrl);
      if (!resp.ok) throw new Error(`Could not read "${item.name}" from server cache.`);
      const blob = await resp.blob();
      const subFolder: DriveBankSubFolder =
        item.kind === 'video' ? 'videos' : item.kind === 'audio' ? 'music' : 'images';
      const uploaded = await withDriveToken((token) =>
        uploadMediaToDriveBank(token, {
          blob,
          filename: item.name,
          mimeType: blob.type || (item.kind === 'video' ? 'video/mp4' : item.kind === 'audio' ? 'audio/mpeg' : 'image/png'),
          subFolder,
        }),
      );
      setCacheStatus(`Imported "${uploaded.name}" to Drive Footage Bank (${subFolder}).`);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : 'Drive Footage Bank import failed.');
    } finally {
      setBusyImportKey(null);
    }
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchError('Enter a footage search keyword (for example: night rain, mosque dome, dark clouds).');
      return;
    }
    setSearching(true);
    setSearchError(null);
    setSearchWarnings([]);
    setSearchStatus(null);
    try {
      const resp = await fetch('/api/ai/search-background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          provider: selectedProvider,
          useImage: searchKind === 'image',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        candidates?: StockSearchResult[];
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `Search failed (HTTP ${resp.status}).`);
      const list = Array.isArray(data.candidates) ? data.candidates : [];
      setResults(list);
      setSearchWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      if (list.length === 0) {
        setSearchStatus('No results returned. Try another keyword, switch to Image, or configure a free API key on the server.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleDownloadSearchResult = async (cand: StockSearchResult, mode: 'use' | 'cache' | 'drive') => {
    setSavingId(cand.id);
    setSearchError(null);
    setSearchStatus(null);
    try {
      const resp = await fetch('/api/ai/download-background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: cand.downloadUrl,
          title: cand.title,
          ext: cand.ext,
          saveToCache: true,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        filename?: string;
        savedPath?: string;
        streamUrl?: string;
        kind?: 'video' | 'image';
        error?: string;
      };
      if (!resp.ok || !data.savedPath || !data.streamUrl || !data.filename) {
        throw new Error(data.error || `Download failed (HTTP ${resp.status}).`);
      }
      await loadCache();
      if (mode === 'use') {
        onUseBackground({
          id: `${Date.now()}`,
          name: data.filename,
          savedPath: data.savedPath,
          streamUrl: data.streamUrl,
          kind: data.kind === 'video' ? 'video' : 'image',
          sourceLabel: `${cand.provider}: ${data.savedPath}`,
        });
        onClose();
      } else if (mode === 'drive') {
        const mediaResp = await fetch(data.streamUrl);
        if (!mediaResp.ok) throw new Error('Could not read downloaded file for Drive import.');
        const blob = await mediaResp.blob();
        const subFolder: DriveBankSubFolder = data.kind === 'video' ? 'videos' : 'images';
        const uploaded = await withDriveToken((token) =>
          uploadMediaToDriveBank(token, {
            blob,
            filename: data.filename!,
            mimeType: blob.type || (data.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
            subFolder,
          }),
        );
        setSearchStatus(`Imported "${uploaded.name}" to Drive Footage Bank (${subFolder}).`);
      } else {
        setSearchStatus(`Cached "${data.filename}" inside bg_cache/.`);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Could not save footage.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSearchMusic = async () => {
    const trimmed = musicQuery.trim();
    if (!trimmed) {
      setMusicError('Enter a music mood or keyword (for example: ambient drone, soft piano, solemn strings).');
      return;
    }
    setMusicSearching(true);
    setMusicError(null);
    setMusicWarnings([]);
    setMusicStatus(null);
    try {
      const resp = await fetch('/api/ai/search-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          provider: musicProvider,
          instrumentalOnly: musicInstrumental,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        candidates?: MusicSearchCandidate[];
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `Music search failed (HTTP ${resp.status}).`);
      const list = Array.isArray(data.candidates) ? data.candidates : [];
      setMusicResults(list);
      setMusicWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      if (list.length === 0) {
        setMusicStatus('No playable audio tracks returned. Try another keyword.');
      }
    } catch (err) {
      setMusicError(err instanceof Error ? err.message : 'Music search failed.');
    } finally {
      setMusicSearching(false);
    }
  };

  const handleMusicAction = async (cand: MusicSearchCandidate, action: 'use' | 'cache' | 'drive') => {
    setBusyMusicId(cand.id);
    setMusicError(null);
    setMusicStatus(null);
    try {
      if (action === 'use') {
        const resp = await fetch('/api/ai/download-music', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: cand.downloadUrl, title: cand.title, ext: cand.ext }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          filename?: string;
          savedPath?: string;
          streamUrl?: string;
          ext?: string;
        };
        await loadCache();
        onUseBgMusic?.({
          id: `${Date.now()}`,
          name: data.filename || `${cand.title.slice(0, 40).replace(/\s+/g, '_')}${cand.ext || '.mp3'}`,
          savedPath: resp.ok ? data.savedPath : undefined,
          streamUrl: resp.ok ? data.streamUrl : cand.streamUrl,
          directUrl: cand.downloadUrl,
          directExt: data.ext || cand.ext || '.mp3',
          title: cand.title,
          sourceLabel: `${cand.provider}: ${cand.title}`,
        });
        onClose();
        return;
      }

      const resp = await fetch('/api/ai/download-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cand.downloadUrl, title: cand.title, ext: cand.ext }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        filename?: string;
        savedPath?: string;
        streamUrl?: string;
        mime?: string;
        error?: string;
      };
      if (!resp.ok || !data.streamUrl || !data.filename) {
        throw new Error(data.error || `Audio download failed (HTTP ${resp.status}).`);
      }
      await loadCache();

      if (action === 'drive') {
        const audioResp = await fetch(data.streamUrl);
        if (!audioResp.ok) throw new Error('Could not read downloaded audio for Drive import.');
        const blob = await audioResp.blob();
        const uploaded = await withDriveToken((token) =>
          uploadMediaToDriveBank(token, {
            blob,
            filename: data.filename!,
            mimeType: data.mime || blob.type || 'audio/mpeg',
            subFolder: 'music',
          }),
        );
        setMusicStatus(`Imported "${uploaded.name}" to Drive Footage Bank (music).`);
      } else {
        setMusicStatus(`Cached "${data.filename}" inside bg_cache/.`);
      }
    } catch (err) {
      setMusicError(err instanceof Error ? err.message : 'Audio action failed.');
    } finally {
      setBusyMusicId(null);
    }
  };

  const handleUseDriveBankItem = async (item: DriveBankItem) => {
    setBusyDriveUseId(item.id);
    setDriveError(null);
    setDriveStatus(null);
    try {
      const file = await withDriveToken((token) => downloadDriveFileAsBlobFile(token, item));
      if (item.subFolder === 'music') {
        onUseBgMusic?.({
          id: `${Date.now()}`,
          name: item.name,
          driveColabPath: item.colabPath,
          driveFileId: item.id,
          title: item.name,
          sourceLabel: `Drive Bank: ${item.colabPath}`,
        });
        onClose();
        return;
      }
      const form = new FormData();
      form.append('media', file, file.name);
      const resp = await fetch('/api/bg-cache/upload', { method: 'POST', body: form });
      const data = (await resp.json().catch(() => ({}))) as { item?: BgCacheItem; error?: string };
      if (!resp.ok || !data.item) throw new Error(data.error || 'Could not cache Drive asset locally.');
      await loadCache();
      onUseBackground({
        id: `${Date.now()}`,
        name: data.item.name,
        savedPath: data.item.relPath,
        streamUrl: data.item.streamUrl,
        kind: item.subFolder === 'videos' ? 'video' : 'image',
        sourceLabel: `Drive Bank: ${item.colabPath}`,
      });
      onClose();
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to load file from Drive Bank.');
    } finally {
      setBusyDriveUseId(null);
    }
  };

  const cachedAudioItems = cacheItems.filter((i) => i.kind === 'audio');
  const cachedVisualItems = cacheItems.filter((i) => i.kind !== 'audio');
  const visibleDriveItems = driveFilter === 'all' ? driveItems : driveItems.filter((d) => d.subFolder === driveFilter);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Background and Footage Library"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#2C323B] bg-[#14171B] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#262A30] bg-[#181B1F] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Film className="h-4.5 w-4.5 text-[#E86A33]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[#E6E9ED]">Background, Music &amp; Footage Library</h2>
              <p className="text-[11px] text-[#8B939E]">
                Browse cached clips, search free footage &amp; playable music, and import reusable assets to your Drive Footage Bank.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#2F353F] bg-[#111315] text-[#CBD2DC] hover:bg-[#232830]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] bg-[#16191D] px-5">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveTab('cache')}
              className={`relative py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'cache' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Cached ({cachedVisualItems.length})
              {activeTab === 'cache' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`relative py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'search' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Search Free APIs
              {activeTab === 'search' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('music')}
              className={`relative inline-flex items-center gap-1.5 py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'music' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              <Music className="h-3 w-3" aria-hidden="true" />
              <span>Music ({cachedAudioItems.length})</span>
              {activeTab === 'music' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('drive');
                if (driveItems.length === 0 && !loadingDrive && getCachedDriveToken()) {
                  void loadDriveBank();
                }
              }}
              className={`relative inline-flex items-center gap-1.5 py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'drive' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              <HardDrive className="h-3 w-3" aria-hidden="true" />
              <span>Drive Bank</span>
              {activeTab === 'drive' && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />}
            </button>
          </div>
          {(activeTab === 'cache' || activeTab === 'music') && (
            <div className="flex items-center gap-2 py-1.5">
              <input
                ref={uploadRef}
                type="file"
                accept="video/*,image/*,audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadToCache(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => uploadRef.current?.click()}
                className="inline-flex h-7 items-center gap-1.5 rounded border border-[#323842] bg-[#1E232A] px-2.5 text-[11px] font-medium text-[#E6E9ED] hover:bg-[#272D36] disabled:opacity-50"
              >
                {uploading ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Upload className="h-3 w-3" aria-hidden="true" />}
                <span>Add to cache</span>
              </button>
              <button
                type="button"
                disabled={loadingCache}
                onClick={() => void loadCache()}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-2.5 text-[11px] text-[#CBD2DC] hover:bg-[#22272F] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingCache ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="studio-scroll flex-1 overflow-y-auto p-5">
          {activeTab === 'cache' && (
            <div className="space-y-3">
              {cacheError && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">
                  {cacheError}
                </div>
              )}
              {cacheStatus && (
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">
                  {cacheStatus}
                </div>
              )}
              {loadingCache && cachedVisualItems.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#8B939E]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Scanning bg_cache/, style_cache/, and temp_audio/…</span>
                </div>
              ) : cachedVisualItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#2E343D] bg-[#111315] px-6 py-14 text-center">
                  <FolderOpen className="mb-2 h-7 w-7 text-[#5E6774]" aria-hidden="true" />
                  <p className="text-xs font-semibold text-[#CBD2DC]">No cached backgrounds yet</p>
                  <p className="mt-1 max-w-md text-[11px] text-[#8B939E]">
                    Upload local footage with <span className="font-mono text-[#CBD2DC]">Add to cache</span> or switch to{' '}
                    <span className="font-mono text-[#CBD2DC]">Search Free APIs</span> to save stock clips into{' '}
                    <span className="font-mono">bg_cache/</span>.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {cachedVisualItems.map((item) => (
                    <div key={item.relPath} className="flex flex-col overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
                      <div className="relative aspect-video bg-black">
                        {item.kind === 'video' ? (
                          <video
                            src={item.streamUrl}
                            preload="metadata"
                            muted
                            loop
                            playsInline
                            onMouseEnter={(e) => {
                              void e.currentTarget.play().catch(() => undefined);
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.pause();
                            }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <img src={item.streamUrl} alt={item.name} loading="lazy" className="h-full w-full object-cover" />
                        )}
                        <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-[#E6E9ED]">
                          {item.kind === 'video' ? 'VIDEO' : 'IMAGE'} · {item.folder}
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#E6E9ED]" title={item.name}>
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-[#8B939E]">
                            {formatSize(item.sizeBytes)} · {item.relPath}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onUseBackground({
                                id: `${Date.now()}`,
                                name: item.name,
                                savedPath: item.relPath,
                                streamUrl: item.streamUrl,
                                kind: item.kind === 'video' ? 'video' : 'image',
                                sourceLabel: `Cached: ${item.relPath}`,
                              });
                              onClose();
                            }}
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Use as Bg</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyImportKey === item.relPath}
                            onClick={() => void handleImportCachedToDrive(item)}
                            title="Import to Drive Footage Bank"
                            aria-label={`Import ${item.name} to Drive Bank`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2F353F] bg-[#111315] text-[#F6B86B] hover:bg-[#232830] disabled:opacity-50"
                          >
                            {busyImportKey === item.relPath ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <CloudUpload className="h-3 w-3" aria-hidden="true" />
                            )}
                          </button>
                          <a
                            href={item.streamUrl}
                            download={item.name}
                            title="Download cached file"
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2F353F] bg-[#111315] text-[#CBD2DC] hover:bg-[#232830]"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            disabled={busyDelete === item.relPath}
                            onClick={() => void handleDeleteCached(item)}
                            title="Delete from cache"
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#6E2D2C] bg-[#2B1718] text-[#F4A6A3] hover:bg-[#3A1D1E] disabled:opacity-50"
                          >
                            {busyDelete === item.relPath ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'search' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className={`rounded-md border px-3 py-2 text-[11px] ${
                      p.configured
                        ? 'border-[#2E4D3B] bg-[#14231A]/70 text-[#CBD2DC]'
                        : 'border-[#2A3038] bg-[#181B1F] text-[#9AA2AE]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#E6E9ED]">{p.label}</span>
                      <span className={`font-mono text-[10px] ${p.configured ? 'text-[#9CE3B8]' : 'text-[#F6B86B]'}`}>
                        {p.configured ? 'Ready' : p.envVar ? `Set ${p.envVar}` : 'Key needed'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[#8B939E]">
                      {[p.supportsVideo ? 'Video' : null, p.supportsImage ? 'Image' : null].filter(Boolean).join(' + ')}
                      {!p.requiresKey ? ' · No key' : ''}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearch();
                  }}
                  placeholder="Search free footage (e.g. night rain, dark clouds, candle, mosque)..."
                  className="h-9 min-w-[220px] flex-1 rounded-md border border-[#2F353F] bg-[#111315] px-3 text-xs text-[#E6E9ED] placeholder-[#66707D] focus:border-[#E86A33] focus:outline-none"
                />
                <select
                  aria-label="Footage provider"
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  className="h-9 rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                >
                  <option value="auto">All Ready Platforms</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} {p.configured ? '' : '(key needed)'}
                    </option>
                  ))}
                </select>
                <div className="inline-flex h-9 items-center rounded-md border border-[#2F353F] bg-[#111315] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSearchKind('video')}
                    className={`inline-flex h-8 items-center gap-1 rounded px-2.5 ${
                      searchKind === 'video' ? 'bg-[#2A3038] text-[#E6E9ED]' : 'text-[#8B939E]'
                    }`}
                  >
                    <Film className="h-3 w-3" aria-hidden="true" />
                    <span>Video</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSearchKind('image')}
                    className={`inline-flex h-8 items-center gap-1 rounded px-2.5 ${
                      searchKind === 'image' ? 'bg-[#2A3038] text-[#E6E9ED]' : 'text-[#8B939E]'
                    }`}
                  >
                    <ImageIcon className="h-3 w-3" aria-hidden="true" />
                    <span>Image</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={searching}
                  onClick={() => void handleSearch()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#E86A33] px-4 text-xs font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                >
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>Search</span>
                </button>
              </div>

              {searchError && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">{searchError}</div>
              )}
              {searchWarnings.length > 0 && (
                <div className="rounded border border-[#5A421D] bg-[#241B0E] px-3 py-2 text-[11px] text-[#F6B86B]">
                  {searchWarnings.join(' · ')}
                </div>
              )}
              {searchStatus && (
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">{searchStatus}</div>
              )}

              {results.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {results.map((cand) => {
                    const isBusy = savingId === cand.id;
                    return (
                      <div key={cand.id} className="flex flex-col overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
                        <div className="relative aspect-video bg-black">
                          <img src={cand.previewUrl} alt={cand.title} loading="lazy" className="h-full w-full object-cover" />
                          <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#E6E9ED]">
                            {cand.provider} · {cand.kind}
                            {cand.durationSec ? ` · ${Math.round(cand.durationSec)}s` : ''}
                          </span>
                        </div>
                        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                          <p className="line-clamp-2 text-xs text-[#E6E9ED]">{cand.title}</p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDownloadSearchResult(cand, 'use')}
                              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                            >
                              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
                              <span>Save &amp; Use</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDownloadSearchResult(cand, 'drive')}
                              title="Import to Drive Footage Bank"
                              className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#F6B86B] hover:bg-[#232830] disabled:opacity-50"
                            >
                              <CloudUpload className="h-3 w-3" aria-hidden="true" />
                              <span>Drive</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDownloadSearchResult(cand, 'cache')}
                              title="Save to local bg_cache/"
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2F353F] bg-[#111315] text-[#CBD2DC] hover:bg-[#232830] disabled:opacity-50"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'music' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                <input
                  type="text"
                  value={musicQuery}
                  onChange={(e) => setMusicQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchMusic();
                  }}
                  placeholder="Search free instrumental tracks (e.g. ambient drone, soft piano, cinematic strings)..."
                  className="h-9 min-w-[220px] flex-1 rounded-md border border-[#2F353F] bg-[#111315] px-3 text-xs text-[#E6E9ED] placeholder-[#66707D] focus:border-[#E86A33] focus:outline-none"
                />
                <select
                  aria-label="Music provider"
                  value={musicProvider}
                  onChange={(e) => setMusicProvider(e.target.value)}
                  className="h-9 rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-xs text-[#E6E9ED] focus:border-[#E86A33] focus:outline-none"
                >
                  <option value="auto">All Ready (No key)</option>
                  <option value="wikimedia">Wikimedia Commons</option>
                  <option value="archive">Internet Archive</option>
                  <option value="freesound">Freesound (key)</option>
                  <option value="jamendo">Jamendo (key)</option>
                </select>
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-[#2F353F] bg-[#111315] px-2.5 text-[11px] text-[#CBD2DC]">
                  <input
                    type="checkbox"
                    checked={musicInstrumental}
                    onChange={(e) => setMusicInstrumental(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E86A33]"
                  />
                  <span>Instrumental</span>
                </label>
                <button
                  type="button"
                  disabled={musicSearching}
                  onClick={() => void handleSearchMusic()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#E86A33] px-4 text-xs font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                >
                  {musicSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>Find Music</span>
                </button>
              </div>

              {musicError && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">{musicError}</div>
              )}
              {musicWarnings.length > 0 && (
                <div className="rounded border border-[#5A421D] bg-[#241B0E] px-3 py-2 text-[11px] text-[#F6B86B]">
                  {musicWarnings.join(' · ')}
                </div>
              )}
              {musicStatus && (
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">{musicStatus}</div>
              )}

              {musicResults.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#8B939E]">
                    Playable Search Results ({musicResults.length})
                  </h3>
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {musicResults.map((cand) => {
                      const isBusy = busyMusicId === cand.id;
                      return (
                        <div key={cand.id} className="space-y-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-[#E6E9ED]" title={cand.title}>
                                {cand.title}
                              </p>
                              <p className="mt-0.5 font-mono text-[10px] text-[#8B939E]">
                                {cand.provider}
                                {cand.artist ? ` · ${cand.artist}` : ''}
                                {cand.durationSec ? ` · ${Math.round(cand.durationSec)}s` : ''}
                                {cand.license ? ` · ${cand.license}` : ''}
                              </p>
                            </div>
                          </div>
                          <audio controls preload="none" src={cand.streamUrl} className="h-8 w-full" />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMusicAction(cand, 'use')}
                              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                            >
                              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
                              <span>Use as BG Music</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMusicAction(cand, 'drive')}
                              className="inline-flex h-7 items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#F6B86B] hover:bg-[#232830] disabled:opacity-50"
                            >
                              <CloudUpload className="h-3 w-3" aria-hidden="true" />
                              <span>Drive Bank</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMusicAction(cand, 'cache')}
                              title="Save to local cache"
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#2F353F] bg-[#111315] text-[#CBD2DC] hover:bg-[#232830] disabled:opacity-50"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#8B939E]">
                  Cached Music ({cachedAudioItems.length})
                </h3>
                {cachedAudioItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#2E343D] bg-[#111315] px-4 py-6 text-center text-[11px] text-[#8B939E]">
                    No cached audio tracks yet. Search above or click <span className="font-mono text-[#CBD2DC]">Add to cache</span> to upload MP3/WAV/OGG files.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {cachedAudioItems.map((item) => (
                      <div key={item.relPath} className="space-y-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#E6E9ED]" title={item.name}>
                            {item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-[#8B939E]">
                            {formatSize(item.sizeBytes)} · {item.relPath}
                          </p>
                        </div>
                        <audio controls preload="none" src={item.streamUrl} className="h-8 w-full" />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onUseBgMusic?.({
                                id: `${Date.now()}`,
                                name: item.name,
                                savedPath: item.relPath,
                                streamUrl: item.streamUrl,
                                title: item.name,
                                sourceLabel: `Cached: ${item.relPath}`,
                              });
                              onClose();
                            }}
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Use as BG Music</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyImportKey === item.relPath}
                            onClick={() => void handleImportCachedToDrive(item)}
                            title="Import to Drive Footage Bank"
                            className="inline-flex h-7 items-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-2 text-[11px] text-[#F6B86B] hover:bg-[#232830] disabled:opacity-50"
                          >
                            {busyImportKey === item.relPath ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <CloudUpload className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span>Import to Drive Bank</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyDelete === item.relPath}
                            onClick={() => void handleDeleteCached(item)}
                            title="Delete from cache"
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#6E2D2C] bg-[#2B1718] text-[#F4A6A3] hover:bg-[#3A1D1E] disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'drive' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                <div>
                  <p className="text-xs font-semibold text-[#E6E9ED]">Google Drive Footage Bank</p>
                  <p className="font-mono text-[10px] text-[#8B939E]">
                    EQ_ASS/footage_bank/&lt;videos | images | music&gt;
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Drive bank folder filter"
                    value={driveFilter}
                    onChange={(e) => setDriveFilter(e.target.value as 'all' | DriveBankSubFolder)}
                    className="h-8 rounded border border-[#2F353F] bg-[#111315] px-2 text-xs text-[#E6E9ED]"
                  >
                    <option value="all">All folders</option>
                    <option value="videos">videos/</option>
                    <option value="images">images/</option>
                    <option value="music">music/</option>
                  </select>
                  <button
                    type="button"
                    disabled={loadingDrive}
                    onClick={() => void loadDriveBank(driveFilter === 'all' ? undefined : driveFilter)}
                    className="inline-flex h-8 items-center gap-1.5 rounded bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                  >
                    {loadingDrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{driveItems.length > 0 ? 'Refresh Drive Bank' : 'Connect & Load'}</span>
                  </button>
                </div>
              </div>

              {driveError && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">{driveError}</div>
              )}
              {driveStatus && (
                <div className="rounded border border-[#2E343D] bg-[#181B1F] px-3 py-2 text-xs text-[#CBD2DC]">{driveStatus}</div>
              )}

              {visibleDriveItems.length === 0 && !loadingDrive ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#2E343D] bg-[#111315] px-6 py-12 text-center">
                  <HardDrive className="mb-2 h-7 w-7 text-[#5E6774]" aria-hidden="true" />
                  <p className="text-xs font-semibold text-[#CBD2DC]">Load your reusable Drive Footage Bank</p>
                  <p className="mt-1 max-w-md text-[11px] text-[#8B939E]">
                    Click <span className="font-semibold text-[#E6E9ED]">Connect &amp; Load</span> to browse assets saved in{' '}
                    <span className="font-mono">EQ_ASS/footage_bank</span>, or click{' '}
                    <span className="font-semibold text-[#F6B86B]">Import to Drive Bank</span> from Cached, Search, or Music.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleDriveItems.map((item) => {
                    const isBusy = busyDriveUseId === item.id;
                    return (
                      <div key={item.id} className="flex flex-col justify-between gap-2 rounded-lg border border-[#262A30] bg-[#181B1F] p-3">
                        <div className="min-w-0">
                          <span className="rounded bg-[#111315] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[#F6B86B]">
                            {item.subFolder}
                          </span>
                          <p className="mt-1.5 truncate text-xs font-medium text-[#E6E9ED]" title={item.name}>
                            {item.name}
                          </p>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-[#8B939E]" title={item.colabPath}>
                            {item.colabPath}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUseDriveBankItem(item)}
                          className="inline-flex h-7 w-full items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
                          <span>{item.subFolder === 'music' ? 'Use as BG Music' : 'Use as Bg'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
