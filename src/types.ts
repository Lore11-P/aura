export type ThemeId = 'solaris' | 'duo' | 'nebula' | 'ember' | 'pablo';
export type SourceKind = 'demo' | 'spotify' | 'file' | 'capture' | 'navidrome';

export interface TrackInfo {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** seconds */
  duration: number;
  /** real artwork URL (Spotify) when available */
  coverUrl?: string;
  /** palette used for generated cover art / theme accents */
  palette: [string, string, string];
  glyph?: string;
  /** BPM hint for virtual beat engine (Spotify) */
  bpm?: number;
}

export interface LyricWord {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  time: number;
  end: number;
  text: string;
  /** instrumental break line (no words) */
  instrumental?: boolean;
  words: LyricWord[];
}

export interface LyricsDoc {
  synced: boolean;
  lines: LyricLine[];
  source: string;
  instrumental?: boolean;
}

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
}

export const THEMES: { id: ThemeId; name: string; tagline: string; hint: string }[] = [
  { id: 'solaris', name: 'Solaris', tagline: 'Orbital sunburst', hint: 'Dark planet, radial spectrum, floating widgets' },
  { id: 'duo', name: 'Duo', tagline: 'Two screens, one song', hint: 'Laptop + monitor desk with paired wallpapers' },
  { id: 'nebula', name: 'Nebula', tagline: 'Boxed kinetic type', hint: 'Galaxy, shooting stars, bold word blocks' },
  { id: 'ember', name: 'Ember', tagline: 'Molten gradient', hint: 'Warm mesh gradient, soft layered lyrics' },
  { id: 'pablo', name: 'Pablo', tagline: 'Album poster', hint: 'Typographic wallpaper, clock, live controls' },
];
