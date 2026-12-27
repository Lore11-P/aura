#!/usr/bin/env bash
# Deterministic tests for tools/aura-hub/aura.js (Aura wallpaper-manager backend).
#
# Every gjs invocation runs with HOME, XDG_CONFIG_HOME and GSETTINGS_BACKEND
# pointing inside a throwaway mktemp directory: the real ~/.config/aura, dconf
# settings, ~/.local/bin/aura and the running Aura session are never read or
# touched. The only "aura" executable ever invoked is a fake shell script under
# the temp root.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEST_JS="$SCRIPT_DIR/test-aura.mjs"
AURA_JS="$SCRIPT_DIR/../aura.js"
GJS_TIMEOUT=15

for bin in gjs timeout grep; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "required command not found: $bin" >&2
    exit 2
  fi
done
if [ ! -f "$TEST_JS" ] || [ ! -f "$AURA_JS" ]; then
  echo "missing test or module file: $TEST_JS / $AURA_JS" >&2
  exit 2
fi

ROOT="$(mktemp -d)" || exit 2
cleanup() { rm -rf "$ROOT"; }
trap cleanup EXIT

# Isolation: nothing below points at the real user's config, data or binaries.
export TEST_ROOT="$ROOT"
export HOME="$ROOT/home"
export XDG_CONFIG_HOME="$ROOT/config"
export GSETTINGS_BACKEND=memory
export FAKE_AURA_LOG="$ROOT/fake-aura.log"
unset AURA_BIN
mkdir -p "$HOME" "$XDG_CONFIG_HOME/aura"
CONFIG_DIR="$XDG_CONFIG_HOME/aura"

# Minimal PATH without any `aura`: symlinks to the tools needed by run_phase.
mkdir -p "$ROOT/minbin"
for tool in gjs timeout grep; do
  ln -s "$(command -v "$tool")" "$ROOT/minbin/$tool"
done

TOTAL=0
PASS=0
FAIL=0

run_phase() { # run_phase <label> <gjs-phase-arg>
  local label="$1"; shift
  local out rc ok_lines fail_lines
  out="$(TEST_START="$TOTAL" timeout -k 2 "$GJS_TIMEOUT" gjs -m "$TEST_JS" "$@" 2>&1)"
  rc=$?
  if [ -n "$out" ]; then
    printf '%s\n' "$out"
  fi
  ok_lines="$(printf '%s\n' "$out" | grep -c '^ok ' || true)"
  fail_lines="$(printf '%s\n' "$out" | grep -c '^not ok ' || true)"
  PASS=$((PASS + ok_lines))
  FAIL=$((FAIL + fail_lines))
  TOTAL=$((TOTAL + ok_lines + fail_lines))
  if [ "$rc" -ne 0 ] && [ "$fail_lines" -eq 0 ]; then
    TOTAL=$((TOTAL + 1))
    FAIL=$((FAIL + 1))
    printf 'not ok %d - [%s] gjs phase exited with status %d\n' "$TOTAL" "$label" "$rc"
  fi
}

# ------------------------------------------------------------------ fixtures
mkdir -p "$ROOT/lib1/sub/.secret" "$ROOT/lib1/fake_dir.mp4" "$ROOT/lib2" \
         "$ROOT/custom" "$ROOT/bin" "$ROOT/pathbin"

printf '12345' > "$ROOT/lib1/Alpha_One.JPG"
: > "$ROOT/lib1/zebra.mp4"
: > "$ROOT/lib1/my_clip.webm"
: > "$ROOT/lib1/sunset.webp"
: > "$ROOT/lib1/dup.png"
: > "$ROOT/lib1/hidden_listed.png"
: > "$ROOT/lib1/.hidden_dot.mp4"
: > "$ROOT/lib1/notes.txt"
: > "$ROOT/lib1/sub/deep_video.mkv"
: > "$ROOT/lib1/sub/.secret/nope.mp4"
: > "$ROOT/lib2/favorite_pic.png"
: > "$ROOT/lib2/Beach_Day.jpeg"
: > "$ROOT/lib2/trailer_final.mov"
: > "$ROOT/lib2/Dup.jpg"
: > "$ROOT/custom/custom_clip.mp4"
# Symlinks must be skipped (and must not send a recursive scan into a loop).
ln -s zebra.mp4 "$ROOT/lib1/link_to_zebra.mp4"
ln -s "$ROOT/lib1" "$ROOT/lib1/sub/loop"

write_config() {
  mkdir -p "$CONFIG_DIR"
  cat > "$CONFIG_DIR/config.json" <<EOF
{
  "dirs": ["$ROOT/lib1", "$ROOT/lib1/", "$ROOT/lib2", "$ROOT/missing-dir"],
  "favorites": ["$ROOT/lib2/favorite_pic.png"],
  "hidden": ["$ROOT/lib1/hidden_listed.png"],
  "custom_videos": [
    "$ROOT/custom/custom_clip.mp4",
    "$ROOT/lib2/trailer_final.mov",
    "$ROOT/custom/missing.mp4"
  ]
}
EOF
}

write_config_current() { # write_config_current <current-path>
  mkdir -p "$CONFIG_DIR"
  cat > "$CONFIG_DIR/config.json" <<EOF
{
  "dirs": ["$ROOT/lib1", "$ROOT/lib2"],
  "favorites": ["$ROOT/lib2/favorite_pic.png"],
  "hidden": ["$ROOT/lib1/hidden_listed.png"],
  "custom_videos": ["$ROOT/custom/custom_clip.mp4"],
  "current": "$1"
}
EOF
}

write_config_wallpapers() { # write_config_wallpapers '<wallpapers-json>'
  mkdir -p "$CONFIG_DIR"
  cat > "$CONFIG_DIR/config.json" <<EOF
{
  "dirs": ["$ROOT/lib1", "$ROOT/lib2"],
  "wallpapers": $1
}
EOF
}

# ------------------------------------------------------------------ 1. paths + library scan
write_config
run_phase "paths" paths
run_phase "list" list

# ------------------------------------------------------------------ 2. missing / invalid configs
mkdir -p "$ROOT/empty-config"
XDG_CONFIG_HOME="$ROOT/empty-config" run_phase "empty config" empty

mkdir -p "$ROOT/invalid-config/aura"
printf '{not json\n' > "$ROOT/invalid-config/aura/config.json"
printf 'not json either\n' > "$ROOT/invalid-config/aura/gnome-wallpaper.json"
XDG_CONFIG_HOME="$ROOT/invalid-config" run_phase "invalid config" empty

mkdir -p "$ROOT/weird-config/aura"
cat > "$ROOT/weird-config/aura/config.json" <<'EOF'
{
  "dirs": "nope",
  "favorites": "x",
  "hidden": [null, 1, {}],
  "custom_videos": 42,
  "current": 123,
  "wallpapers": "nope"
}
EOF
XDG_CONFIG_HOME="$ROOT/weird-config" run_phase "malformed config fields" weird

# ------------------------------------------------------------------ 3. current wallpaper selection
# A. gnome-wallpaper.json '*' wins over another output entry and over config.current.
write_config_current "$ROOT/lib1/sunset.webp"
cat > "$CONFIG_DIR/gnome-wallpaper.json" <<EOF
{"outputs": {"HDMI-1": {"path": "$ROOT/lib2/Beach_Day.jpeg"}, "*": {"path": "$ROOT/lib1/zebra.mp4"}}}
EOF
EXPECT_LABEL="gnome-wallpaper wildcard" \
EXPECT_PATH="$ROOT/lib1/zebra.mp4" EXPECT_NAME="zebra" EXPECT_VIDEO=1 \
  run_phase "current wildcard" current

# B. Empty wildcard path falls through to the next output entry that has a path.
write_config_current "$ROOT/lib1/sunset.webp"
cat > "$CONFIG_DIR/gnome-wallpaper.json" <<EOF
{"outputs": {"*": {"path": ""}, "HDMI-1": {}, "DP-1": {"path": "$ROOT/lib1/Alpha_One.JPG"}}}
EOF
EXPECT_LABEL="gnome-wallpaper fallback output" \
EXPECT_PATH="$ROOT/lib1/Alpha_One.JPG" EXPECT_NAME="Alpha One" EXPECT_VIDEO=0 \
  run_phase "current other output" current

# C. Missing gnome-wallpaper.json falls back to config.current.
rm -f "$CONFIG_DIR/gnome-wallpaper.json"
write_config_current "$ROOT/lib2/trailer_final.mov"
EXPECT_LABEL="config.current" \
EXPECT_PATH="$ROOT/lib2/trailer_final.mov" EXPECT_NAME="trailer final" EXPECT_VIDEO=1 \
  run_phase "current config.current" current

# D. No current -> config.wallpapers['*'] wins over other entries.
rm -f "$CONFIG_DIR/gnome-wallpaper.json"
write_config_wallpapers "{\"HDMI-1\": \"$ROOT/lib1/zebra.mp4\", \"*\": \"$ROOT/lib2/favorite_pic.png\"}"
EXPECT_LABEL="config.wallpapers wildcard" \
EXPECT_PATH="$ROOT/lib2/favorite_pic.png" EXPECT_NAME="favorite pic" EXPECT_VIDEO=0 \
  run_phase "current wallpapers wildcard" current

# E. No wildcard -> first string value in config.wallpapers.
write_config_wallpapers "{\"HDMI-1\": \"$ROOT/custom/custom_clip.mp4\", \"DP-1\": \"$ROOT/lib1/zebra.mp4\"}"
EXPECT_LABEL="config.wallpapers first entry" \
EXPECT_PATH="$ROOT/custom/custom_clip.mp4" EXPECT_NAME="custom clip" EXPECT_VIDEO=1 \
  run_phase "current wallpapers first" current

# F. No usable path anywhere -> null.
rm -f "$CONFIG_DIR/gnome-wallpaper.json"
cat > "$CONFIG_DIR/config.json" <<'EOF'
{"dirs": [], "current": "", "wallpapers": {"HDMI-1": 7, "DP-1": ""}}
EOF
cat > "$CONFIG_DIR/gnome-wallpaper.json" <<'EOF'
{"outputs": {"*": {}, "HDMI-1": {"path": ""}, "DP-1": "not-an-object"}}
EOF
EXPECT_LABEL="no current path" EXPECT_PATH="" \
  run_phase "current none" current

# ------------------------------------------------------------------ 4. extension GSettings schema
# A fake schema is compiled inside the temp HOME only; GSETTINGS_BACKEND=memory
# keeps every value in-process, so real dconf is never consulted or modified.
if command -v glib-compile-schemas >/dev/null 2>&1; then
  SCHEMA_DIR="$HOME/.local/share/gnome-shell/extensions/aura-wallpaper@antwny.github.io/schemas"
  mkdir -p "$SCHEMA_DIR"
  cat > "$SCHEMA_DIR/io.github.antwny.aura.wallpaper.gschema.xml" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<schemalist>
  <schema id="io.github.antwny.aura.wallpaper" path="/io/github/antwny/aura/wallpaper/">
    <key name="runtime" type="s"><default>'{}'</default></key>
    <key name="pause-reasons" type="s"><default>'{}'</default></key>
  </schema>
</schemalist>
EOF
  if glib-compile-schemas "$SCHEMA_DIR" 2>"$ROOT/schema-compile.err"; then
    run_phase "schema playback state" schema
  else
    TOTAL=$((TOTAL + 1))
    FAIL=$((FAIL + 1))
    printf 'not ok %d - [schema] glib-compile-schemas failed: %s\n' "$TOTAL" \
      "$(tr '\n' ' ' < "$ROOT/schema-compile.err")"
  fi
else
  echo "# skip - schema playback state (glib-compile-schemas not installed)"
fi

# ------------------------------------------------------------------ 5. fake aura binaries
cat > "$ROOT/bin/fake-aura" <<'EOF'
#!/bin/sh
{
  printf 'CALL\n'
  for arg in "$@"; do
    printf 'ARG:%s\n' "$arg"
  done
} >> "$FAKE_AURA_LOG"
printf 'fake-aura stdout\n'
exit 0
EOF
chmod +x "$ROOT/bin/fake-aura"

cat > "$ROOT/bin/fake-aura-fail" <<'EOF'
#!/bin/sh
{
  printf 'CALL\n'
  for arg in "$@"; do
    printf 'ARG:%s\n' "$arg"
  done
} >> "$FAKE_AURA_LOG"
printf 'fake-aura failed\n' >&2
exit 7
EOF
chmod +x "$ROOT/bin/fake-aura-fail"

# Copies for the auraBinary() PATH and ~/.local/bin fallback checks.
cp "$ROOT/bin/fake-aura" "$ROOT/pathbin/aura"
chmod +x "$ROOT/pathbin/aura"
mkdir -p "$ROOT/home-localbin/.local/bin"
cp "$ROOT/bin/fake-aura" "$ROOT/home-localbin/.local/bin/aura"
chmod +x "$ROOT/home-localbin/.local/bin/aura"

# ------------------------------------------------------------------ 6. binary lookup + errors
AURA_BIN="/nonexistent/aura" run_phase "nonexistent AURA_BIN" run-missing-bin

AURA_BIN="" PATH="$ROOT/minbin" run_phase "no aura binary" run-no-bin

EXPECT_BIN="$ROOT/pathbin/aura" AURA_BIN="" PATH="$ROOT/pathbin:$ROOT/minbin" \
  run_phase "auraBinary PATH lookup" binary

HOME="$ROOT/home-localbin" EXPECT_BIN="$ROOT/home-localbin/.local/bin/aura" \
AURA_BIN="" PATH="$ROOT/minbin" \
  run_phase "auraBinary ~/.local/bin fallback" binary

# ------------------------------------------------------------------ 7. runAura + wrappers (fake binary)
AURA_BIN="$ROOT/bin/fake-aura" EXPECT_BIN="$ROOT/bin/fake-aura" \
  run_phase "aura CLI wrappers" cli

# ------------------------------------------------------------------ summary
echo
echo "# $PASS passed, $FAIL failed ($TOTAL checks)"
[ "$FAIL" -eq 0 ]
