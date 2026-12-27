import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  Disc3,
  ExternalLink,
  FileAudio,
  Loader2,
  Mic,
  MonitorUp,
  Music2,
  RefreshCw,
  Server,
  Unplug,
  X,
} from 'lucide-react';
import { DEMO_TRACKS } from '../audio/demoLibrary';
import { formatTime } from '../lyrics/lrc';
import {
  connectNavidrome,
  connectSpotify,
  disconnectNavidrome,
  disconnectSpotify,
  loadFile,
  playDemo,
  playNavidromeIndex,
  refreshNavidrome,
  startCapture,
  usePlayer,
} from '../player/store';
import { getRedirectUri, getStoredClientId } from '../spotify/spotify';
import { patchSettings, useSettings } from '../state/settings';
import { THEMES } from '../types';
import { CoverArt, Equalizer } from './ui/Bits';

export type SourceTab = 'demo' | 'spotify' | 'navidrome' | 'file' | 'capture';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copyfield">
      <code>{value}</code>
      <button
        className="copyfield-btn"
        onClick={async () => {
          const ok = await copyText(value);
          if (ok) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          }
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Spotify setup (shared between source modal and settings)
// ---------------------------------------------------------------------------

export function SpotifySection({ compact = false }: { compact?: boolean }) {
  const player = usePlayer();
  const settings = useSettings();
  const [clientId, setClientId] = useState(settings.spotifyClientId || getStoredClientId());
  const sp = player.spotify;
  const redirect = getRedirectUri();

  return (
    <div className={`spotify-setup ${compact ? 'compact' : ''}`}>
      {sp.connected ? (
        <>
          <div className="spotify-status">
            <span className="spotify-dot on" />
            <div>
              <div className="spotify-status-title">Connected as {sp.profileName || 'Spotify user'}</div>
              <div className="spotify-status-sub">
                {sp.product === 'premium' ? 'Premium — playback controls available' : 'Playback controls require Spotify Premium'}
                {sp.deviceName ? ` · Device: ${sp.deviceName}` : ''}
              </div>
            </div>
          </div>
          {sp.error && <div className="callout callout-warn">{sp.error}</div>}
          <div className="spotify-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => void connectSpotify(clientId || settings.spotifyClientId)}>
              <ExternalLink size={14} /> Re-authorize
            </button>
            <button className="btn btn-ghost btn-sm btn-danger" onClick={() => disconnectSpotify()}>
              <Unplug size={14} /> Disconnect
            </button>
          </div>
          <p className="hint">
            Play any song on Spotify (phone, desktop or web). AURA reads the currently playing track, fetches synced
            lyrics from LRCLIB and drives the visuals with a beat clock matched to the song. Controls need a Premium
            account with an active device.
          </p>
        </>
      ) : (
        <>
          <ol className="steps">
            <li>
              <div className="step-title">Create a Spotify app</div>
              <div className="step-body">
                Open the{' '}
                <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
                  Spotify Developer Dashboard <ExternalLink size={12} />
                </a>{' '}
                and create an app (any name). No client secret is needed — AURA uses OAuth PKCE in your browser.
              </div>
            </li>
            <li>
              <div className="step-title">Add this Redirect URI</div>
              <div className="step-body">
                <CopyField value={redirect} />
                <span className="hint">
                  Paste it in your Spotify app → Settings → Redirect URIs, then Save. Spotify only accepts plain HTTP for
                  127.0.0.1 (not localhost) — use the address exactly as shown.
                </span>
              </div>
            </li>
            <li>
              <div className="step-title">Paste your Client ID</div>
              <div className="step-body">
                <div className="field-row">
                  <input
                    className="text-input"
                    type="text"
                    placeholder="e.g. 3f9c1a…"
                    value={clientId}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(e) => {
                      setClientId(e.target.value);
                      patchSettings({ spotifyClientId: e.target.value.trim() });
                    }}
                  />
                  <button className="btn btn-primary" onClick={() => void connectSpotify(clientId)} disabled={!clientId.trim()}>
                    Connect
                  </button>
                </div>
              </div>
            </li>
          </ol>
          <p className="hint">
            After approving, you'll return to AURA and it will start following your Spotify playback. Scopes requested:
            read playback state, read currently playing, and control playback (Premium).
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Navidrome / Subsonic
// ---------------------------------------------------------------------------

export function NavidromeSection({ onPlayed }: { onPlayed?: () => void }) {
  const player = usePlayer();
  const nd = player.navidrome;
  const [server, setServer] = useState(nd.server || 'http://localhost:4533');
  const [username, setUsername] = useState(nd.username || '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const submit = async () => {
    const ok = await connectNavidrome({ server, username, password });
    if (ok) setPassword('');
  };

  if (nd.connected) {
    return (
      <div className="navidrome-setup">
        <div className="spotify-status nd-status">
          <span className="spotify-dot on" />
          <div>
            <div className="spotify-status-title">
              Connected to {nd.server?.replace(/^https?:\/\//, '')} as {nd.username}
            </div>
            <div className="spotify-status-sub">
              {nd.serverType ? `${nd.serverType} · ` : ''}Subsonic API 1.16.1 · {player.navidromeQueue.length} tracks loaded
            </div>
          </div>
        </div>
        {nd.error && <div className="callout callout-warn">{nd.error}</div>}
        <div className="spotify-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => void refreshNavidrome()} disabled={nd.busy}>
            <RefreshCw size={14} className={nd.busy ? 'spin' : ''} /> {nd.busy ? 'Loading…' : 'Reload library'}
          </button>
          <button className="btn btn-ghost btn-sm btn-danger" onClick={() => disconnectNavidrome()}>
            <Unplug size={14} /> Disconnect
          </button>
        </div>
        <ul className="nd-list">
          {player.navidromeQueue.map((t, i) => {
            const active = player.source === 'navidrome' && player.navidromeIndex === i;
            return (
              <li key={`${t.id}-${i}`}>
                <button
                  className={`nd-item ${active ? 'active' : ''}`}
                  onClick={() => {
                    void playNavidromeIndex(i);
                    onPlayed?.();
                  }}
                >
                  <CoverArt track={t} size={40} radius={10} />
                  <span className="nd-meta">
                    <span className="nd-title">{t.title}</span>
                    <span className="nd-sub">
                      {t.artist}
                      {t.album ? ` · ${t.album}` : ''}
                    </span>
                  </span>
                  <span className="nd-dur">{active && player.isPlaying ? <Equalizer playing /> : formatTime(t.duration)}</span>
                </button>
              </li>
            );
          })}
          {player.navidromeQueue.length === 0 && (
            <li className="nd-empty">
              No tracks returned by the server. Make sure Navidrome has scanned your music folder, then press “Reload
              library”.
            </li>
          )}
        </ul>
        <p className="hint">
          Pick a track to stream it from your server with waveform analysis, cover art and synced lyrics. Use the dock
          or N / P to move through the queue.
        </p>
      </div>
    );
  }

  return (
    <div className="navidrome-setup">
      <div className="nd-form">
        <label className="set-field">
          <span className="set-label">Server URL</span>
          <input
            className="text-input"
            value={server}
            onChange={(e) => setServer(e.target.value)}
            placeholder="http://localhost:4533"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="set-field">
          <span className="set-label">Username</span>
          <input
            className="text-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
            spellCheck={false}
            autoComplete="username"
          />
        </label>
        <label className="set-field">
          <span className="set-label">Password</span>
          <div className="nd-pass-row">
            <input
              className="text-input"
              type={showPass ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit();
              }}
            />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPass((v) => !v)}>
              {showPass ? 'Hide' : 'Show'}
            </button>
          </div>
        </label>
        {nd.error && <div className="callout callout-warn">{nd.error}</div>}
        <div className="nd-actions">
          <button
            className="btn btn-primary"
            onClick={() => void submit()}
            disabled={nd.busy || !server.trim() || !username.trim() || !password}
          >
            {nd.busy ? <Loader2 size={15} className="spin" /> : null}
            {nd.busy ? 'Connecting…' : 'Connect'}
          </button>
        </div>
        <p className="hint">
          Works with Navidrome and Subsonic-compatible servers (API 1.16.1). The salted MD5 token is computed locally
          and your password is never stored. Audio streams directly from your server; synced lyrics come from LRCLIB.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

const TABS: { id: SourceTab; label: string; icon: React.ReactNode; hint: string }[] = [
  { id: 'demo', label: 'Demo Synth', icon: <Disc3 size={16} />, hint: 'Built-in tracks' },
  { id: 'spotify', label: 'Spotify', icon: <AudioLines size={16} />, hint: 'Live playback' },
  { id: 'navidrome', label: 'Navidrome', icon: <Server size={16} />, hint: 'Subsonic server' },
  { id: 'file', label: 'Local file', icon: <FileAudio size={16} />, hint: 'MP3 · WAV · FLAC' },
  { id: 'capture', label: 'Live audio', icon: <Mic size={16} />, hint: 'Mic / system' },
];

export function SourceModal({
  open,
  initialTab,
  onClose,
}: {
  open: boolean;
  initialTab: SourceTab;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<SourceTab>(initialTab);
  const player = usePlayer();
  const settings = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.closest('.source-modal')) active.blur();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleFile = (f: File | undefined | null) => {
    if (!f) return;
    void loadFile(f);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="source-modal" role="dialog" aria-modal="true" aria-label="Choose audio source">
        <aside className="source-tabs">
          <div className="source-tabs-title">Audio source</div>
          {TABS.map((t) => (
            <button key={t.id} data-tab={t.id} className={`source-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              <span className="source-tab-icon">{t.icon}</span>
              <span className="source-tab-text">
                <span className="source-tab-label">{t.label}</span>
                <span className="source-tab-hint">{t.hint}</span>
              </span>
            </button>
          ))}
          <div className="source-tabs-foot">
            <div className="source-tabs-kbd">
              <kbd>Space</kbd> play / pause
            </div>
            <div className="source-tabs-kbd">
              <kbd>1</kbd>–<kbd>5</kbd> scenes
            </div>
            <div className="source-tabs-kbd">
              <kbd>S</kbd> settings
            </div>
          </div>
        </aside>

        <main className="source-content">
          <button className="modal-x" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>

          {tab === 'demo' && (
            <div className="source-pane">
              <h2 className="pane-title">Demo synth</h2>
              <p className="pane-sub">
                Three original tracks synthesized live in the browser. Every kick, pad and pluck drives the visuals, and
                each track suggests a scene.
              </p>
              <div className="demo-list">
                {DEMO_TRACKS.map((t, i) => {
                  const active = player.source === 'demo' && player.demoIndex === i;
                  const themeName = THEMES.find((th) => th.id === t.recommendedTheme)?.name ?? '';
                  return (
                    <div className={`demo-item ${active ? 'active' : ''}`} key={t.id}>
                      <CoverArt
                        track={{ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, palette: t.palette, glyph: t.glyph }}
                        size={56}
                        radius={12}
                      />
                      <div className="demo-meta">
                        <div className="demo-title">{t.title}</div>
                        <div className="demo-sub">
                          {t.artist} · {t.mood} · {Math.round(t.duration)}s
                        </div>
                        <div className="demo-tags">
                          <span className="tag">Scene · {themeName}</span>
                        </div>
                      </div>
                      <button
                        className={`btn btn-sm ${active ? 'btn-ghost' : 'btn-primary'}`}
                        onClick={() => {
                          void playDemo(i, { autoTheme: true });
                          onClose();
                        }}
                      >
                        {active && player.isPlaying ? 'Playing' : 'Play'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'spotify' && (
            <div className="source-pane">
              <h2 className="pane-title">Spotify</h2>
              <p className="pane-sub">
                Follow your Spotify playback: track, artwork, synced lyrics and controls. Visuals run on a
                tempo-matched beat clock while synced lyrics come from LRCLIB.
              </p>
              <SpotifySection />
            </div>
          )}

          {tab === 'navidrome' && (
            <div className="source-pane">
              <h2 className="pane-title">Navidrome</h2>
              <p className="pane-sub">
                Stream your own music library from a Navidrome (or any Subsonic-compatible) server — artwork, synced
                lyrics and audio-reactive visuals included.
              </p>
              <NavidromeSection onPlayed={onClose} />
            </div>
          )}

          {tab === 'file' && (
            <div className="source-pane">
              <h2 className="pane-title">Local file</h2>
              <p className="pane-sub">
                Play any audio file from your computer. Name it <code>Artist - Title.mp3</code> and AURA will
                automatically look up synced lyrics on LRCLIB.
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac"
                hidden
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <div
                className={`dropzone ${drag ? 'drag' : ''}`}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  handleFile(e.dataTransfer.files?.[0]);
                }}
              >
                {player.loadingFile ? <Loader2 size={30} className="spin" /> : <Music2 size={30} />}
                <div className="dropzone-title">{player.loadingFile ? 'Loading audio…' : 'Drop an audio file here'}</div>
                <div className="dropzone-sub">or click to browse · MP3, M4A, WAV, FLAC, OGG</div>
              </div>
              <ul className="tips">
                <li>
                  <Check size={14} /> Real audio waveform analysis — every band is measured from the actual sound.
                </li>
                <li>
                  <Check size={14} /> Lyrics auto-lookup via LRCLIB when the filename contains “Artist - Title”.
                </li>
                <li>
                  <Check size={14} /> You can also paste custom LRC lyrics in Settings → Lyrics.
                </li>
              </ul>
            </div>
          )}

          {tab === 'capture' && (
            <div className="source-pane">
              <h2 className="pane-title">Live audio</h2>
              <p className="pane-sub">
                Turn any sound into a visualiser. AURA only analyses the captured audio — it never plays it back, so
                there is no feedback loop.
              </p>
              <div className="capture-grid">
                <button
                  className="capture-card"
                  onClick={() => {
                    void startCapture('mic');
                    onClose();
                  }}
                >
                  <span className="capture-icon">
                    <Mic size={20} />
                  </span>
                  <span className="capture-title">Microphone</span>
                  <span className="capture-sub">Sing, speak or play an instrument into your mic.</span>
                </button>
                <button
                  className="capture-card"
                  onClick={() => {
                    void startCapture('system');
                    onClose();
                  }}
                >
                  <span className="capture-icon">
                    <MonitorUp size={20} />
                  </span>
                  <span className="capture-title">System / tab audio</span>
                  <span className="capture-sub">
                    Share a browser tab or screen with “Share audio” enabled (Chrome / Edge) to visualise any app.
                  </span>
                </button>
              </div>
              <p className="hint">
                Tip: to visualise Spotify desktop audio, choose “System / tab audio” and share your screen with audio.
                Lyrics are unavailable in live capture mode.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
