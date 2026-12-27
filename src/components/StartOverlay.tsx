import { useState } from 'react';
import { ListMusic, Play } from 'lucide-react';
import { enter } from '../player/store';
import type { SourceTab } from './SourceModal';
import { AuraMark } from './ui/Bits';

export function StartOverlay({ onOpenSource }: { onOpenSource: (tab: SourceTab) => void }) {
  const [entering, setEntering] = useState(false);

  const handleEnter = async () => {
    if (entering) return;
    setEntering(true);
    try {
      await enter();
    } finally {
      setEntering(false);
    }
  };

  return (
    <div className="start-overlay">
      <div className="start-bg-vignette" aria-hidden="true" />
      <div className="start-card">
        <div className="start-brand">
          <AuraMark size={36} />
          <div className="start-brand-text">
            <span className="start-logo">AURA</span>
            <span className="start-tag">Living lyrics wallpaper</span>
          </div>
        </div>

        <h1 className="start-title">
          Your music, <em>alive.</em>
        </h1>
        <p className="start-sub">
          Five living scenes, word-by-word synced lyrics and audio-reactive visuals for whatever you play — Spotify,
          Navidrome, a local file or the built-in synth.
        </p>

        <div className="start-actions">
          <button className="btn btn-primary btn-lg start-enter" onClick={() => void handleEnter()} disabled={entering}>
            <Play size={17} fill="currentColor" />
            {entering ? 'Starting…' : 'Start the demo'}
          </button>
          <button className="btn btn-ghost btn-lg start-choose" onClick={() => onOpenSource('demo')}>
            <ListMusic size={17} />
            Choose a source
          </button>
        </div>

        <div className="start-foot">
          <span>Demo tracks are synthesized live in your browser, no account needed.</span>
          <span className="start-foot-sep" aria-hidden="true">
            ·
          </span>
          <span>
            Press <kbd>F</kbd> for fullscreen
          </span>
        </div>
      </div>
    </div>
  );
}
