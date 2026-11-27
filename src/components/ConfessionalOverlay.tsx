interface ConfessionalOverlayProps {
  confessional: { speaker: string; text: string; timing: 'start' | 'end' } | null;
  enabled: boolean;
  onSkip: () => void;
}

export function ConfessionalOverlay({
  confessional,
  enabled,
  onSkip,
}: ConfessionalOverlayProps) {
  if (!enabled || !confessional) return null;

  return (
    <aside
      role="status"
      aria-live="polite"
      data-testid="confessional-overlay"
      className="fixed top-[92px] sm:top-20 left-1/2 -translate-x-1/2 w-[min(480px,92vw)] z-20 pointer-events-auto bg-[#0c0f14]/94 border border-[#d99b43]/55 rounded-md px-3.5 py-2.5 shadow-xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2 text-[10px] font-mono tracking-wider text-[#d99b43] uppercase">
            <span>REC · {confessional.speaker}</span>
          </div>
          <p className="text-xs sm:text-sm text-[#efece6] italic leading-snug">
            “{confessional.text}”
          </p>
        </div>
        <button
          type="button"
          data-testid="confessional-skip-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onSkip();
          }}
          className="shrink-0 min-h-[40px] px-3 py-1.5 text-[11px] font-mono font-semibold rounded border border-white/20 bg-[#151a22] text-[#efece6] hover:border-[#d99b43] hover:text-[#d99b43] transition-colors cursor-pointer"
        >
          Skip
        </button>
      </div>
    </aside>
  );
}
