#!/bin/sh
# herdr-bots installer (macOS; on Windows run it with Git Bash).
#   ./install.sh           install; refuses to replace a mod or layout that differs from this repo's copy
#   ./install.sh --force   replace them
set -eu

repo=$(cd "$(dirname "$0")" && pwd)
app_home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
bots_home=$HOME/.herdr-bots
force=${1:-}
export PATH="$HOME/.local/bin:$HOME/.claude/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1 ($2)" >&2; missing=1; }; }
missing=0
need herdr-app "the Herdr desktop app, https://herdr.dev"
need hc "herdr-core; installed with the Herdr app"
command -v claude >/dev/null 2>&1 || command -v codex >/dev/null 2>&1 || { echo "missing: an agent CLI (claude or codex)" >&2; missing=1; }
# Windows does not read #! lines, so the runtime is started through python there.
if [ "${OS:-}" = Windows_NT ]; then py=python; else py=/usr/bin/python3; fi
need "$py" "Python 3"
[ "$missing" = 0 ] || exit 1
[ "${OS:-}" = Windows_NT ] || command -v alerter >/dev/null 2>&1 || echo "note: alerter not found, so desktop notifications are skipped (in-app toasts still work). https://github.com/vjeantet/alerter"

# Same as the repo's copy? Only the repo's own files count: herdr-app check adds editor typings to a mod folder.
same() {
  src=$1 dst=$2
  [ -f "$src" ] && { cmp -s "$src" "$dst"; return; }
  for f in "$src"/*; do cmp -s "$f" "$dst/$(basename "$f")" || return 1; done
}

# Copy one file or folder into place. An existing copy that differs is kept unless --force.
place() {
  src=$1 dst=$2
  if [ -e "$dst" ] && ! same "$src" "$dst" && [ "$force" != --force ]; then
    echo "skip (exists and differs, use --force): $dst" >&2
    return
  fi
  rm -rf "$dst"
  cp -R "$src" "$dst"
  echo "installed: $dst"
}

mkdir -p "$app_home/mods" "$app_home/layouts" "$bots_home/bin"
for mod in "$repo"/mods/*/; do
  place "${mod%/}" "$app_home/mods/$(basename "$mod")"
done
place "$repo/layouts/bots.json" "$app_home/layouts/bots.json"
# Bot icons to pick from (bot menu > Change icon). Pictures you add to this folder show there too; ours never overwrite them.
mkdir -p "$app_home/bot-icons/library"
cp -n "$repo"/runtime/icons/* "$app_home/bot-icons/library/" 2>/dev/null || true

cp "$repo/runtime/bin/herdr-bot" "$repo/runtime/bin/botsdb" "$repo/runtime/bin/botsmem" "$repo/runtime/bin/botsagent" "$repo/runtime/bin/botsd" "$bots_home/bin/"
chmod +x "$bots_home/bin/herdr-bot" "$bots_home/bin/botsdb" "$bots_home/bin/botsmem" "$bots_home/bin/botsagent" "$bots_home/bin/botsd"
[ -e "$bots_home/RULES.md" ] || cp "$repo/runtime/RULES.md" "$bots_home/RULES.md"
"$py" -I -X utf8 "$bots_home/bin/botsdb" migrate >/dev/null
# Install the hooks (SOUL/MEMORY change notes, reflection) for existing bots too; they apply from the next start.
for bot in "$bots_home"/*/; do
  [ -f "$bot/CLAUDE.md" ] && "$py" -I -X utf8 "$bots_home/bin/herdr-bot" hooks "$(basename "$bot")" >/dev/null
done
echo "installed: $bots_home (bin, RULES.md, bots.db, hooks)"

for mod in "$repo"/mods/*/; do
  herdr-app check "$app_home/mods/$(basename "$mod")" 2>&1 | grep -E '^check ' || true
done

cat <<EOF

Next:
  herdr-app do layout.switch '{"name":"bots"}'        # show the Bots sidebar (ctrl-shift-l switches back)
  $bots_home/bin/herdr-bot new mybot [codex]            # make a bot (Claude Code unless you name codex), then edit $bots_home/mybot/SOUL.md
  $bots_home/bin/herdr-bot schedule mybot 10:00 weekdays "Summarize what needs me today."
The first start of a bot asks the agent to trust its folder: open its chat window and answer in the terminal.
EOF
