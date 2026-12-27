import {
  Check,
  Download,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface BgCacheItem {
  id: string;
  name: string;
  folder: string;
  relPath: string;
  kind: 'video' | 'image';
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

interface BgFootageModalProps {
  open: boolean;
  onClose: () => void;
  onUseBackground: (item: AppliedBgSelection) => void;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BgFootageModal({ open, onClose, onUseBackground }: BgFootageModalProps) {
  const [activeTab, setActiveTab] = useState<'cache' | 'search'>('cache');

  // Cached backgrounds state
  const [cacheItems, setCacheItems] = useState<BgCacheItem[]>([]);
  const [loadingCache, setLoadingCache] = useState(false);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [cacheStatus, setCacheStatus] = useState<string | null>(null);
  const [busyDelete, setBusyDelete] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  // Free API search state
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

  const loadCache = useCallback(async () => {
    setLoadingCache(true);
    setCacheError(null);
    try {
      const resp = await fetch('/api/bg-cache');
      const data = (await resp.json().catch(() => ({}))) as { items?: BgCacheItem[]; error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCacheItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : 'Failed to load cached backgrounds.');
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

  const handleDownloadSearchResult = async (cand: StockSearchResult, applyNow: boolean) => {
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
      if (applyNow) {
        onUseBackground({
          id: `${Date.now()}`,
          name: data.filename,
          savedPath: data.savedPath,
          streamUrl: data.streamUrl,
          kind: data.kind === 'video' ? 'video' : 'image',
          sourceLabel: `${cand.provider}: ${data.savedPath}`,
        });
        onClose();
      } else {
        setSearchStatus(`Cached "${data.filename}" inside bg_cache/.`);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Could not save footage.');
    } finally {
      setSavingId(null);
    }
  };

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
              <h2 className="text-sm font-semibold text-[#E6E9ED]">Background &amp; Footage Library</h2>
              <p className="text-[11px] text-[#8B939E]">
                Browse cached clips ready to reuse or search free stock footage platforms.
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
        <div className="flex items-center justify-between gap-3 border-b border-[#262A30] bg-[#16191D] px-5">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveTab('cache')}
              className={`relative py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'cache' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Cached Backgrounds ({cacheItems.length})
              {activeTab === 'cache' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`relative py-2.5 text-xs font-semibold transition-colors ${
                activeTab === 'search' ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Search Free APIs
              {activeTab === 'search' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]" />
              )}
            </button>
          </div>
          {activeTab === 'cache' && (
            <div className="flex items-center gap-2 py-1.5">
              <input
                ref={uploadRef}
                type="file"
                accept="video/*,image/*"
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
                {uploading ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-3 w-3" aria-hidden="true" />
                )}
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
          {activeTab === 'cache' ? (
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
              {loadingCache && cacheItems.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#8B939E]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Scanning bg_cache/, style_cache/, and temp_audio/…</span>
                </div>
              ) : cacheItems.length === 0 ? (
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
                  {cacheItems.map((item) => (
                    <div
                      key={item.relPath}
                      className="flex flex-col overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]"
                    >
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
                          <img
                            src={item.streamUrl}
                            alt={item.name}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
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
                                kind: item.kind,
                                sourceLabel: `Cached: ${item.relPath}`,
                              });
                              onClose();
                            }}
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46]"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>Use as Bg</span>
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
          ) : (
            <div className="space-y-4">
              {/* Provider availability overview (keys configured via server Secrets / .env) */}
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
                      <span
                        className={`font-mono text-[10px] ${
                          p.configured ? 'text-[#9CE3B8]' : 'text-[#F6B86B]'
                        }`}
                      >
                        {p.configured ? 'Ready' : p.envVar ? `Set ${p.envVar}` : 'Key needed'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[#8B939E]">
                      {[p.supportsVideo ? 'Video' : null, p.supportsImage ? 'Image' : null]
                        .filter(Boolean)
                        .join(' + ')}
                      {!p.requiresKey ? ' · No key' : ''}
                    </p>
                  </div>
                ))}
              </div>

              {/* Search bar */}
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
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Search</span>
                </button>
              </div>

              {searchError && (
                <div className="rounded border border-[#6E2D2C] bg-[#2B1718] px-3 py-2 text-xs text-[#F4A6A3]">
                  {searchError}
                </div>
              )}
              {searchWarnings.length > 0 && (
                <div className="rounded border border-[#5A421D] bg-[#241B0E] px-3 py-2 text-[11px] text-[#F6B86B]">
                  {searchWarnings.join(' · ')}
                </div>
              )}
              {searchStatus && (
                <div className="rounded border border-[#2E4D3B] bg-[#14231A] px-3 py-2 text-xs text-[#9CE3B8]">
                  {searchStatus}
                </div>
              )}

              {results.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {results.map((cand) => {
                    const isBusy = savingId === cand.id;
                    return (
                      <div
                        key={cand.id}
                        className="flex flex-col overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]"
                      >
                        <div className="relative aspect-video bg-black">
                          <img
                            src={cand.previewUrl}
                            alt={cand.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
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
                              onClick={() => void handleDownloadSearchResult(cand, true)}
                              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#E86A33] px-2 text-[11px] font-semibold text-[#111315] hover:bg-[#F07A46] disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>Save &amp; Use</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDownloadSearchResult(cand, false)}
                              className="inline-flex h-7 items-center justify-center gap-1 rounded border border-[#2F353F] bg-[#111315] px-2.5 text-[11px] text-[#CBD2DC] hover:bg-[#232830] disabled:opacity-50"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              <span>Cache</span>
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
        </div>
      </div>
    </div>
  );
}
