import { Download, Film } from 'lucide-react';

export type ActiveTab = 'template' | 'youtube' | 'surgery' | 'colab' | 'guide' | 'updates' | 'effects';

interface HeaderProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onOpenBgFootageModal: () => void;
  onDownload: () => void;
  disableDownload: boolean;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; mobileLabel?: string }> = [
  { id: 'template', label: 'Shorts Template', mobileLabel: 'Shorts' },
  { id: 'youtube', label: 'YouTube Template', mobileLabel: 'YouTube' },
  { id: 'surgery', label: 'Surgery', mobileLabel: 'Surgery' },
  { id: 'colab', label: 'Colab & PC', mobileLabel: 'Colab/PC' },
  { id: 'guide', label: 'Guide' },
  { id: 'updates', label: 'Updates' },
  { id: 'effects', label: 'Effects' },
];

export function Header({
  activeTab,
  onTabChange,
  onOpenBgFootageModal,
  onDownload,
  disableDownload,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#262A30] bg-[#111315]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
        {/* Zone 1: Single wordmark */}
        <button
          type="button"
          onClick={() => onTabChange('template')}
          className="whitespace-nowrap shrink-0 text-base font-semibold tracking-tight text-[#E6E9ED] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E86A33]"
        >
          ASS EQ Studio
        </button>

        {/* Zone 2: Primary navigation tabs + Footage & BG popup button (desktop) */}
        <nav
          aria-label="Workspace views"
          className="hidden md:flex items-center gap-6"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onTabChange(item.id)}
                className={`relative h-14 whitespace-nowrap shrink-0 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-[#E86A33] ${
                  isActive ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]"
                  />
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpenBgFootageModal}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#323842] bg-[#181B1F] px-2.5 text-xs font-medium text-[#CBD2DC] transition-colors hover:border-[#E86A33]/70 hover:text-[#E6E9ED]"
          >
            <Film className="h-3.5 w-3.5 text-[#E86A33]" aria-hidden="true" />
            <span>Footage &amp; BG</span>
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onDownload}
            disabled={disableDownload}
            className="inline-flex h-9 items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#E86A33] px-3.5 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E86A33]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download .ass</span>
          </button>
        </div>
      </div>

      {/* Compact mobile tab strip (keeps total sticky height < 12% on 844px screens) */}
      <nav
        aria-label="Mobile workspace views"
        className="flex md:hidden items-center gap-4 border-t border-[#20242A] px-4 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onTabChange(item.id)}
              className={`relative h-9 whitespace-nowrap shrink-0 text-xs font-medium transition-colors ${
                isActive ? 'text-[#E6E9ED]' : 'text-[#8B939E] hover:text-[#CBD2DC]'
              }`}
            >
              {item.mobileLabel ?? item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E86A33]"
                />
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onOpenBgFootageModal}
          className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-[#323842] bg-[#181B1F] px-2 text-[11px] font-medium text-[#CBD2DC]"
        >
          <Film className="h-3 w-3 text-[#E86A33]" aria-hidden="true" />
          <span>BG</span>
        </button>
      </nav>
    </header>
  );
}
