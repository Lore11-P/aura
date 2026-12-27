# AURA Lyrics Widget — native GNOME Shell extension

A **native desktop lyrics widget** for GNOME 48–51 (GNOME 51 on Ubuntu 25.10 tested):
it draws synced, word-by-word lyrics (and an optional clock) directly on the wallpaper
layer — above whatever wallpaper is behind it (static image, or the live video wallpaper
of the native **Aura** wallpaper app), below windows, desktop icons and the top bar.
No browser, no window, no Chrome.

- **Now playing**: read from any MPRIS player on the session bus (Spotify desktop app,
  Rhythmbox, VLC, mpv, …). No account, no API key.
- **Lyrics**: synced LRC from [LRCLIB](https://lrclib.net) (exact lookup, then fuzzy
  search), cached in `~/.cache/aura-widget/lyrics/`. Word-by-word reveal: sung words are
  warm white, upcoming words are the same colour at 42% alpha, plus even the previous and
  next line in smaller type. Works even with line-only LRC (words are spread over the line
  proportionally).
- **Clock**: top-right, below the top bar (`SUN, DEC 27` + `18:25`), optional.
- **Zero GPU when idle**: plain Clutter labels, refreshed only when a word lights up.

## Files

| File | Role |
| --- | --- |
| `extension.js` | entry point: timers, track changes, config reload, glue |
| `mpris.js` | D-Bus MPRIS watcher (`ListNames` + `GetAll` on `MediaPlayer2.Player`) |
| `lrclib.js` | LRCLIB client (libsoup 3) with scoring + on-disk cache |
| `lrc.js` | LRC parser (stamps, multiple stamps, `<mm:ss.xx>` word tags, `[offset:]`, proportional words) |
| `model.js` | pure logic: active line + Pango markup for the three labels |
| `view.js` | St/Clutter actors added to `Main.layoutManager._backgroundGroup` |
| `stylesheet.css` | fonts, colours, text shadows |
| `fonts/` | Outfit Medium/SemiBold + Inter Medium (static instances, SIL OFL) |
| `tests/` | `gjs -m tests/test-lrc.mjs` (unit) and `gjs -m tests/test-live.mjs` (MPRIS + LRCLIB live) |

## Install

From the repository root (`~/Desktop/opencode/aura`):

```bash
./scripts/install-widget.sh            # copies the extension + fonts, enables it
# then log out and back in once (GNOME on Wayland loads new extensions at login)
```

Uninstall: `./scripts/install-widget.sh --uninstall`.

## Configuration — `~/.config/aura-widget/config.json`

Created with defaults on first run and reloaded live when you save it:

```json
{
  "clock": true,
  "clock_24h": true,
  "offset_ms": 0,
  "size": 1.0,
  "max_width": 0.72
}
```

| Key | Meaning |
| --- | --- |
| `clock` | show the clock in the top-right corner |
| `clock_24h` | 24-hour clock (`false` → 12-hour with AM/PM) |
| `offset_ms` | shift lyrics earlier (negative) or later (positive), in ms |
| `size` | lyrics/clock scale multiplier (`1.0` = 58 px on a 1080p screen) |
| `max_width` | max lyric line width as a fraction of the monitor width |

## Run the tests

```bash
gjs -m gnome-extension/aura-widget@local/tests/test-lrc.mjs
GI_TYPELIB_PATH=/usr/lib/gnome-shell:/usr/lib/x86_64-linux-gnu/gnome-shell:/usr/lib/x86_64-linux-gnu/mutter-51:/usr/lib/x86_64-linux-gnu/girepository-1.0 \
LD_LIBRARY_PATH=/usr/lib/gnome-shell:/usr/lib/x86_64-linux-gnu/mutter-51 \
gjs -m gnome-extension/aura-widget@local/tests/test-live.mjs
```

## Notes

- It coexists with the native **Aura** live-wallpaper extension (`aura-wallpaper@antwny.github.io`):
  that one paints video inside the background actors; this one keeps its labels on top
  of the background group (it re-raises itself when the wallpaper or monitors change).
- One widget tree is created per monitor.
- Logs: `journalctl --user -b -u org.gnome.Shell@wayland.service | grep aura-widget`
  (or `journalctl -b _COMM=gnome-shell | grep aura-widget`).
