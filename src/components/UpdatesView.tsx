import { Check, Copy, ExternalLink, Heart, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { GITHUB_REPO_URL } from '../utils/shortsEngine';

export const APP_VERSION = '1.2.0';

// Replace this placeholder with your real Bitcoin wallet address before publishing.
export const BTC_WALLET_ADDRESS = 'ADD_YOUR_BTC_WALLET_ADDRESS_HERE';

interface UpdateCheckResult {
  ok: boolean;
  source?: 'release' | 'commit';
  latestVersion?: string;
  url?: string;
  publishedAt?: string | null;
  notes?: string;
  error?: string;
}

export function UpdatesView() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [copiedBtc, setCopiedBtc] = useState(false);

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      const resp = await fetch('/api/check-update');
      const data = (await resp.json()) as UpdateCheckResult;
      setResult(data);
    } catch {
      setResult({
        ok: false,
        error: 'Could not connect to the local server to check GitHub.',
        url: GITHUB_REPO_URL,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleCopyBtc = async () => {
    try {
      await navigator.clipboard.writeText(BTC_WALLET_ADDRESS);
    } catch {
      const area = document.createElement('textarea');
      area.value = BTC_WALLET_ADDRESS;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedBtc(true);
    window.setTimeout(() => setCopiedBtc(false), 2000);
  };

  const isPlaceholderWallet = BTC_WALLET_ADDRESS.includes('ADD_YOUR_BTC_WALLET');
  const isUpToDate =
    result?.ok &&
    result.source === 'release' &&
    result.latestVersion?.replace(/^v/i, '') === APP_VERSION;

  return (
    <div className="mx-auto max-w-[920px] px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-[#E6E9ED]">
          Updates &amp; Support
        </h1>
        <p className="mt-1 text-xs text-[#8B939E]">
          Check the GitHub repository for newer releases or support ongoing development.
        </p>
      </div>

      {/* App version & update check card */}
      <section className="rounded-lg border border-[#262A30] bg-[#181B1F] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#8B939E]">Installed version</div>
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono text-xl font-semibold text-[#E6E9ED]">
                v{APP_VERSION}
              </span>
              <span className="text-xs text-[#8B939E]">ASS EQ Studio</span>
            </div>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-[#E86A33] hover:text-[#F6B86B]"
            >
              <span className="font-mono">{GITHUB_REPO_URL}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>

          <button
            type="button"
            onClick={() => void handleCheckUpdate()}
            disabled={checking}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-[#E86A33] px-4 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:opacity-50"
          >
            {checking ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{checking ? 'Checking GitHub…' : 'Check for updates'}</span>
          </button>
        </div>

        {result && (
          <div
            className={`rounded-md border px-4 py-3 text-xs space-y-1.5 ${
              !result.ok
                ? 'border-[#6E2D2C] bg-[#2B1718] text-[#F4A6A3]'
                : isUpToDate
                  ? 'border-[#2E4D3B] bg-[#14231A] text-[#9CE3B8]'
                  : 'border-[#5D4424] bg-[#231B12] text-[#F6D39A]'
            }`}
          >
            {!result.ok ? (
              <div className="font-medium">Could not check updates: {result.error}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {result.source === 'release'
                      ? isUpToDate
                        ? `You are up to date (latest release: ${result.latestVersion})`
                        : `New release available: ${result.latestVersion}`
                      : `Latest commit on GitHub: ${result.latestVersion}`}
                  </span>
                  {result.publishedAt && (
                    <span className="font-mono text-[11px] opacity-80">
                      {new Date(result.publishedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
                {result.notes && (
                  <p className="text-[11px] opacity-90 whitespace-pre-wrap">{result.notes}</p>
                )}
                {result.url && (
                  <a
                    href={result.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 pt-0.5 text-[11px] font-medium underline underline-offset-2"
                  >
                    <span>View on GitHub</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </>
            )}
          </div>
        )}

        <div className="rounded-md border border-[#262A30] bg-[#111315] px-4 py-3 text-[11px] text-[#9AA2AE]">
          To update your local PC copy: download the latest ZIP from GitHub (or run{' '}
          <span className="font-mono text-[#E6E9ED]">git pull</span>), keep your{' '}
          <span className="font-mono text-[#E6E9ED]">style_cache/</span> and{' '}
          <span className="font-mono text-[#E6E9ED]">temp_audio/</span> folders intact, and relaunch.
        </div>
      </section>

      {/* Support / Donation card */}
      <section className="rounded-lg border border-[#262A30] bg-[#181B1F] p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#3B2E26] bg-[#241B15]">
            <Heart className="h-4 w-4 text-[#E86A33]" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#E6E9ED]">Support Development</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#9AA2AE]">
              If ASS EQ Studio saves you time creating audio visualizers, Shorts templates, and
              subtitle workflows, consider supporting future updates with a Bitcoin donation. Thank you!
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-medium text-[#8B939E]">Bitcoin (BTC) wallet address</div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-[220px] overflow-x-auto rounded-md border border-[#2E343D] bg-[#111315] px-3 py-2.5 font-mono text-xs text-[#E6E9ED]">
              {BTC_WALLET_ADDRESS}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyBtc()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-[#323842] bg-[#1A1E24] px-3.5 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#242A32]"
            >
              {copiedBtc ? (
                <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedBtc ? 'Copied' : 'Copy address'}</span>
            </button>
          </div>
          {isPlaceholderWallet && (
            <p className="text-[11px] text-[#F6B86B]">
              Placeholder active — update <span className="font-mono">BTC_WALLET_ADDRESS</span> in{' '}
              <span className="font-mono">src/components/UpdatesView.tsx</span> with your real Bitcoin address.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
