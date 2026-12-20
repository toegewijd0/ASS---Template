import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import type { EqualizerConfig, GeneratedAssResult } from '../types/equalizer';
import { formatBytes } from '../utils/assGenerator';

interface AssOutputViewProps {
  config: EqualizerConfig;
  result: GeneratedAssResult;
  onDownload: () => void;
}

type CopyTarget = 'dialogues' | 'style' | 'full' | null;

export function AssOutputView({ config, result, onDownload }: AssOutputViewProps) {
  const [viewMode, setViewMode] = useState<'dialogues' | 'full'>('dialogues');
  const [copied, setCopied] = useState<CopyTarget>(null);

  const handleCopy = async (target: Exclude<CopyTarget, null>, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for restricted iframe clipboard permissions
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopied(target);
    window.setTimeout(() => setCopied((prev) => (prev === target ? null : prev)), 2200);
  };

  const fullText = viewMode === 'dialogues' ? result.dialogueLines : result.fullAss;
  const splitLines = fullText.split('\n');
  const previewCap = 120;
  const isTruncated = splitLines.length > previewCap;
  const previewText = isTruncated ? splitLines.slice(0, previewCap).join('\n') : fullText;

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#262A30] pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#E6E9ED]">
            Generated Aegisub (.ass) Output
          </h1>
          <p className="mt-1 font-mono text-xs text-[#8B939E] tabular-nums">
            {result.lineCount.toLocaleString()} Dialogue lines · {result.frameCount} frames ·{' '}
            {formatBytes(result.byteSize)} · {result.startAssTime} → {result.endAssTime}
            {result.mergedCount > 0 ? ` · ${result.mergedCount} silent frames merged` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleCopy('dialogues', result.dialogueLines)}
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
          >
            {copied === 'dialogues' ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copied === 'dialogues' ? 'Copied Dialogue Lines' : 'Copy Dialogue Lines'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleCopy('full', result.fullAss)}
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#323842] bg-[#181B1F] px-3.5 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
          >
            {copied === 'full' ? (
              <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copied === 'full' ? 'Copied Full .ass' : 'Copy Full .ass'}</span>
          </button>

          <button
            type="button"
            onClick={onDownload}
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#323842] bg-[#181B1F] px-3.5 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download .ass</span>
          </button>
        </div>
      </div>

      {/* Paste workflow steps */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4">
          <p className="text-xs font-semibold text-[#E86A33]">01. Add the Style line</p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#A3ABB8]">
            Paste the <span className="font-mono text-[#E6E9ED]">Style: {config.styleName}</span>{' '}
            line below into the <span className="font-mono text-[#E6E9ED]">[V4+ Styles]</span>{' '}
            section of your main <span className="font-mono text-[#E6E9ED]">.ass</span> file.
          </p>
        </div>
        <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4">
          <p className="text-xs font-semibold text-[#E86A33]">02. Paste the Dialogue lines</p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#A3ABB8]">
            Copy all <span className="font-mono text-[#E6E9ED]">Dialogue:</span> rows into your{' '}
            <span className="font-mono text-[#E6E9ED]">[Events]</span> block. They carry{' '}
            <span className="font-mono text-[#E6E9ED]">Layer: {config.layer}</span> so subtitles on
            higher layers stay cleanly on top.
          </p>
        </div>
        <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4">
          <p className="text-xs font-semibold text-[#E86A33]">03. Match PlayRes</p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#A3ABB8]">
            Make sure your main script uses{' '}
            <span className="font-mono text-[#E6E9ED]">
              PlayResX: {config.playResX} / PlayResY: {config.playResY}
            </span>{' '}
            so the equalizer lands at the exact coordinates you previewed.
          </p>
        </div>
      </div>

      {/* Style line quick copy */}
      <div className="rounded-lg border border-[#262A30] bg-[#181B1F] p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xs font-semibold text-[#E6E9ED]">
            Style line for [V4+ Styles]
          </h2>
          <button
            type="button"
            onClick={() => handleCopy('style', result.styleLine)}
            className="inline-flex h-7 items-center gap-1.5 rounded border border-[#323842] bg-[#111315] px-2.5 text-[11px] font-medium text-[#CBD2DC] transition-colors hover:border-[#4A5362] hover:text-white"
          >
            {copied === 'style' ? (
              <Check className="h-3 w-3 text-[#5FD18B]" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{copied === 'style' ? 'Copied' : 'Copy Style'}</span>
          </button>
        </div>
        <pre className="studio-scroll mt-2.5 overflow-x-auto rounded-md border border-[#262A30] bg-[#111315] p-3 font-mono text-[11px] leading-relaxed text-[#D4DBE5]">
          {result.styleLine}
        </pre>
      </div>

      {/* Main output code preview */}
      <div className="rounded-lg border border-[#262A30] bg-[#181B1F] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-4 py-2.5">
          <div className="flex items-center gap-1 rounded-md bg-[#111315] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('dialogues')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'dialogues'
                  ? 'bg-[#262B33] text-[#E6E9ED]'
                  : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Dialogue lines only
            </button>
            <button
              type="button"
              onClick={() => setViewMode('full')}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'full'
                  ? 'bg-[#262B33] text-[#E6E9ED]'
                  : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              Full .ass script
            </button>
          </div>
          {isTruncated && (
            <span className="font-mono text-[11px] text-[#8B939E] tabular-nums">
              Showing first {previewCap} of {splitLines.length.toLocaleString()} lines (Copy /
              Download exports all lines)
            </span>
          )}
        </div>
        <pre
          data-testid="ass-code-preview"
          className="studio-scroll max-h-[460px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]"
        >
          {previewText}
        </pre>
      </div>
    </div>
  );
}
