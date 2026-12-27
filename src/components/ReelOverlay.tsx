import { useSettings } from '../state/settings';

export function InstaGradient({ size = 110 }: { size?: number }) {
  const id = 'ig-grad-' + size;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#feda75" />
          <stop offset="0.28" stopColor="#fa7e1e" />
          <stop offset="0.52" stopColor="#d62976" />
          <stop offset="0.76" stopColor="#962fbf" />
          <stop offset="1" stopColor="#4f5bd5" />
        </linearGradient>
      </defs>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.8" stroke={`url(#${id})`} strokeWidth="2.1" />
      <circle cx="12" cy="12" r="4.5" stroke={`url(#${id})`} strokeWidth="2.1" />
      <circle cx="17.5" cy="6.5" r="1.35" fill={`url(#${id})`} />
    </svg>
  );
}

/**
 * Reel overlay — reproduces the Instagram Reel framing of the reference clips:
 * hook caption at the top, creator handle with IG glyph, and an end card.
 */
export function ReelOverlay({ endCard, onDismissEndCard }: { endCard: boolean; onDismissEndCard: () => void }) {
  const s = useSettings();
  if (!s.reelMode) return null;
  return (
    <div className={`reel-overlay ${endCard ? 'reel-endcard-on' : ''}`} onDoubleClick={onDismissEndCard}>
      {!endCard && (
        <>
          <div className="reel-hook">{s.reelHook}</div>
          <div className="reel-handle">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="reel-handle-glyph">
              <rect x="2.5" y="2.5" width="19" height="19" rx="5.6" stroke="currentColor" strokeWidth="2" />
              <circle cx="12" cy="12" r="4.4" stroke="currentColor" strokeWidth="2" />
              <circle cx="17.4" cy="6.6" r="1.25" fill="currentColor" />
            </svg>
            <span>{s.reelHandle}</span>
          </div>
        </>
      )}
      {endCard && (
        <div className="reel-endcard" onClick={onDismissEndCard}>
          <div className="reel-endcard-inner">
            <InstaGradient size={124} />
            <div className="reel-endcard-handle">{s.reelHandle}</div>
          </div>
          <div className="reel-endcard-hint">click or press E to dismiss</div>
        </div>
      )}
    </div>
  );
}
