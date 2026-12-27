import { useEffect, useRef, useState, type ComponentType } from 'react';
import { audioEngine } from './audio/engine';
import { Dock, Toasts, TopBar, toggleFullscreen } from './components/Chrome';
import { ReelOverlay } from './components/ReelOverlay';
import { SettingsPanel } from './components/SettingsPanel';
import { SourceModal, type SourceTab } from './components/SourceModal';
import { StartOverlay } from './components/StartOverlay';
import { DuoTheme } from './components/themes/DuoTheme';
import { EmberTheme } from './components/themes/EmberTheme';
import { NebulaTheme } from './components/themes/NebulaTheme';
import { PabloTheme } from './components/themes/PabloTheme';
import { SolarisTheme } from './components/themes/SolarisTheme';
import {
  WALLPAPER_MODE,
  bootstrapPlayer,
  enter,
  playerNow,
  seek,
  skipNext,
  skipPrev,
  toggleMute,
  togglePlay,
  usePlayer,
} from './player/store';
import { getSettings, patchSettings, useSettings } from './state/settings';
import { THEMES, type ThemeId } from './types';

const STAGES: Record<ThemeId, ComponentType> = {
  solaris: SolarisTheme,
  duo: DuoTheme,
  nebula: NebulaTheme,
  ember: EmberTheme,
  pablo: PabloTheme,
};

const IDLE_MS = 2800;

export default function App() {
  const player = usePlayer();
  const settings = useSettings();
  const [chromeVisible, setChromeVisible] = useState(true);
  const [manualHidden, setManualHidden] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [sourceTab, setSourceTab] = useState<SourceTab>('demo');
  const [reelEndCard, setReelEndCard] = useState(false);

  const playerRef = useRef(player);
  playerRef.current = player;
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const sourceOpenRef = useRef(sourceOpen);
  sourceOpenRef.current = sourceOpen;

  // bootstrap once
  useEffect(() => {
    void bootstrapPlayer();
  }, []);

  // keep engine sensitivity in sync with settings
  useEffect(() => {
    audioEngine.sensitivity = settings.sensitivity;
  }, [settings.sensitivity]);

  // Wallpaper mode: holding Esc for ~2 s while the wallpaper window has focus asks the
  // GNOME extension to dismiss the wallpaper (the page sets a DISMISS marker in its title;
  // the extension polls window titles and closes the window). Without the extension the
  // title reverts after a few seconds, so nothing breaks.
  useEffect(() => {
    if (!WALLPAPER_MODE) return;
    let holdTimer: number | undefined;
    let resetTimer: number | undefined;
    let holding = false;
    const cancel = () => {
      holding = false;
      window.clearTimeout(holdTimer);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || holding) return;
      holding = true;
      holdTimer = window.setTimeout(() => {
        holding = false;
        document.title = 'AURA Wallpaper — DISMISS';
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          if (document.title.includes('DISMISS')) document.title = 'AURA Wallpaper';
        }, 5000);
      }, 2000);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      window.clearTimeout(resetTimer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  // reel end card only makes sense while reel mode is active
  useEffect(() => {
    if (!settings.reelMode && reelEndCard) setReelEndCard(false);
  }, [settings.reelMode, reelEndCard]);

  // auto-hide chrome + cursor after idle (not needed in wallpaper mode: there is no chrome)
  useEffect(() => {
    if (WALLPAPER_MODE) return;
    let timer: number | undefined;
    const wake = () => {
      setChromeVisible(true);
      document.body.classList.remove('cursor-hidden');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!settingsOpenRef.current && !sourceOpenRef.current) {
          setChromeVisible(false);
          document.body.classList.add('cursor-hidden');
        }
      }, IDLE_MS);
    };
    window.addEventListener('mousemove', wake, { passive: true });
    window.addEventListener('mousedown', wake);
    window.addEventListener('touchstart', wake, { passive: true });
    window.addEventListener('keydown', wake);
    wake();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('mousedown', wake);
      window.removeEventListener('touchstart', wake);
      window.removeEventListener('keydown', wake);
      document.body.classList.remove('cursor-hidden');
    };
  }, []);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;

      if (!playerRef.current.ready) {
        if (e.key === 'Enter') {
          e.preventDefault();
          void enter();
        }
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        void togglePlay();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        seek(playerNow() + 5);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seek(Math.max(0, playerNow() - 5));
        return;
      }
      if (WALLPAPER_MODE && ['s', 'e', 'h'].includes(e.key.toLowerCase())) return;
      switch (e.key.toLowerCase()) {
        case 'f':
          toggleFullscreen();
          break;
        case 's':
          setSettingsOpen((o) => !o);
          break;
        case 'h':
          setManualHidden((v) => !v);
          break;
        case 'm':
          toggleMute();
          break;
        case 'n':
          skipNext();
          break;
        case 'p':
          skipPrev();
          break;
        case 'e':
          if (getSettings().reelMode) setReelEndCard((v) => !v);
          break;
        case '1':
        case '2':
        case '3':
        case '4':
        case '5': {
          const idx = Number(e.key) - 1;
          if (THEMES[idx]) patchSettings({ theme: THEMES[idx].id });
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const Stage = STAGES[settings.theme] ?? SolarisTheme;
  const overlaysOpen = settingsOpen || sourceOpen;
  const chromeShown = !WALLPAPER_MODE && player.ready && ((chromeVisible && !manualHidden) || overlaysOpen);

  return (
    <div
      className={`app ${settings.reelMode ? 'reel-on' : ''} ${player.ready ? 'ready' : ''} ${chromeShown ? 'chrome-on' : ''} ${settingsOpen ? 'drawer-on' : ''} ${WALLPAPER_MODE ? 'wallpaper-mode' : ''}`}
      data-theme={settings.theme}
    >
      <div className="stage" key={settings.theme}>
        <Stage />
      </div>

      {!WALLPAPER_MODE && <ReelOverlay endCard={reelEndCard} onDismissEndCard={() => setReelEndCard(false)} />}

      {!WALLPAPER_MODE && player.ready && (
        <TopBar
          visible={chromeShown}
          onOpenSource={() => {
            const cur = player.source;
            setSourceTab(cur);
            setSourceOpen(true);
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      {!WALLPAPER_MODE && player.ready && <Dock visible={chromeShown} />}

      {!WALLPAPER_MODE && !player.ready && (
        <StartOverlay
          onOpenSource={(tab) => {
            setSourceTab(tab);
            setSourceOpen(true);
          }}
        />
      )}

      {!WALLPAPER_MODE && <SourceModal open={sourceOpen} initialTab={sourceTab} onClose={() => setSourceOpen(false)} />}
      {!WALLPAPER_MODE && (
        <SettingsPanel
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onPlayEndCard={() => {
            if (getSettings().reelMode) setReelEndCard(true);
          }}
        />
      )}
      {!WALLPAPER_MODE && <Toasts />}
    </div>
  );
}
