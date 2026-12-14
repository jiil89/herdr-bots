# herdr-bots

A Bots section under Spaces lists long-running agent bots (Claude Code, Codex, …) and rooms of bots. Each bot has its own
tab: its chat, which reads like a messenger (your bubbles right, the bot's Markdown replies left, its state live), and
its terminal behind it.

![herdr-bots](preview.png)

## What you see

- Sidebar (layout `bots`, Herdr's `main` tree): Spaces, then a `bots` block of 230px, then Agents.
  - "Bots" header (11.5px, `dim`) with `+` (new bot, inline name input) and a fold chevron.
  - One 30px row per bot: its icon (a lamb unless you picked another) in a 1px ring of the bot's color, title
    (`foreground`, or `muted` when off), a status or schedule line (11.5px), a 6px dot: `blocked` "needs you",
    `working` "working", `done` "done", `idle` with the schedule text, hollow ring when off. Right-click: Show chat,
    Add to bots together, Edit role (SOUL.md), Memory, Change icon, Look around, Schedule, Rename, Remove bot (asks once
    more, in `blocked` color).
  - "Rooms" header with `+` (creates an untitled room at once), one row per room: overlapping 14px dots of member colors,
    title ("Untitled room" in `muted` when empty), an unread count, a dot in `working` or `blocked` when a member is or
    a bot asked `@user`. Right-click: Open, Rename, Leave room (asks once more).
  - Labels are English, or Korean when it is the first system language.
- Bot tab (`tb-bot-<bot>`, never listed in the tab bar): the bot's terminal pane and a `bot-chat` pane (props
  `home`); one of the two is zoomed. Clicking the bot in Bots shows the chat; clicking it in Agents shows the terminal.
- "Bots together" tab: "Add to bots together" splits a `bot-chat` pane for that bot to the right, so several bots'
  chats sit side by side. The tab bar draws no × on a tab with a chat or room pane.
- Bot chat: a header with the icon, name, model chip (agent, model and effort), the conversation's name (full name in a
  tooltip), "Chats", "Memory" and "Terminal". Messages with date dividers; your bubble `selected`, 18px radius; bot rows:
  28px icon, name, time, "Copy", a tool chip "▸ N tool calls · names" that unfolds one line per call. A fenced code
  block gets a line above it with its language and its own Copy. Composer: auto-growing textarea (2–8 rows), send `↑`,
  stop `■` while working; typing `/` lists commands above it.
- Room tab ("Room · <name>"): one `bot-room` pane with the title, member dots, "N bots", "+ Add bot" and a "By bot |
  Timeline" switch (kept). By bot: the host's pane on the left at full height, the others two to a row on the right
  (rows grow with the members); each pane has the bot's icon, name in its color, status dot (working, idle, off) and what
  it was sent and said in the room. Timeline: the whole room in one column. Bot bubbles in a 6%
  tint of the bot's color, name in that color, a 26px icon in a 2px ring. Hand-offs show as a pill "A → B · n/3"
  (rounds). Mentions in messages are links (`bot:<id>`) that open that bot's chat. Composer mention buttons are
  outlined in the bot's color and insert a colored token at the end; "@전체" (@all), in the accent color, calls every bot.
- Status bar: CPU and memory of Herdr and everything under it, and Claude plan usage (5h, weekly, Fable bars and when the
  5-hour window resets) from ccstatusline's cache.
- Colors: Okabe-Ito `#0072B2 #E69F00 #009E73 #CC79A7 #D55E00 #56B4E9` by bot id order.

## How it behaves

- working: a progress card above the composer shows the last 3 steps (each Code Mode script's description) and, under
  the current one, its last 3 tool calls with their time; the header adds the agent's own status line. blocked: a card
  with the bot's question; a multiple-choice question or permission prompt is read from the terminal (`hc read`) and
  answered with buttons (`hc keys`), else "Answer in terminal".
- Sending: the bubble appears at once ("sending"), `hc send` runs in the background; an off bot is started first and
  continues its last conversation. Messages sent while the bot works show too.
- Scrolling: while you are at the bottom the chat follows a growing reply; the wheel up stops that until you come back.
  Sending scrolls to the end.
- Replies: Markdown, with single newlines kept as line breaks. An absolute path in inline code is a link: pictures,
  PDFs, text, data and Office files and folders open in their app; anything else is only shown in its folder, never run.
  A picture path also shows as a 260×200 preview; a click shows it over the app (`bot-image`, 90% of the window).
- Selecting text in a message copies it when the drag ends.
- `/` commands: up to 8 matches (prefix first) from the agent's own commands, skills and enabled plugins; Enter takes the
  first. `/model` and `/effort` open the header's model row instead; others go to the terminal, and what they print
  shows under the bubble.
- Chats: the bot's past sessions; viewing one offers "Continue this chat" (`herdr-bot resume`). "+ New chat" sends the
  agent's new-chat command (`/clear` for Claude Code).
- Look around: on its schedule (`lookaround.json`) `herdr-bot look` asks the bot what needs you; its suggestions show
  above the composer with "Do it" (sent as your message) and "Dismiss".
- Rooms: your message goes to `@mentioned` members, to every member with `@all` / `@전체` or 다들, 각자, 모두, 전원 in it
  (each says `quiet` when it has nothing to add), else the first member (host). Each member answers in a room-only
  session and wakes with what was said since its last reply as `<quoted_room_history>`. A reply's `@mentions` of other
  members are delivered next, up to 3 rounds and 10 bot replies per message (then a Continue card, up to 5 times). A bot
  mentioning the bot that called it does not wake it. `quiet` (or a stock line such as "No response requested.") stays
  silent; `@user` marks "needs you". The reply posted is all the text after the bot's last tool call in that turn.
- Room tab: clicking a room opens its tab or shows it if open; renaming the room renames the tab; leaving closes it. Click
  the title to rename; the member panel shows the host, "Make host", "Remove" and model choices; "■ Stop" appears while
  a member works, and closes the requests sent before it unanswered.
- Memory: a `UserPromptSubmit` hook adds `RULES.md` / `SOUL.md` / `MEMORY.md` changes to the next turn, reminds an
  unnamed 1:1 conversation to name itself and a session to give its scripts step names in your language; every 5 turns
  a background reflection edits the files through checks, with `botsmem history` / `undo` (also in the Memory window).
- Notifications: every toast is also posted to macOS Notification Center (`alerter --sender dev.herdr.app`) or Windows
  notifications (`win-toast.ps1`, the bot's icon on the left); for a bot the title is its name and the body its last
  reply; clicking runs `bots.chat-<bot>` (macOS).

## Built from

- Layout: `main` with `spaces` → `spaces-bots`, `agents` → `agents-bots`, `tabs` → `tabs-bots`, `workspace-status` →
  `workspace-status-bots`, a `bots` block after `spaces`, root `"toast": "desktop-toast"`.
- Mods: `bots` (sidebar, relay, bot tabs, the bot and room menus, `nextCommand` for `chat-<bot>`, `gather-<bot>`,
  `memory-<bot>`, `look-<bot>`, `relay`), `bot-chat`, `bot-room`, `bot-memory` (Memory window), `bot-image`
  (picture viewer), and modified copies of shipped mods: `desktop-toast` (from `toast`), `agents-bots` (from
  `agents`), `tabs-bots` (from `tabs`), `spaces-bots` (from `spaces`: avatar colors, dimmed idle spaces),
  `workspace-status-bots` (from `workspace-status`), `pane-bots` (from `pane`: a bot chat's header in the pane header line). Icons reuse `mods/workspace-chrome/*.svg`; the lamb is
  `mods/bots/lamb.png`.
- Herdr functions: `agents`, `terminals`, `panes`, `run` (`tab.new`, `pane.split`, `pane.zoom`, `pane.focus`,
  `pane.rename`, `tab.rename`, `pane.close`, `tab.close`, `terminal.peek`), `openOverlay` (bot menu, Memory window,
  picture viewer), `shared`/`setShared` (`bots.titles`, `bots.colors`, `bots.icons`, `bots.roomPanes`), `exec`, `hc`,
  `watchFolder`, `image`, `TextView.markdown().selectable().on_selection_change().on_link_click`, `TextareaState` tokens.
- Programs: `~/.herdr-bots/bin/herdr-bot` (`hc run --keep --no-parent --label herdr.bot=<bot>`, `terminal.keep`,
  `tab.settle`, launchd plists or Task Scheduler), `~/.herdr-bots/bin/botsdb` (Python `sqlite3`, `~/.herdr-bots/bots.db`),
  `~/.herdr-bots/bin/botsagent` (per agent: start flags, session files, one parser into `{id, role, text, tools, at}`),
  `~/.herdr-bots/bin/botsmem` (the memory hooks and reflection),
  `~/.herdr-bots/bin/botsd` (one long-running process that answers the mods' botsdb/botsagent calls over `127.0.0.1:47613` with a token from
  `~/.herdr-bots/botsd.json`, so polls start no process; a mod starts it when it does not answer, and it exits after 2 idle minutes),
  `claude` or `codex`, `alerter` (macOS).

## Watch out

- The mods need the runtime in `runtime/` (`herdr-bot`, `botsdb`, `botsmem`, `RULES.md` in `~/.herdr-bots/`): copying only
  `layouts/` and `mods/` shows the sidebar but cannot make or start bots. Run `./install.sh` from a clone of the repo.
- `terminal.park` ends a `--no-parent` terminal: keep the bot in a settled tab and hide it in the tab bar instead.
  Shipped `tabs` lists settled tabs, hence `tabs-bots`.
- `scroll_to_item` only reaches direct children of the scroll element: give every message row its own wrapper.
- Rebuilding Markdown elements every poll flickers: reuse unchanged message objects.
- `hc send` waits about 3 s of quiet before typing; messages are typed into the bot, so expect that delay.
- Claude Code names transcript folders after the cwd with every non-alphanumeric character turned into `-`.
- Messages typed with `hc send` are recorded as `<hc from="…">…</hc>`, and Claude Code records a multi-line one as
  `<pasted_content id="…">…</pasted_content id="…">`: unwrap both before looking for a room or DM marker.
- Codex cannot take a session id up front and later compresses its rollouts to `.jsonl.zst`: find a room session by the
  message it answered, and read closed ones with `zstd`. Start Codex with `--no-daemon` under `hc` and
  `-c check_for_update_on_startup=false`, or the update prompt waits for a key nobody presses.
- `claude -n` overwrites the session title; don't pass it.
- `herdr-app check` writes `gpui-kit.d.ts` and `jsconfig.json` into the mod folder.
- Room sessions live in the bot's folder too, so "the newest transcript" may be a room: look up the 1:1 session with
  `botsdb chat-session` (also for `--resume`; `--continue` can pick a room session).
- Two reads of the room (after sending and on a folder change) can overlap: drop events at or below the last seen `seq`.
- Every read of `bots.db` touches `bots.db-shm`, which `watchFolder` reports: ignore batches of only `-shm` paths or the relay
  wakes itself in a loop (measured: 377 `botsdb` processes in 45 s while idle). Each `botsdb` call is a python3 start
  (~100 ms), so one pass reads everything with `relay-snapshot` and the timers poll only while something is waiting.
- A headless `claude -p` for reflection loads every skill and MCP description (676,244 tokens measured); run it in an
  empty folder with `--setting-sources project --tools "" --disable-slash-commands --strict-mcp-config --system-prompt`
  (985 tokens).
- `pane.focus` shows the pane's tab and moves the tab's zoom to it; `pane.zoom` on the zoomed pane unzooms it. A
  `pane.focus` sent right after `pane.rename` is ignored: send it 0.3 s later.
- `run()` returns nothing: find a pane a command made by reading `panes()` again. While a bot starts, a new pane can
  take seconds to appear (wait up to 15 s).
- A mod's module code is shared by all its panes: keep per-pane state (the room, the bot) on the instance, not in a
  module variable.
- `TextView` takes no keys (Ctrl+C never reaches it) and starts no new selection while it holds one: copy on
  `on_selection_change` and redraw the message with a new id.
- Markdown joins lines one newline splits: add hard breaks (two trailing spaces) outside code fences, as the terminal
  shows them.
- Give a pane's content `min_w(0)`, or a wide table or code line widens the pane and pushes its neighbours.
- `image()` draws only files inside the app folder: copy a picture there first.
- After a reboot `hc` brings kept terminals back as bare shells: a live terminal is not a running bot unless its
  program is the agent or it is working.
- Write a new mod's `mod.json` before its `main.js`: a mod folder without one is added to the current layout as a block.

## Done when

- `herdr-app check` passes for all ten mods.
- A bot made with `herdr-bot new` shows in the sidebar; clicking it starts it and shows its chat in its own tab, which
  the tab bar does not list; clicking it in Agents shows its terminal there.
- A message typed in the chat appears at once and the reply arrives as a Markdown bubble, its lines broken as in the
  terminal and each code block with its own Copy.
- "Add to bots together" for two bots shows both chats side by side in one tab.
- In a room with two bots, `@A ask @B ...` produces A's reply, a hand-off pill and B's reply, all under one root.
- After adding a line to `MEMORY.md`, the bot answers about it in its next turn without reading the file.
- `herdr-bot remove` moves the bot folder to `.trash` and `botsdb bots` no longer lists it.
- Inserting the same `send` row twice with `botsdb room-append` reports `inserted: [false]` the second time.
