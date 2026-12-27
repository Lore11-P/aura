#!/usr/bin/env bash
# CLI/config tests for tools/aura-hub/aura-hub.js.
#
# Every gjs invocation runs with XDG_CONFIG_HOME and HOME pointed inside a
# throwaway mktemp directory, so the real ~/.config/aura-widget/config.json is
# never read or written. The GUI is never started: only --print, --set and
# invalid-argument paths are exercised.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOVER="$SCRIPT_DIR/../aura-hub.js"
GJS_TIMEOUT=10

TMP_ROOT="$(mktemp -d)"
cleanup() { rm -rf "$TMP_ROOT"; }
trap cleanup EXIT

if [ ! -f "$MOVER" ]; then
  echo "aura-hub.js not found: $MOVER" >&2
  exit 2
fi
for bin in gjs jq timeout sha256sum; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "required command not found: $bin" >&2
    exit 2
  fi
done

TOTAL=0
PASS=0
FAIL=0

pass() {
  TOTAL=$((TOTAL + 1))
  PASS=$((PASS + 1))
  printf 'ok %d - %s\n' "$TOTAL" "$1"
}

fail() {
  TOTAL=$((TOTAL + 1))
  FAIL=$((FAIL + 1))
  printf 'not ok %d - %s\n' "$TOTAL" "$1"
  if [ -n "${2:-}" ]; then
    printf '#   %s\n' "$2"
  fi
}

assert_eq() { # assert_eq <desc> <got> <want>
  if [ "$2" = "$3" ]; then
    pass "$1"
  else
    fail "$1" "expected [$3], got [$2]"
  fi
}

assert_jq() { # assert_jq <desc> <json-file> <jq-filter>
  local desc="$1" file="$2" filter="$3"
  if jq -e "$filter" "$file" >/dev/null 2>&1; then
    pass "$desc"
  else
    local preview
    preview="$(head -c 300 "$file" 2>/dev/null | tr '\n' ' ')"
    fail "$desc" "jq filter failed: $filter | content: $preview"
  fi
}

assert_usage_error() { # assert_usage_error <desc>
  # Usage errors use exit status 2 (the same convention as the original CLI).
  # Requiring 2 rather than any non-zero status also catches unknown flags
  # falling through into the GUI/display path instead of the CLI exit path.
  if [ "$RC" -eq 2 ]; then
    pass "$1 exits 2"
  else
    local err
    err="$(head -c 200 "$ERR" 2>/dev/null | tr '\n' ' ')"
    fail "$1 exits 2" "got exit $RC (124 = timed out) | stderr: $err"
  fi
}

new_sandbox() {
  SANDBOX="$(mktemp -d "$TMP_ROOT/case.XXXXXX")"
  CFG_HOME="$SANDBOX/xdg-config"
  FAKE_HOME="$SANDBOX/home"
  mkdir -p "$CFG_HOME" "$FAKE_HOME"
  CONFIG="$CFG_HOME/aura-widget/config.json"
  OUT="$SANDBOX/stdout"
  ERR="$SANDBOX/stderr"
  : >"$OUT"
  : >"$ERR"
}

run_mover() {
  : >"$OUT"
  : >"$ERR"
  XDG_CONFIG_HOME="$CFG_HOME" HOME="$FAKE_HOME" \
    timeout -k 2 "$GJS_TIMEOUT" gjs -m "$MOVER" "$@" >"$OUT" 2>"$ERR"
  RC=$?
}

write_config() {
  mkdir -p "$(dirname "$CONFIG")"
  cat >"$CONFIG"
}

file_sha() { # file_sha <path>
  sha256sum "$1" | awk '{print $1}'
}

DEFAULTS_JQ='(.clock == true) and
  (.clock_24h == true) and
  (.offset_ms == 0) and
  (.size == 1) and
  (.max_width == 0.72) and
  (.position_x == 0.5) and
  (.position_y == 0.56) and
  (keys == ["clock","clock_24h","max_width","offset_ms","position_x","position_y","size"])'

# ---------------------------------------------------------------- 1. defaults
new_sandbox
run_mover --print
assert_eq "--print on missing config exits 0" "$RC" "0"
assert_jq "--print on missing config prints defaults" "$OUT" "$DEFAULTS_JQ"
if [ -e "$CONFIG" ]; then
  fail "--print on missing config does not create the file" "found $CONFIG"
else
  pass "--print on missing config does not create the file"
fi

# ------------------------------------------- 2. --set updates + keeps keys
new_sandbox
write_config <<'EOF'
{
  "clock": false,
  "clock_24h": false,
  "offset_ms": 250,
  "size": 1.25,
  "max_width": 0.6,
  "position_x": 0.9,
  "position_y": 0.9
}
EOF
run_mover --set 0.3 0.4
assert_eq "--set 0.3 0.4 exits 0" "$RC" "0"
assert_eq "--set 0.3 0.4 prints the new position" \
  "$(tr -d '\r\n' <"$OUT")" "position_x=0.3 position_y=0.4"
assert_jq "--set saves X/Y and preserves existing keys" "$CONFIG" \
  '(.position_x == 0.3) and (.position_y == 0.4) and
   (.clock == false) and (.clock_24h == false) and
   (.offset_ms == 250) and (.size == 1.25) and (.max_width == 0.6) and
   (keys == ["clock","clock_24h","max_width","offset_ms","position_x","position_y","size"])'
run_mover --print
assert_eq "--print after --set exits 0" "$RC" "0"
assert_jq "--print after --set returns the saved values" "$OUT" \
  '(.position_x == 0.3) and (.position_y == 0.4) and
   (.clock == false) and (.clock_24h == false) and
   (.offset_ms == 250) and (.size == 1.25) and (.max_width == 0.6)'

# --------------------------------------- 3. partial config merges defaults
new_sandbox
write_config <<'EOF'
{"clock": false, "offset_ms": 120}
EOF
run_mover --set 0.25 0.75
assert_eq "--set on partial config exits 0" "$RC" "0"
assert_jq "--set on partial config fills defaults and keeps provided keys" "$CONFIG" \
  '(.position_x == 0.25) and (.position_y == 0.75) and
   (.clock == false) and (.clock_24h == true) and
   (.offset_ms == 120) and (.size == 1) and (.max_width == 0.72)'

# ------------------------------------------------------ 4. clamping (above 1)
new_sandbox
write_config <<'EOF'
{"clock": false}
EOF
run_mover --set 2.5 9
assert_eq "--set above range exits 0" "$RC" "0"
assert_eq "--set above range prints clamped values" \
  "$(tr -d '\r\n' <"$OUT")" "position_x=1 position_y=1"
assert_jq "--set above range clamps X/Y to 1 and keeps other keys" "$CONFIG" \
  '(.position_x == 1) and (.position_y == 1) and (.clock == false) and
   (.clock_24h == true) and (.offset_ms == 0) and (.size == 1) and (.max_width == 0.72)'

# ------------------------------------------------------ 5. clamping (below 0)
new_sandbox
run_mover --set -3 -0.25
assert_eq "--set below range exits 0" "$RC" "0"
assert_eq "--set below range prints clamped values" \
  "$(tr -d '\r\n' <"$OUT")" "position_x=0 position_y=0"
assert_jq "--set below range clamps X/Y to 0 and keeps defaults" "$CONFIG" \
  '(.position_x == 0) and (.position_y == 0) and
   (.clock == true) and (.clock_24h == true) and
   (.offset_ms == 0) and (.size == 1) and (.max_width == 0.72)'

# ------------------------------------------- 6. boundary 0 / 1 survive --print
new_sandbox
run_mover --set 0 1
assert_eq "--set 0 1 exits 0" "$RC" "0"
assert_eq "--set 0 1 prints boundary values" \
  "$(tr -d '\r\n' <"$OUT")" "position_x=0 position_y=1"
run_mover --print
assert_jq "--print keeps boundary position 0/1 (zero is not replaced by default)" "$OUT" \
  '(.position_x == 0) and (.position_y == 1)'

# ------------------------------------------------------ 7. extra fields survive
new_sandbox
write_config <<'EOF'
{
  "clock": false,
  "position_x": 0.1,
  "position_y": 0.2,
  "custom_flag": true,
  "custom_text": "keep me",
  "custom_number": 42,
  "nested": {"list": [1, 2, 3], "obj": {"k": "v"}}
}
EOF
run_mover --set 0.6 0.7
assert_eq "--set with extra fields exits 0" "$RC" "0"
assert_jq "--set preserves extra fields" "$CONFIG" \
  '(.position_x == 0.6) and (.position_y == 0.7) and (.clock == false) and
   (.custom_flag == true) and (.custom_text == "keep me") and
   (.custom_number == 42) and
   (.nested == {"list": [1, 2, 3], "obj": {"k": "v"}})'
run_mover --print
assert_eq "--print after --set with extra fields exits 0" "$RC" "0"
assert_jq "--print includes preserved extra fields" "$OUT" \
  '(.position_x == 0.6) and (.position_y == 0.7) and
   (.custom_flag == true) and (.custom_text == "keep me") and
   (.custom_number == 42) and
   (.nested == {"list": [1, 2, 3], "obj": {"k": "v"}})'

# ------------------------------------------------------ 8. corrupt JSON + print
new_sandbox
write_config <<'EOF'
{ this is not valid json
EOF
BEFORE="$(file_sha "$CONFIG")"
run_mover --print
assert_eq "--print on corrupt JSON exits 0" "$RC" "0"
assert_jq "--print on corrupt JSON falls back to defaults" "$OUT" "$DEFAULTS_JQ"
assert_eq "--print on corrupt JSON leaves the file untouched" "$(file_sha "$CONFIG")" "$BEFORE"

# -------------------------------------------------------- 9. corrupt JSON + set
new_sandbox
write_config <<'EOF'
{"position_x": 0.2,
EOF
run_mover --set 0.2 0.8
assert_eq "--set on corrupt JSON exits 0" "$RC" "0"
assert_eq "--set on corrupt JSON prints the new position" \
  "$(tr -d '\r\n' <"$OUT")" "position_x=0.2 position_y=0.8"
assert_jq "--set on corrupt JSON rewrites defaults with the new position" "$CONFIG" \
  '(.clock == true) and (.clock_24h == true) and (.offset_ms == 0) and
   (.size == 1) and (.max_width == 0.72) and
   (.position_x == 0.2) and (.position_y == 0.8) and
   (keys == ["clock","clock_24h","max_width","offset_ms","position_x","position_y","size"])'

# ------------------------------- 10. invalid JSON shapes fall back to defaults
new_sandbox
write_config <<'EOF'
null
EOF
run_mover --print
assert_eq "--print on JSON null exits 0" "$RC" "0"
assert_jq "--print on JSON null falls back to defaults" "$OUT" "$DEFAULTS_JQ"
new_sandbox
write_config <<'EOF'
"just a string"
EOF
run_mover --print
assert_eq "--print on JSON string exits 0" "$RC" "0"
assert_jq "--print on JSON string falls back to defaults" "$OUT" "$DEFAULTS_JQ"

# --------------------------- 11. invalid args exit 2, config stays byte-identical
new_sandbox
seed_invalid_case_config() {
  write_config <<'EOF'
{
  "clock": false,
  "clock_24h": false,
  "offset_ms": 250,
  "size": 1.25,
  "max_width": 0.6,
  "position_x": 0.42,
  "position_y": 0.58,
  "extra": "keep"
}
EOF
}

INVALID_CASES=(
  "--set"
  "--set 0.5"
  "--set abc 0.4"
  "--set 0.4 xyz"
  "--set 12abc 0.25"
  "--set 0.5px 0.5"
  "--set NaN 0.4"
  "--set Infinity 0.4"
  "--set 1e999 0.4"
  "--set 0.5 0.5 extra"
  "--print extra"
  "--bogus"
  "--version"
  "-x"
)
for spec in "${INVALID_CASES[@]}"; do
  seed_invalid_case_config
  BEFORE="$(file_sha "$CONFIG")"
  read -r -a args <<<"$spec"
  run_mover "${args[@]}"
  assert_usage_error "invalid args '$spec'"
  assert_eq "invalid args '$spec' leave config unchanged" "$(file_sha "$CONFIG")" "$BEFORE"
done

for empty_case in "empty-x:--set::0.5" "empty-y:--set:0.5:" "space-x:--set: :0.5"; do
  seed_invalid_case_config
  BEFORE="$(file_sha "$CONFIG")"
  IFS=':' read -r label mode xarg yarg <<<"$empty_case"
  run_mover "$mode" "$xarg" "$yarg"
  assert_usage_error "invalid args with $label"
  assert_eq "invalid args with $label leave config unchanged" "$(file_sha "$CONFIG")" "$BEFORE"
done

# ----------------- 12. invalid args with no config file never create the file
new_sandbox
run_mover --set abc 0.4
assert_usage_error "invalid --set with missing config"
if [ -e "$CONFIG" ]; then
  fail "invalid --set with missing config does not create the file" "found $CONFIG"
else
  pass "invalid --set with missing config does not create the file"
fi
run_mover --unknown
assert_usage_error "unknown flag with missing config"
if [ -e "$CONFIG" ]; then
  fail "unknown flag with missing config does not create the file" "found $CONFIG"
else
  pass "unknown flag with missing config does not create the file"
fi

# ---------------------------------------------------------------------- summary
echo
echo "# $PASS passed, $FAIL failed ($TOTAL assertions)"
[ "$FAIL" -eq 0 ]
