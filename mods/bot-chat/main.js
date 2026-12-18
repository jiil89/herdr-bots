// Bot chat window: shows the bot's agent session (Claude Code, Codex, … read by botsagent) like a chat app; input goes to the bot terminal with hc send.
// Permission prompts and multiple-choice questions are not in the transcript, so when the bot needs you a card shows what it asks and hands off to the terminal.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, ScrollHandle, TextView } from "gpui-base";
import { props, agents, terminals, run, theme, exec, hc, home, checking, shared, setShared, closeOverlay, openOverlay, panes, spaces, window, watchFolder, readTextFile, appHome, settings } from "herdr";
import * as fs from "fs/promises";

const BIN = (h) => `${h}/.herdr-bots/bin/herdr-bot`;
const BOTSDB = (h) => `${h}/.herdr-bots/bin/botsdb`;
const BOTSAGENT = (h) => `${h}/.herdr-bots/bin/botsagent`;
// Windows does not read a script's #! line: start the runtime's Python scripts through python. It also lacks the macOS tools used below.
const WIN = () => /^[A-Za-z]:/.test(home());
// botsdb and botsagent answer through botsd, one long-running Python process (port and token in ~/.herdr-bots/botsd.json),
// so a poll starts no process (on Windows each costs 0.6-1 s). When it does not answer, start it (at most once a minute) and run the script itself.
let botsd = null, botsdStarted = 0;
async function viaBotsd(script, args) {
  const name = script.split("/").pop();
  if (name !== "botsdb" && name !== "botsagent") return null;
  for (const fresh of botsd ? [false, true] : [true]) {
    try {
      if (fresh) botsd = JSON.parse(await readTextFile(`${home()}/.herdr-bots/botsd.json`));
      const r = await fetch(`http://127.0.0.1:${botsd.port}/`, { method: "POST", body: JSON.stringify({ token: botsd.token, script: name, args }) });
      if (r.ok) return await r.json();
    } catch {}
  }
  if (Date.now() - botsdStarted > 60_000) {
    botsdStarted = Date.now();
    const bin = `${home()}/.herdr-bots/bin/botsd`;
    (WIN() ? exec("python", ["-I", "-X", "utf8", bin]) : exec(bin, [])).catch(() => {});
  }
  return null;
}
const runBot = async (script, args, opts) => (await viaBotsd(script, args))
  ?? (WIN() ? exec("python", ["-I", "-X", "utf8", script, ...args], opts) : exec(script, args, opts));
// The bot-chat panes, and those on screen: in the shown tab of the shown space, not behind another pane's zoom. Timers keep
// running while a chat is out of sight, so they ask (Chat.shown). Looked up at most every 400 ms for all chats, since panes()
// and spaces() copy every pane and tab.
let screenAt = 0, screen = { all: [], on: [] };
function chatsOnScreen() {
  const now = Date.now();
  if (now - screenAt < 400) return screen;
  screenAt = now;
  const tabs = new Map(spaces().filter((s) => s.active).flatMap((s) => s.tabs.filter((t) => t.active).map((t) => [t.id, t])));
  const all = panes().filter((p) => p.mod === "bot-chat");
  return (screen = { all, on: all.filter((p) => tabs.has(p.tab) && (!tabs.get(p.tab).zoomed || p.zoomed)) });
}
// A file's modification time and size, null when it cannot be read.
const statKey = (path) => fs.stat(path).then((s) => `${s.mtimeMs}:${s.size}`, () => null);
const LAMB = "mods/bots/lamb.png";
const COLUMN = 760;
// UI text follows the system language (the Bots mod puts it in shared("bots.lang")): Korean when Korean comes first, English otherwise.
const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);
const WEEK_KO = ["일", "월", "화", "수", "목", "금", "토"];
const WEEK_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const pad = (n) => String(n).padStart(2, "0");
const clock = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const dayLabel = (date) => {
  const today = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const name = tr(`${date.getMonth() + 1}월 ${date.getDate()}일 ${WEEK_KO[date.getDay()]}요일`,
    `${WEEK_EN[date.getDay()]}, ${MONTH_EN[date.getMonth()]} ${date.getDate()}`);
  if (same(date, today)) return tr(`오늘 · ${name}`, `Today · ${name}`);
  if (same(date, yesterday)) return tr(`어제 · ${name}`, `Yesterday · ${name}`);
  return name;
};
const elapsed = (ms) => `${Math.floor(ms / 60000)}:${pad(Math.floor((ms % 60000) / 1000))}`;
const took = (ms) => (ms < 60_000 ? tr(`${Math.max(1, Math.round(ms / 1000))}초`, `${Math.max(1, Math.round(ms / 1000))}s`) : elapsed(ms));
const TOOL_LABELS = { Bash: ["명령", "Run"], PowerShell: ["명령", "Run"], Read: ["읽기", "Read"], Edit: ["수정", "Edit"], Write: ["쓰기", "Write"],
  NotebookEdit: ["수정", "Edit"], Grep: ["검색", "Search"], Glob: ["검색", "Search"], WebFetch: ["웹", "Web"], WebSearch: ["웹 검색", "Web search"],
  Agent: ["에이전트", "Agent"], Task: ["에이전트", "Agent"], Skill: ["스킬", "Skill"], REPL: ["스크립트", "Script"] };
const toolLabel = (name) => (TOOL_LABELS[name] ? tr(...TOOL_LABELS[name]) : name);
// The steps of the turn in progress. In Code Mode each script is a REPL call named by its description, and the tools it
// calls are recorded after it, so they go under it. Without scripts there are no steps, only the tool calls.
function stepsOf(calls) {
  const steps = [];
  for (const c of calls) {
    if (c.name === "REPL") steps.push({ title: c.step || tr("스크립트 실행", "Running a script"), at: c.at, calls: [] });
    else if (steps.length) steps.at(-1).calls.push(c);
  }
  return steps;
}

// Buttons for an empty chat: the "- " lines under SOUL.md's "## Starters" heading, else two general ones.
function startersOf(soul) {
  const lines = (soul ?? "").split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s*starters\b/i.test(l));
  const own = at < 0 ? [] : lines.slice(at + 1).filter((_l, i, rest) => !rest.slice(0, i + 1).some((x) => /^#/.test(x)))
    .filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, "").trim());
  return own.length ? own.slice(0, 4) : [tr("어떤 일을 도와줄 수 있어?", "What can you help me with?"), tr("지금 내가 챙겨야 할 일이 있어?", "Is there anything I should look at now?")];
}

// A reply split at its fenced code blocks, so each block gets its own Copy button (TextView has no block actions).
// The language is taken off the fence: TextView draws its name in the block's top right and colors no code by it.
// A fence not closed yet (a reply still being written) runs to the end.
function splitFences(text) {
  const parts = [];
  let prose = [], code = null;
  const flush = () => { if (prose.join("").trim()) parts.push({ md: prose.join("\n") }); prose = []; };
  for (const line of text.split("\n")) {
    if (code) {
      code.lines.push(line);
      if (new RegExp(`^ {0,3}${code.fence[0]}{${code.fence.length},}\\s*$`).test(line)) {
        parts.push({ md: code.lines.join("\n"), lang: code.lang, code: code.lines.slice(1, -1).join("\n") });
        code = null;
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) { flush(); code = { fence: open[1], lang: line.slice(open[0].length).trim().split(/\s/)[0], lines: [open[0]] }; } else prose.push(line);
  }
  if (code) parts.push({ md: code.lines.join("\n"), lang: code.lang, code: code.lines.slice(1).join("\n") });
  flush();
  return parts;
}

// Markdown joins lines one newline splits (a soft break); a chat keeps them as written, as the terminal does. Lines in a
// fenced code block are left alone.
function hardBreaks(md) {
  let fence = null;
  return md.split("\n").map((line, i, all) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (f?.[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length)) fence = null; return line; }
    if (f) { fence = f; return line; }
    return line.trim() && all[i + 1]?.trim() ? line + "  " : line;
  }).join("\n");
}

// Tables (GFM) are drawn as grids of cells rather than by TextView, so a drag selects a rectangle of cells, as a spreadsheet
// does, instead of running along the text (tableGrid). splitTables takes them out of a message; the text around stays Markdown.
const TABLE_DELIM = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const NUMBER = /^[-+]?[$₩€£¥]?\d[\d,]*(\.\d+)?%?$/;
const CELL_PAD = 10;   // a cell's left and right padding

// A row's cells lie between its unescaped pipes; the pipes at either end are optional.
function cellsOf(line) {
  return line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());
}

// A cell's text without its markup, as it is copied: links keep their text, ** and ` go, \| is a pipe, <br> a space.
function cellText(s) {
  return s.replace(/\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g, "$1").replace(/(?<!\\)\*\*|`/g, "").replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, " ").trim();
}

// A cell's Markdown as pieces drawn one after another: links ({url}), **bold**, `code`, <br> line breaks ({br}), the rest plain.
function cellPieces(s) {
  return s.split(/(\[[^\]]*\]\((?:<[^>]*>|[^)]*)\)|\*\*[^*]+\*\*|`[^`]+`|<br\s*\/?>)/i).filter(Boolean).map((p) => {
    const link = /^\[([^\]]*)\]\((?:<([^>]*)>|([^)]*))\)$/.exec(p);
    if (link) return { text: cellText(link[1]), url: link[2] ?? link[3], code: link[1].startsWith("`") };
    if (/^<br/i.test(p)) return { br: true };
    return { text: /^(\*\*|`)/.test(p) ? cellText(p) : p.replace(/\\\|/g, "|"), bold: p.startsWith("**"), code: p.startsWith("`") };
  });
}

// Markdown split at its tables: { md } for the text between them, { table: { md, align, rows } } for each, rows[0] being its
// header. A table is a header row, a delimiter row (|---|:-:|) with as many cells, then rows until a blank line or a line
// without a pipe; fenced code is left alone. `cell` rewrites each cell (linkPaths in replies). A column the delimiter row
// gives no alignment is right-aligned when its values are all numbers.
function splitTables(md, cell = (s) => s) {
  const lines = md.split("\n"), parts = [];
  let prose = [], fence = null;
  const flush = () => { if (prose.join("").trim()) parts.push({ md: prose.join("\n") }); prose = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], f = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (f?.[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length)) fence = null; }
    else if (f) fence = f;
    else if (/^ {0,3}\S/.test(line) && line.includes("|") && lines[i + 1]?.includes("|") && TABLE_DELIM.test(lines[i + 1])
      && cellsOf(line).length === cellsOf(lines[i + 1]).length) {
      let end = i + 2;
      while (end < lines.length && lines[end].includes("|") && lines[end].trim()) end++;
      const head = cellsOf(line), body = lines.slice(i + 2, end).map(cellsOf);
      const rows = [head, ...body].map((row) => head.map((_, c) => cell(row[c] ?? "")));
      const align = cellsOf(lines[i + 1]).map((d, c) => (/^:-+:$/.test(d) ? "center" : /-:$/.test(d) ? "right" : /^:/.test(d) ? "left"
        : rows.slice(1).some((row) => row[c]) && rows.slice(1).every((row) => !row[c] || NUMBER.test(cellText(row[c]))) ? "right" : "left"));
      flush();
      parts.push({ table: { md: lines.slice(i, end).join("\n"), align, rows } });
      i = end - 1;
      continue;
    }
    prose.push(line);
  }
  flush();
  return parts;
}

// Column widths. A column's natural width holds its longest cell on one line; its least holds its header on one line and the
// longest word of its values. Natural widths that fit in `avail` are kept (a table need not fill the line); otherwise each
// column gets its least and the room left goes to the columns that want more, in proportion to how much more, and only
// those wrap. When even the least widths do not fit, the columns that wrap anyway give way, and words break inside them;
// the others (numbers, single words) only when that is not enough, all alike.
function columnWidths(natural, least, avail) {
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  if (sum(natural) <= avail) return natural;
  if (sum(least) >= avail) {
    const soft = least.map((l, i) => (natural[i] > l ? l : 0)), hard = sum(least) - sum(soft);
    return hard < avail && sum(soft) ? least.map((l, i) => (soft[i] ? (l * (avail - hard)) / sum(soft) : l)) : least.map((l) => (l * avail) / sum(least));
  }
  const want = natural.map((n, i) => Math.max(0, n - least[i])), spare = Math.max(0, avail - sum(least));
  return least.map((l, i) => l + (sum(want) ? (spare * want[i]) / sum(want) : 0));
}

// The cells from one corner to the other as text for a spreadsheet: a row per line, a tab between cells.
function tsv(rows, [r1, c1], [r2, c2]) {
  const cols = [Math.min(c1, c2), Math.max(c1, c2) + 1];
  return rows.slice(Math.min(r1, r2), Math.max(r1, r2) + 1).map((row) => row.slice(...cols).map(cellText).join("\t")).join("\n");
}

// An absolute path in inline code in a reply becomes a link (file:///…) that openLink opens, so the owner need not go find it.
const PATH = /^(?:[A-Za-z]:[\\/]|~[\\/]|\/(?:Users|home|tmp|var|opt|private)\/)[^`]*$/;
const linkPaths = (md) => md.replace(/(?<!`)`([^`\n]+)`(?!`)/g, (all, p) => (PATH.test(p.trim())
  ? `[\`${p}\`](<file:///${encodeURI(p.trim().replace(/\\/g, "/").replace(/^\//, ""))}>)` : all));
// Kinds a click opens in their app. A reply can carry text from outside (a web page, a ticket), so anything else (a program,
// a script) is only shown in its folder, never run; a path without an extension is taken for a folder and opened.
const VIEWABLE = /\.(png|jpe?g|gif|webp|svg|bmp|pdf|html?|md|txt|log|csv|tsv|json|ya?ml|xml|sql|xlsx?|docx?|pptx?)$/i;
function openLink(url) {
  const opener = (args) => (WIN() ? exec("explorer.exe", args) : exec("/usr/bin/open", args)).catch(() => {});
  if (/^https?:\/\//i.test(url)) return opener([url]);
  if (!url.startsWith("file:")) return;
  const p = decodeURI(url.replace(/^file:\/\/\/?/, ""));
  let path = p.startsWith("~") ? home() + p.slice(1) : /^[A-Za-z]:/.test(p) ? p : "/" + p;
  if (WIN()) path = path.replace(/\//g, "\\");
  const name = path.split(/[\\/]/).pop();
  if (VIEWABLE.test(name) || !name.includes(".")) return opener([path]);
  return opener(WIN() ? [`/select,${path}`] : ["-R", path]);
}

// Pictures a reply names by absolute path in inline code show under it, copied into the app folder like mine (copyImages).
const replyImages = (text) => [...(text ?? "").matchAll(/(?<!`)`([^`\n]+\.(?:png|jpe?g|gif|webp|bmp))`(?!`)/gi)]
  .map((x) => x[1].trim()).filter((p) => PATH.test(p)).map((p) => p.replace(/^~(?=[\\/])/, home()));

// botsagent gives messages as {id, role, text, tools: [{name, detail}], at: ms}; the rows want names and details apart.
function toMessage(m) {
  const calls = m.tools ?? [];
  return { ...m, at: m.at ? new Date(m.at) : null, tools: calls.map((c) => c.name), details: calls,
    images: m.role === "assistant" ? [...new Set(replyImages(m.text))] : m.images };
}

// Image paths in a message I sent: the agent keeps the text without them (the files become attachments, `images`).
const IMAGE_PATH = /\S+\.(?:png|jpe?g|gif|webp|bmp)(?=\s|$)/gi;

// Claude Code's question picker on the terminal screen (AskUserQuestion, permission prompts): the question, the numbered
// options with their description lines, and which one the cursor (❯) is on. Null when the screen shows no picker.
// The chat shows it as buttons, since a typed message would land in the picker as keystrokes.
function parseAsk(screen) {
  const lines = screen.split(/\r?\n/);
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/Enter to (select|confirm)|Esc to cancel/.test(lines[i])) { end = i; break; }
  if (end < 0) return null;
  const options = [];
  let desc = [], i = end - 1;
  for (; i >= 0; i--) {
    const raw = lines[i], text = raw.trim();
    if (!text || /^[─━]+$/.test(text)) continue;
    const m = /^\s*(❯|>)?\s*(\d+)\.\s+(.*\S)\s*$/.exec(raw);
    if (m) { options.unshift({ n: Number(m[2]), label: m[3], desc: desc.join(" "), cursor: Boolean(m[1]) }); desc = []; continue; }
    if (/^\s{3,}\S/.test(raw)) { desc.unshift(text); continue; }   // an option's description, indented under it
    break;   // the question, or what the screen showed before the picker
  }
  if (!options.length) return null;
  const question = [];
  for (; i >= 0 && question.length < 4; i--) {
    const text = lines[i].replace(/^[\s│|]+/, "").trim();
    if (!text || /^[─━]{3,}/.test(text)) break;
    question.unshift(text);
  }
  return { question: question.join(" "), options, cursor: (options.find((o) => o.cursor) ?? options[0]).n };
}
// Keys that move the picker's cursor to option n and pick it.
const keysFor = (ask, n) => [...Array(Math.abs(n - ask.cursor)).fill(n > ask.cursor ? "down" : "up"), "enter"];
const withoutImages = (text) => text.replace(IMAGE_PATH, " ").replace(/\s+/g, " ").trim();
// image() draws only files under the app folder: pictures in a chat live (or are copied) here.
const imageDir = (bot) => `bot-images/${bot}`;
const imageKey = (m, path) => `${m.id} ${path}`;
// The path image() takes for a file under the app folder, else null.
function appRelative(path) {
  const p = path.replace(/\\/g, "/"), app = appHome().replace(/\\/g, "/").replace(/\/$/, "");
  return p.toLowerCase().startsWith(app.toLowerCase() + "/") ? p.slice(app.length + 1) : null;
}

export default class BotChat extends View {
  init(_props, cx) {
    const bot = props()?.bot ?? "";
    this.bot = /^[a-z0-9][a-z0-9-]{0,23}$/.test(bot) ? bot : "";
    this.term = `bot-${this.bot}`;
    // A chat is a pane: in the bot's own tab beside its terminal (props.home, made by the Bots mod), or among other bots'
    // chats. A chat window left open by an older version (Herdr reopens kept windows) closes itself.
    this.home = Boolean(props()?.home);
    // The pane header (pane-bots) draws this chat's header: it reads bots.chathead.<key> (publishHead) and sends the chips'
    // clicks in bots.chatcmd.<key>. The key tells this bot's chat in its own tab from the one in the bots together tab.
    this.key = `${this.bot}.${this.home ? "home" : "all"}`;
    this.lastCmd = shared(`bots.chatcmd.${this.key}`)?.at ?? 0;
    if (props()?.overlay && !checking()) closeOverlay(props().overlay);
    this.dir = null;           // the agent's session folder, from the first read
    this.messages = [];
    this.agents = [];          // agents the bot started in its session (botsagent subagents), current conversation only
    // My messages that were sent but are not in the transcript yet; dropped once they appear.
    this.pending = [];
    this.view = null;          // the past session being viewed; null means the current conversation (newest transcript)
    this.clearedAt = 0;        // when New chat was pressed; the view stays empty until a newer transcript appears
    this.sessions = [];
    this.showSessions = false;
    this.doing = "";
    this.showModel = false;
    this.config = null;          // agent, model and effort stored in the database
    this.providers = [];         // agents with their models and efforts (botsagent providers)
    this.pendingRestart = false; // restart after the current turn to apply a model change
    this.copied = null;
    this.scrollTo = null;
    this.tick = 0;
    this.fastUntil = 0;
    this.mtime = "";
    this.error = "";
    this.asking = "";
    this.openTools = new Set();
    this.selGen = new Map();   // message id -> how many selections were copied from it (copySelection)
    // Tables drawn as grids (tableGrid): the selection { key, rows, from, to, dragging, copied } (one table at a time), text
    // widths measured by measurer() (by string, in w() units), each table's room as laid out, and its widths by source.
    this.grid = null;
    this.sizes = new Map();
    this.tableRoom = new Map();
    this.tableLayout = new Map();
    this.unit = 0;   // a measured width per unit of w(): sizes come back scaled by the window's zoom (the root's probe)
    this.attachments = [];    // pictures pasted or dropped, shown above the input and sent as paths after the text
    this.imageCopies = new Map();   // message id + image path outside the app folder -> its copy's app-relative path (copyImages)
    this.scroll = ScrollHandle.new();
    // "Scroll to the end" runs once, after one layout, but replies keep laying out for a few frames (Markdown) and push the
    // end down, so the chat opened in the middle. Hold the end, which also follows a reply as it grows, until the owner
    // scrolls away from it; hold it again once they are back at it.
    this.stick = false;
    this.wasShown = true;
    cx.timer.every(200, (cx) => {
      if (!this.shown()) return;
      const s = this.scroll, atEnd = s.offset().y + s.viewport_size().height >= s.content_size().height - 1;
      if (!this.stick) this.stick = atEnd;
      else if (!atEnd) { this.scrollTo = "end"; cx.notify(); }
    });
    // While the bot works, light its three dots in turn.
    this.pulse = 0;
    // The turn starts when the bot is seen to go from not working to working (statusRows shows the steps since then): kept at
    // "now" while it is not working, so the first frame of a new turn already leaves the previous turn's steps out.
    this.workSince = null;
    cx.timer.every(400, (cx) => {
      if (this.status() !== "working") { this.workSince = Date.now(); return; }
      this.pulse = (this.pulse + 1) % 3;
      if (this.shown()) cx.notify();
    });
    // While the bot needs you, read its screen for a question picker (one hc read every 1.5 s, only then).
    this.ask = null;
    cx.timer.every(1500, (cx) => {
      const terminal = this.terminal();
      if (this.status() !== "blocked" || !terminal) {
        if (this.ask) { this.ask = null; cx.notify(); }
        return;
      }
      if (this.reading || !this.shown()) return;
      this.reading = true;
      cx.spawn(async (cx) => {
        try {
          const r = await hc(["read", terminal.address]);
          const ask = r.code === 0 ? parseAsk(r.stdout) : null;
          if (JSON.stringify(ask) !== JSON.stringify(this.ask)) { this.ask = ask; cx.notify(); }
        } finally { this.reading = false; }
      });
    });
    // The owner knows a bot by the name they gave it, never by its id.
    this.input = TextareaState.new({ placeholder: tr(`${this.title()} 에게 메시지 보내기 (Shift+Enter 줄바꿈)`, `Message ${this.title()} (Shift+Enter for a new line)`) });
    this.input.set_auto_grow(1, 8);   // one line until the text needs more: several chats side by side keep their space
    // Typing / lists the agent's commands (commandPanel): Enter takes the first one, and sends once the input is a whole message.
    this.commands = [];
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", (e, cx) => {
      if (e.shift) return;
      const first = this.commandMatches()[0];
      if (first && this.input.value() !== `/${first.name}`) this.pickCommand(first, cx);
      else this.send(cx);
    });
    // Ctrl+V with an image on the clipboard: save it in the bot's folder and put its path in the message (the agent reads the file).
    this.input.on("paste_other", (_e, cx) => cx.spawn(async (cx) => {
      this.error = tr("이미지를 붙여넣는 중…", "Pasting the image…");
      cx.notify();
      const path = await this.clipboardImage().catch(() => null);
      this.error = path ? "" : tr("클립보드에 이미지가 없습니다", "No image on the clipboard");
      if (path) this.attach([path]);
      cx.notify();
    }));
    this.starters = startersOf("");
    this.upnext = [];
    this.acted = new Set();
    if (checking()) return;
    cx.timer.every(200, (cx) => {
      const on = this.shown();
      if (on) {
        const cmd = shared(`bots.chatcmd.${this.key}`);
        if (cmd?.at > this.lastCmd) { this.lastCmd = cmd.at; this.headCommand(cmd.cmd, cx); }
        this.publishHead();
      }
      // Back in sight (its tab or the window shown again): read now what the slow look out of sight left.
      if (on && !this.wasShown) cx.spawn(async (cx) => { readUpnext(cx); await this.refresh(cx, true); });
      this.wasShown = on;
    });
    cx.spawn(async (cx) => { this.starters = startersOf(await readTextFile(`${home()}/.herdr-bots/${this.bot}/SOUL.md`).catch(() => null)); cx.notify(); });
    // Look around suggestions (upnext.json in the bot folder, written by herdr-bot look): a small file, reread every 3 s.
    const readUpnext = async (cx) => {
      const raw = await readTextFile(`${home()}/.herdr-bots/${this.bot}/upnext.json`).catch(() => null);
      if (raw === this.upnextRaw) return;
      this.upnextRaw = raw;
      try { this.upnext = (JSON.parse(raw ?? "null")?.items ?? []).filter((i) => i.state === "open" && !this.acted.has(i.id)); } catch { this.upnext = []; }
      cx.notify();
    };
    cx.spawn(async (cx) => readUpnext(cx));
    cx.timer.every(3000, (cx) => this.shown() && cx.spawn(async (cx) => readUpnext(cx)));
    // Read as soon as the session folder changes. Before the first chat (no folder yet) or if watching stops, the 2 s check below covers it.
    cx.spawn(async (cx) => {
      await this.load();
      this.scrollTo = "end";
      await this.facts();
      cx.notify();
      this.watching = true;
      for (;;) {
        const changed = await watchFolder(this.dir).catch(() => null);
        if (changed === null) { this.watching = false; return; }
        // Out of sight, the change waits for the slow look below (or for the chat to be shown).
        if (this.shown()) await this.refresh(cx, false); else this.dirty = true;
      }
    });
    // Fallback check, and refresh of the elapsed time and status line while working.
    cx.timer.every(2000, (cx) => cx.spawn(async (cx) => {
      this.rezoom();
      const status = this.status();
      const busy = status === "working" || status === "blocked" || this.runningAgents().length > 0;
      // Transcript changes already refresh; poll only while the bot or an agent it started works, or every 30 s. Out of sight
      // only every 10 s, and only for a bot at work or a change the watcher saw.
      if (this.shown() ? busy || Date.now() - (this.loadedAt ?? 0) > 30_000 : (busy || this.dirty) && Date.now() - (this.lookedAt ?? 0) > 10_000) {
        this.lookedAt = Date.now();
        await this.refresh(cx, true, await this.unchanged());
      }
      if (this.pendingRestart && this.status() !== "working") await this.applyModel(cx);
    }));
    cx.spawn(async (cx) => { await this.loadConfig(); cx.notify(); });
    cx.spawn(async () => {
      const r = await runBot(BOTSAGENT(home()), ["commands", this.bot]).catch(() => null);
      this.commands = r?.code === 0 ? JSON.parse(r.stdout) : [];
    });
  }

  // True when the transcript file is as it was at the last read, so a look can skip botsagent: only while the watcher runs
  // (it sees a newer session's file, which this file's stat cannot), no agent of the bot runs (their files are apart), and
  // for 30 s at most.
  async unchanged() {
    if (!this.watching || this.dirty || this.clearedAt || !this.fileKey || this.runningAgents().length || Date.now() - (this.loadedAt ?? 0) > 30_000) return false;
    return (await statKey(this.file)) === this.fileKey;
  }

  // Whether this chat can be seen. Another tab, a zoomed sibling or a window put away cannot, and its timers slow down.
  // A chat with no pane of its own in the list (a chat window, a pane still being made) counts as shown.
  shown() {
    if (window()?.visible === false) return false;
    const { all, on } = chatsOnScreen();
    const mine = (p) => (this.home ? p.tab === `tb-${this.term}` : !p.tab.startsWith("tb-bot-") && [this.bot, this.title()].includes(p.name));
    return !all.some(mine) || on.some(mine);
  }

  async refresh(cx, withFacts, skipLoad = false) {
    if (this.loading) { this.reloadAgain = true; return; }
    this.loading = true;
    try {
      do {
        this.reloadAgain = false;
        const changed = !skipLoad && await this.load();
        skipLoad = false;   // a change seen meanwhile (reloadAgain) is read in full
        const status = this.status();
        const active = status === "working" || status === "blocked";
        if (active && withFacts) await this.facts();
        // Only rebuild message objects that changed, so nothing flickers.
        if (changed || (active && withFacts)) cx.notify();
      } while (this.reloadAgain);
    } finally {
      this.loading = false;
    }
  }

  async load() {
    this.loadedAt = Date.now();
    this.dirty = false;
    // Taken before the read: a write during it shows as a change at the next look.
    const statBefore = this.file ? await statKey(this.file) : null;
    // The current conversation (no view) is the 1:1 session, room sessions excluded; botsagent picks it.
    const r = await runBot(BOTSAGENT(home()), ["transcript", this.bot, this.view ?? ""]);
    if (r.code !== 0) return false;
    const read = JSON.parse(r.stdout);
    this.dir = read.dir;
    // The stamp is "path:mtime:size": the transcript's own file, for unchanged().
    const file = /^(.*):[^:]+:\d+$/.exec(read.stamp ?? "")?.[1]?.split("#")[0] ?? null;
    this.fileKey = file && file === this.file ? statBefore : null;
    this.file = file;
    // The bot's agents write their own files, so they are compared apart from the transcript's stamp.
    const agents = this.view ? [] : read.agents ?? [];
    const agentsChanged = JSON.stringify(agents) !== JSON.stringify(this.agents);
    this.agents = agents;
    this.shareAgents();
    const { stamp, born } = read;
    // After New chat, stay empty until a newer transcript shows up.
    const waitingNew = this.clearedAt && born < this.clearedAt - 2000;
    const key = waitingNew ? "new" : `${this.view}:${stamp}`;
    if (!stamp || key === this.mtime) return agentsChanged;
    this.mtime = key;
    this.chatTitle = waitingNew ? "" : read.title ?? "";
    if (!waitingNew) this.clearedAt = 0;
    const parsed = waitingNew ? [] : read.messages.map(toMessage);
    // Reuse unchanged message objects so their Markdown is not redrawn.
    const before = new Map(this.messages.map((m) => [m.id, m]));
    const same = (a, b) => a && a.text === b.text && (a.tools?.length ?? 0) === (b.tools?.length ?? 0) && (a.images?.length ?? 0) === (b.images?.length ?? 0) && a.output === b.output;
    // New messages are the ones after the last one already shown. Not "every unknown id": botsagent reads the transcript's
    // last 800 records, so in a long chat the oldest turn starts at another record on each read and gets a new id;
    // taking that for a new reply scrolled the chat to the very top.
    const added = parsed.slice(parsed.map((m) => before.has(m.id)).lastIndexOf(true) + 1);
    this.messages = parsed.map((m) => (same(before.get(m.id), m) ? before.get(m.id) : m));
    this.pending = this.pending.filter((p) => !parsed.some((m) => m.role === "user" && withoutImages(m.text) === withoutImages(p.text) && m.at && m.at.getTime() >= p.at.getTime() - 10_000));
    // My new message scrolls to the end. A reply does not move the view by itself: held at the end (stick) it is followed
    // as it grows, and an owner reading further up is left there. (Scrolling to a reply's start showed its first line at
    // the bottom edge and then let go, so the rest of the reply grew out of sight.)
    if (added.some((m) => m.role === "user")) this.scrollTo = "end";
    await this.copyImages();
    return true;
  }

  // From the terminal info: what the bot asks when it needs you (the msg it reports) and its model.
  async facts() {
    const r = await hc(["get", this.term, "--json"]);
    if (r.code !== 0) return;
    const facts = JSON.parse(r.stdout);
    this.asking = facts.status?.state === "blocked" ? facts.status?.msg ?? "" : "";
    this.doing = facts.status?.state === "working" ? facts.status?.msg ?? "" : "";
  }

  async loadConfig() {
    const r = await runBot(BOTSDB(home()), ["bot-config", this.bot]);
    if (r.code === 0) this.config = JSON.parse(r.stdout);
    if (!this.providers.length) {
      const p = await runBot(BOTSAGENT(home()), ["providers"]);
      if (p.code === 0) this.providers = JSON.parse(p.stdout);
    }
  }

  provider() {
    return this.providers.find((p) => p.id === this.config?.provider) ?? null;
  }

  // The model chip: the model's label from the agent's list, else its id.
  modelLabel() {
    const model = this.config?.model;
    return Object.fromEntries(this.provider()?.models ?? [])[model] ?? model ?? "";
  }

  // Switching the agent takes its default model and effort and starts a new conversation in that agent.
  async chooseProvider(id, cx) {
    const r = await runBot(BOTSAGENT(home()), ["use", this.bot, id]);
    if (r.code !== 0) return;
    this.config = JSON.parse(r.stdout);
    this.pendingRestart = true;
    cx.notify();
    if (this.status() !== "working") await this.applyModel(cx);
  }

  // A model is only picked; clicking an effort (the current one too) saves both and restarts the bot once (continuing
  // the last conversation); while working, after the turn.
  async chooseModel(model, effort, cx) {
    this.pickedModel = null;
    if (model === this.config?.model && effort === this.config?.effort) { cx.notify(); return; }
    await runBot(BOTSDB(home()), ["set-model", this.bot, model, effort]);
    this.config = { ...this.config, model, effort };
    this.pendingRestart = true;
    cx.notify();
    if (this.status() !== "working") await this.applyModel(cx);
  }

  async applyModel(cx) {
    this.pendingRestart = false;
    this.restarting = true;
    cx.notify();
    await runBot(BIN(home()), ["restart", this.bot], { timeout: 120_000 }).catch(() => {});
    this.restarting = false;
    this.mtime = "";
    await this.facts();
    await this.refresh(cx, true);
    cx.notify();
  }

  modelPanel(t) {
    const current = this.config ?? {};
    const provider = this.provider();
    const installed = this.providers.filter((p) => p.installed);
    const option = (id, label, on, onClick) => div().id(id).px(10).py(3).rounded(999).text_size(12).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click(onClick).child(label);
    const model = this.pickedModel ?? current.model;
    const note = this.restarting ? tr("다시 띄우는 중…", "Restarting…") : this.pendingRestart ? tr("작업이 끝나면 다시 띄워 적용합니다", "Applies after this turn")
      : this.pickedModel ? tr("effort를 누르면 모델과 함께 적용합니다", "Click an effort to apply it with the model")
      : tr("모델을 고른 뒤 effort를 누르면 봇을 다시 띄워 적용합니다(대화는 이어집니다)", "Pick a model, then click an effort: the bot restarts to apply them (the conversation continues)");
    return v_flex().flex_none().px(22).py(10).gap(8).border_b_1().border_color(t.border)
      .when(installed.length > 1, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().w(52).text_size(12).text_color(t.dim).child(tr("에이전트", "Agent")))
        .children(installed.map((p) => option(`provider-${p.id}`, p.label, current.provider === p.id, (_e, cx) => cx.spawn(async (cx) => { await this.chooseProvider(p.id, cx); }))))))
      .child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().w(52).text_size(12).text_color(t.dim).child(tr("모델", "Model")))
        .children((provider?.models ?? []).map(([id, label]) => option(`model-${id}`, label, model === id, (_e, cx) => { this.pickedModel = id === current.model ? null : id; cx.notify(); }))))
      .child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().w(52).text_size(12).text_color(t.dim).child("effort"))
        .children((provider?.efforts ?? []).map((e) => option(`effort-${e}`, e, current.effort === e && !this.pickedModel, (_e, cx) => cx.spawn(async (cx) => { await this.chooseModel(model ?? provider.default_model, e, cx); })))))
      .child(div().text_size(11.5).text_color(this.pendingRestart || this.restarting || this.pickedModel ? t.working : t.dim).child(note));
  }

  // Files for the agent travel as paths in the message text (pasted images, dropped files). A picture waits above the input
  // as a thumbnail (send adds its path); one outside the app folder, which image() cannot draw, is copied in first and its
  // copy is sent. Other files, and a picture the copy failed for, go in the text.
  async attach(paths) {
    const shown = [];
    for (const p of paths.filter((p) => /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(p))) {
      const copy = appRelative(p) ? p : await this.copyIn(p);
      if (copy) { shown.push(p); this.attachments.push(copy); }
    }
    const files = paths.filter((p) => !shown.includes(p));
    if (!files.length) return;
    const text = this.input.value();
    this.input.set_value(`${text}${text && !/\s$/.test(text) ? " " : ""}${files.join(" ")} `);
  }

  // A dropped picture copied under the app folder, in a folder of its own (image() keeps the first picture it drew from a path).
  async copyIn(path) {
    const p = path.replace(/\\/g, "/"), name = p.split("/").pop();
    const dir = `${appHome()}/${imageDir(this.bot)}/drop-${Date.now()}`;
    const r = await (WIN()
      ? exec("robocopy", [p.slice(0, -name.length - 1).replace(/\//g, "\\"), dir.replace(/\//g, "\\"), name, "/NJH", "/NJS", "/NP"])
      : exec("/bin/mkdir", ["-p", dir]).then(() => exec("/bin/cp", [p, `${dir}/${name}`]))).catch(() => null);
    return r && (WIN() ? r.code < 8 : r.code === 0) ? `${dir}/${name}` : null;
  }

  attachmentStrip(t) {
    return h_flex().flex_wrap().gap(8).children(this.attachments.map((path, i) => div().id(`att-${i}`).relative().size(64).flex_none()
      .rounded(10).overflow_hidden().border_1().border_color(t.border).cursor_pointer()
      .on_click(() => openOverlay({ mod: "bot-image", kind: "dialog", width: 0.9, height: 0.9, props: { src: appRelative(path), path } }))
      .child(image(appRelative(path)).size(64))
      // The number the agent will see (Image #n): pictures go after the text in this order.
      .child(div().absolute().top(3).left(3).min_w(18).h(18).px(4).rounded(9).bg(t.background).text_size(11).text_color(t.foreground)
        .flex().items_center().justify_center().child(String(i + 1)))
      .child(div().id(`att-x-${i}`).absolute().top(3).right(3).size(18).rounded(9).bg(t.background).text_size(11).text_color(t.foreground)
        .flex().items_center().justify_center().cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.attachments.splice(i, 1); cx.notify(); }).child("×"))));
  }

  // A picture outside the app folder (an older paste, a dropped file) is copied in once to be drawn. fs.writeFile writes
  // no bytes here (2026-11-27), so the system copies it: robocopy and cp take the paths as arguments, never as a command.
  // Each message has its own copy: image() keeps showing the first picture it drew from a path, so a later picture of the
  // same name showed the old one (2026-12-02). An existing copy stays, so a reply keeps the picture it was sent with.
  // Not for a message without a lasting id (no time, or the chat's cut-off first reply, see load): those share one copy per name.
  async copyImages() {
    let copiedAny = false;
    const lasting = (m) => m.at && !(m === this.messages[0] && m.role === "assistant");
    for (const [m, path, i] of this.messages.flatMap((m) => (m.images ?? []).map((path, i) => [m, path, i]))) {
      const key = imageKey(m, path), own = lasting(m);
      if (appRelative(path) || this.imageCopies.has(key)) continue;
      this.imageCopies.set(key, null);
      const sub = imageDir(this.bot) + (own ? `/${m.id.replace(/[^\w-]/g, "_")}-${i}` : "");
      const p = path.replace(/\\/g, "/"), name = p.split("/").pop(), dir = `${appHome()}/${sub}`;
      const r = await (WIN()
        ? exec("robocopy", [p.slice(0, -name.length - 1).replace(/\//g, "\\"), dir.replace(/\//g, "\\"), name, ...(own ? ["/XC", "/XN", "/XO"] : []), "/NJH", "/NJS", "/NP"])
        : exec("/bin/mkdir", ["-p", dir]).then(() => exec("/bin/cp", [p, `${dir}/${name}`]))).catch(() => null);
      if (r && (WIN() ? r.code < 8 : r.code === 0)) { this.imageCopies.set(key, `${sub}/${name}`); copiedAny = true; }   // robocopy: below 8 is success
    }
    return copiedAny;
  }

  // The clipboard's image as a PNG (a mod cannot read clipboard images itself). Windows only for now. It is saved under the
  // app folder, the only place image() draws from, so the bubble shows it at once.
  async clipboardImage() {
    if (!WIN()) return null;
    const path = `${appHome()}/${imageDir(this.bot)}/${new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 17)}.png`.replace(/\//g, "\\");
    // The path holds only the app folder, the checked bot id and digits, so it is safe inside the single quotes.
    const script = `$i = Get-Clipboard -Format Image; if (-not $i) { exit 1 }; $p = '${path.replace(/'/g, "''")}'; New-Item -ItemType Directory -Force (Split-Path $p) > $null; $i.Save($p, [Drawing.Imaging.ImageFormat]::Png)`;
    const r = await exec("powershell", ["-NoProfile", "-STA", "-Command", script], { timeout: 20_000 });
    return r.code === 0 ? path : null;
  }

  // The display name set in the Bots section; the folder name when there is none.
  title() {
    return shared("bots.titles")?.[this.bot] || this.bot;
  }

  terminal() {
    // After a reboot a kept bot terminal holds a bare shell: that is no bot to type to (send() starts it again).
    return terminals().find((x) => x.labels?.["herdr.bot"] === this.bot && !x.labels?.["herdr.room"] && x.state === "live"
      && (!x.program?.shell || x.status === "working")) ?? null;
  }

  status() {
    const terminal = this.terminal();
    return terminal ? agents().find((a) => a.address === terminal.address)?.status ?? "idle" : null;
  }

  // A suggestion taken (its ask goes out like a typed message) or put away; herdr-bot upnext records it for the next look.
  actOn(item, state, cx) {
    this.acted.add(item.id);
    this.upnext = this.upnext.filter((i) => i.id !== item.id);
    if (state === "started") { this.input.set_value(item.ask); this.send(cx); }
    cx.notify();
    runBot(BIN(home()), ["upnext", this.bot, item.id, state, "--quiet"]).catch(() => {});
  }

  // Show a sent message as a bubble at once and scroll to it. hc send waits until input is quiet (about 3 s), so it runs in the background.
  send(cx) {
    const text = [this.input.value().trim(), ...this.attachments].filter(Boolean).join(" ");
    if (!text) return;
    // /model and /effort open the chat's own picker (the model chip) instead of the agent's: that one opens in the terminal,
    // and its choice is gone at the bot's next start, which uses the model saved for the bot.
    if (/^\/(model|effort)$/.test(text)) {
      this.input.set_value("");
      this.showModel = true;
      cx.notify();
      return;
    }
    const message = { id: `pending-${Date.now()}`, role: "user", text, at: new Date(), pending: true };
    this.pending.push(message);
    this.input.set_value("");
    this.attachments = [];
    this.error = "";
    this.scrollTo = "end";
    this.fastUntil = Date.now() + 60_000;
    cx.notify();
    cx.spawn(async (cx) => {
      if (!this.terminal()) {
        message.note = tr("봇을 띄우는 중", "starting the bot");
        cx.notify();
        await runBot(BIN(home()), ["start", this.bot], { timeout: 120_000 }).catch(() => {});
        message.note = "";
      }
      // By address: a finished terminal can keep the bot's name (bot-x) and take a send meant for the live one.
      const sent = await hc(["send", this.terminal()?.address ?? this.term, text]);
      // A / command the agent records shows from the transcript, with what it printed. One it does not record (it only
      // opened a screen in the terminal) would stay "sending" for good: let its bubble go a little after it was sent.
      if (sent.code === 0 && text.startsWith("/")) {
        message.note = tr("명령 보냄", "command sent");
        cx.notify();
        cx.timer.after(8000, (cx) => { this.pending = this.pending.filter((p) => p !== message); cx.notify(); });
      }
      if (sent.code === 0) return;
      message.failed = sent.stderr.trim() || tr("보내지 못했습니다. 터미널에서 확인하세요.", "Could not send. Check the terminal.");
      cx.notify();
    });
  }

  // A message view never holds the keyboard, so Ctrl+C cannot reach its selection: copy it when the drag ends, as a terminal
  // does. A TextView also starts no new selection while it holds one, so the view is redrawn fresh (a new id) after each copy.
  copySelection(m, s, cx) {
    if (!s?.text) return;
    cx.write_to_clipboard(s.text);
    this.selGen.set(m.id, (this.selGen.get(m.id) ?? 0) + 1);
    this.copied = m.id;
    cx.notify();
    cx.timer.after(1500, (cx) => { if (this.copied === m.id) { this.copied = null; cx.notify(); } });
  }

  // The commands to offer while the input is one / word still being typed: those starting with it, then those containing it
  // (a plugin's are named plugin:command).
  commandMatches() {
    const typed = /^\/([\w:-]*)$/.exec(this.input.value());
    if (!typed) return [];
    const q = typed[1].toLowerCase(), name = (c) => c.name.toLowerCase();
    return [...this.commands.filter((c) => name(c).startsWith(q)), ...this.commands.filter((c) => !name(c).startsWith(q) && name(c).includes(q))].slice(0, 8);
  }

  // The space after the name ends the / word, which closes the list: arguments or Enter follow.
  pickCommand(command, cx) {
    this.input.set_value(`/${command.name} `);
    this.input.focus();
    cx.notify();
  }

  commandPanel(t, matches) {
    return v_flex().w_full().gap(1).p(6).rounded(14).border_1().border_color(t.border).bg(t.surface)
      .children(matches.map((c, i) => h_flex().id(`command-${c.name}`).w_full().gap(10).px(8).py(5).rounded(8).items_center().cursor_pointer()
        .when(i === 0, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.pickCommand(c, cx))
        .child(div().flex_none().text_size(13).font_medium().text_color(t.foreground).child(`/${c.name}`))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(c.about))
        .when(i === 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child("Enter")))));
  }

  // The bot's terminal is the other pane of its tab: pane.focus shows it there and moves the tab's zoom to it, hiding the chat.
  toTerminal() {
    const pane = panes().find((p) => p.tab === `tb-${this.term}` && p.terminal);
    if (pane) run("pane.focus", { pane: pane.pane });
  }

  // In the bot's own tab the chat and the terminal take turns (one is zoomed). A restart closes the terminal's pane and the
  // new terminal joins unzoomed, the two side by side: take the place again then.
  rezoom() {
    if (!this.home) return;
    const mine = panes().filter((p) => p.tab === `tb-${this.term}`);
    const terminal = mine.find((p) => p.terminal)?.pane ?? null, chat = mine.find((p) => p.mod === "bot-chat");
    const joined = this.terminalPane !== undefined && terminal && terminal !== this.terminalPane;
    if (joined && chat && !mine.some((p) => p.zoomed)) run("pane.zoom", { pane: chat.pane });
    this.terminalPane = terminal;
  }

  // A click on the pane header's model chip or Chats chip (pane-bots).
  headCommand(cmd, cx) {
    if (cmd === "model") this.showModel = !this.showModel;
    if (cmd === "sessions") {
      this.showSessions = !this.showSessions;
      if (this.showSessions) cx.spawn(async (cx) => { await this.loadSessions(); cx.notify(); });
    }
    this.publishHead();
    cx.notify();
  }

  // What the pane header shows for this chat; written only when it changed (setShared re-renders every mod).
  publishHead() {
    const key = `bots.chathead.${this.key}`, head = { model: this.modelLabel(), title: this.chatTitle ?? "", sessions: this.showSessions };
    if (JSON.stringify(shared(key) ?? {}) !== JSON.stringify(head)) setShared(key, head);
  }

  // The session list comes from botsagent, which keeps titles in the local database and rereads only sessions that changed.
  async loadSessions() {
    const r = await runBot(BOTSAGENT(home()), ["sessions", this.bot]);
    const list = r.code === 0 ? JSON.parse(r.stdout) : [];
    this.sessions = list.map((x) => ({ ...x, at: new Date(x.at * 1000) }));
  }

  openSession(session, cx) {
    this.view = session.current ? null : session.id;
    this.showSessions = false;
    this.mtime = "";
    this.messages = [];
    this.scrollTo = "end";
    cx.spawn(async (cx) => { await this.load(); this.scrollTo = "end"; cx.notify(); });
    cx.notify();
  }

  // New chat: send the agent's new-session command (/clear in Claude Code, /new in Codex).
  newChat(cx) {
    this.view = null;
    this.showSessions = false;
    this.clearedAt = Date.now();
    this.messages = [];
    this.pending = [];
    this.mtime = "";
    this.fastUntil = Date.now() + 60_000;
    cx.spawn(async () => { await hc(["send", this.terminal()?.address ?? this.term, this.provider()?.new_chat ?? "/clear"]); });
    cx.notify();
  }

  // Continue the past conversation being viewed: restart the bot on that session.
  resumeViewed(cx) {
    const id = this.view;
    this.resuming = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await runBot(BIN(home()), ["resume", this.bot, id], { timeout: 120_000 }).catch(() => {});
      this.resuming = false;
      this.view = null;
      this.mtime = "";
      await this.load();
      this.scrollTo = "end";
      cx.notify();
    });
  }

  stop() {
    hc(["interrupt", this.terminal()?.address ?? this.term]).catch(() => {});
  }

  // Display order with date dividers between messages.
  rows() {
    const rows = [];
    let day = "";
    for (const m of [...this.messages, ...this.pending]) {
      const label = m.at ? dayLabel(m.at) : "";
      if (label && label !== day) { rows.push({ divider: label }); day = label; }
      rows.push(m);
    }
    return rows;
  }

  userRow(m, t) {
    const meta = m.failed ?? [this.copied === m.id ? tr("복사됨", "Copied") : "", m.at ? clock(m.at) : "", m.source === "schedule" ? tr("일정 실행", "scheduled") : m.source, m.note || (m.pending ? tr("보내는 중", "sending") : "")].filter(Boolean).join(" · ");
    // A message waiting to be read back shows its own image paths as pictures too.
    const images = m.images ?? (m.pending ? m.text.match(IMAGE_PATH) ?? [] : []);
    const text = m.pending && images.length ? withoutImages(m.text) : m.text;
    // Tables in it are drawn as grids (tableGrid); a bubble with one takes its full width, which the grid fits in.
    const parts = text ? (m.tparts ??= splitTables(text)) : [];
    return v_flex().w_full().items_end().gap(4)
      .when(Boolean(text), (el) => el.child(div().max_w("80%").px(14).py(10).rounded(18).bg(t.selected).text_color(t.foreground).when(m.pending, (el) => el.opacity(0.7))
        .when(parts.some((p) => p.table), (el) => el.w("80%").flex().flex_col().gap(8))
        .children(parts.map((p, i) => (p.table ? this.tableGrid(t, `${m.id}-${i}`, p.table)
          : TextView.markdown(`m-${m.id}-${i}-${this.selGen.get(m.id) ?? 0}`, hardBreaks(p.md)).selectable(true).on_selection_change((s, cx) => this.copySelection(m, s, cx)))))))
      // What a / command printed (the agent shows it in the terminal only).
      .when(Boolean(m.output), (el) => el.child(div().max_w("80%").px(12).py(8).rounded(10).border_1().border_color(t.border).text_size(12.5).text_color(t.muted)
        .child(TextView.markdown(`o-${m.id}`, hardBreaks(m.output)))))
      .children(this.pictures(m, images, t))
      .when(Boolean(meta), (el) => el.child(div().text_size(11).text_color(m.failed ? t.blocked : t.dim).child(meta)));
  }

  // A picture fits a 260×200 box at its own aspect ratio; a click shows it large over the app (bot-image), or, before it
  // is copied into the app folder, opens the file.
  pictures(m, images, t) {
    return images.map((path, i) => div().id(`img-${m.id}-${i}`).cursor_pointer().rounded(12).overflow_hidden().border_1().border_color(t.border)
      .when(m.pending, (el) => el.opacity(0.7))
      .on_click(() => {
        const src = appRelative(path) ?? this.imageCopies.get(imageKey(m, path));
        if (src) openOverlay({ mod: "bot-image", kind: "dialog", width: 0.9, height: 0.9, props: { src, path } });
        else (WIN() ? exec("explorer.exe", [path.replace(/\//g, "\\")]) : exec("/usr/bin/open", [path])).catch(() => {});
      })
      // Until a picture outside the app folder is copied in (copyImages), its file name stands in.
      .child((appRelative(path) ?? this.imageCopies.get(imageKey(m, path)))
        ? image(appRelative(path) ?? this.imageCopies.get(imageKey(m, path))).w(260).h(200)
        : div().px(12).py(8).text_size(12).text_color(t.muted).child(path.replace(/\\/g, "/").split("/").pop())));
  }

  botRow(m, t) {
    const open = this.openTools.has(m.id);
    const names = [...new Set(m.tools)];
    const toolChip = h_flex().id(`tools-${m.id}`).gap(6).px(10).py(4).rounded(8).border_1().border_color(t.border)
      .text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { open ? this.openTools.delete(m.id) : this.openTools.add(m.id); cx.notify(); })
      .child(svg(`mods/workspace-chrome/${open ? "chevron-down" : "chevron-right"}.svg`).size(12))
      .child(tr(`도구 ${m.tools.length}회`, `${m.tools.length} tool calls`) + ` · ${names.slice(0, 3).join(", ")}${names.length > 3 ? " …" : ""}`);
    return h_flex().w_full().items_start().gap(12)
      .child(image(shared("bots.icons")?.[this.bot] || LAMB).size(28).rounded(7).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(6)
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(this.title()))
          .when(Boolean(m.at), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(clock(m.at))))
          .child(div().flex_1())
          .when(Boolean(m.text), (el) => el.child(div().id(`copy-${m.id}`).px(6).py(1).rounded(4).text_size(11.5).cursor_pointer()
            .text_color(this.copied === m.id ? t.done : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.write_to_clipboard(m.text); this.copied = m.id; cx.notify(); cx.timer.after(1500, (cx) => { this.copied = null; cx.notify(); }); })
            .child(this.copied === m.id ? tr("복사됨", "Copied") : tr("복사", "Copy")))))
        .when(m.tools.length > 0, (el) => el.child(h_flex().child(toolChip)))
        .when(open, (el) => el.child(v_flex().gap(3).pl(4).children((m.details ?? []).map((d, i) =>
          h_flex().id(`tool-${m.id}-${i}`).gap(8).text_size(12)
            .child(div().flex_none().text_color(t.muted).child(d.name))
            .child(div().min_w(0).truncate().text_color(t.dim).child(d.detail))))))
        .when(Boolean(m.text), (el) => el.child(v_flex().gap(8).text_color(t.foreground).children((m.parts ??= splitFences(m.text).flatMap((p) => (p.code === undefined ? splitTables(p.md, linkPaths) : [p]))).map((p, i) => {
          if (p.table) return this.tableGrid(t, `${m.id}-${i}`, p.table);
          const view = TextView.markdown(`m-${m.id}-${i}-${this.selGen.get(m.id) ?? 0}`, p.code === undefined ? linkPaths(hardBreaks(p.md)) : p.md)
            .selectable(true).on_selection_change((s, cx) => this.copySelection(m, s, cx)).on_link_click((url) => openLink(url));
          if (p.code === undefined) return div().child(view);
          // A code block copies its code alone (without the fence) from the button at the right of the line above it, where it
          // covers neither the language nor a long line of code.
          const key = `${m.id}-code-${i}`;
          return v_flex().child(h_flex().items_center().pl(12).pr(6).py(3).border_t_1().border_l_1().border_r_1().border_color(t.border)
            .text_size(11.5).text_color(t.dim).child(div().flex_1().min_w(0).truncate().child(p.lang)).child(div().id(`copy-${key}`).flex_none().px(8).py(2).rounded(6).cursor_pointer()
            .text_color(this.copied === key ? t.done : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.write_to_clipboard(p.code); this.copied = key; cx.notify(); cx.timer.after(1500, (cx) => { if (this.copied === key) { this.copied = null; cx.notify(); } }); })
            .child(this.copied === key ? tr("복사됨", "Copied") : tr("복사", "Copy")))).child(view);
        }))))
        .when(m.images.length > 0, (el) => el.child(h_flex().flex_wrap().gap(8).children(this.pictures(m, m.images, t)))));
  }

  // A table as a grid of cells (splitTables). Its columns fit their text (columnWidths) in the room the chat gives it, again
  // when that changes. Text widths are measured once by invisible copies (measurer) and kept by string; the widths by the
  // table's source and room. A drag from one cell to another selects the rectangle between them, letting go copies it
  // (finishGrid), and a press outside the table lets the selection go.
  tableGrid(t, key, table) {
    const { rows } = table, unit = this.unit, room = (this.tableRoom.get(key) ?? 0) / (unit || 1) - 2;
    const words = (raw) => cellText(raw).split(/(?<=\s)/).filter((w) => w.trim());   // as pieceViews draws them, each with its space
    table.need ??= [...new Set([...rows.flat().map((raw) => `c:${raw}`), ...rows.slice(1).flat().flatMap((raw) => words(raw).map((w) => `w:${w}`))])];
    const missing = unit ? table.need.filter((k) => !this.sizes.has(k)) : [];
    let layout = this.tableLayout.get(table.md);
    if (unit && room > 0 && !missing.length && layout?.room !== room) {
      const size = (k) => this.sizes.get(k) + 2 * CELL_PAD + 2;   // the padding, the cell's border and a pixel to spare
      const natural = rows[0].map((_, c) => Math.max(...rows.map((row) => size(`c:${row[c]}`))));
      const least = rows[0].map((_, c) => Math.max(size(`c:${rows[0][c]}`), ...rows.slice(1).flatMap((row) => words(row[c]).map((w) => size(`w:${w}`)))));
      layout = { room, widths: columnWidths(natural, least, room) };
      this.tableLayout.set(table.md, layout);
    }
    const g = this.grid?.key === key ? this.grid : null;
    const inBox = (r, c) => Boolean(g) && r >= Math.min(g.from[0], g.to[0]) && r <= Math.max(g.from[0], g.to[0]) && c >= Math.min(g.from[1], g.to[1]) && c <= Math.max(g.from[1], g.to[1]);
    const width = layout ? layout.widths.reduce((a, b) => a + b, 0) : 0;
    return div().id(`grid-room-${key}`).w_full().relative()
      .on_size_change((s, cx) => { if (this.tableRoom.get(key) !== s.width) { this.tableRoom.set(key, s.width); cx.notify(); } })
      .when(missing.length > 0, (el) => el.child(this.measurer(t, key, missing)))
      .when(Boolean(layout), (el) => el.child(v_flex().id(`grid-${key}`).relative().flex_none().w(width + 2).border_1().border_color(t.border)
        .when(Boolean(g), (x) => x.on_mouse_down_out((_e, cx) => { if (this.grid === g && !g.dragging) { this.grid = null; cx.notify(); } }))
        .children(rows.map((row, r) => h_flex().items_stretch().when(r < rows.length - 1, (x) => x.border_b_1()).border_color(t.border)
          .children(row.map((_raw, c) => this.gridCell(t, key, table, r, c, layout.widths[c], inBox(r, c), g)))))
        .when(Boolean(g?.copied), (x) => x.child(div().absolute().top(-10).right(8).px(6).rounded(4).bg(t.solid).text_color(t.solid_foreground)
          .text_size(11).child(tr("복사됨", "Copied"))))));
  }

  gridCell(t, key, table, r, c, width, selected, g) {
    const align = table.align[c];
    return div().id(`cell-${key}-${r}-${c}`).flex_none().w(width).px(CELL_PAD).py(7).overflow_hidden().flex().flex_wrap().items_start().content_start()
      .when(align === "right", (x) => x.justify_end()).when(align === "center", (x) => x.justify_center())
      .when(c < table.align.length - 1, (x) => x.border_r_1()).border_color(t.border)
      .when(r === 0, (x) => x.bg(t.foreground + "0f"))   // as TextView drew a header: the text color at 6% over the background
      .when(selected, (x) => x.bg(t.selection))
      .on_mouse_down("left", (_e, cx) => { this.grid = { key, rows: table.rows, from: [r, c], to: [r, c], dragging: true }; cx.notify(); })
      .when(Boolean(g?.dragging), (x) => x.on_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") return this.finishGrid(cx);   // let go outside the window
        if (g.to[0] !== r || g.to[1] !== c) { g.to = [r, c]; cx.notify(); }
      }))
      .children(this.pieceViews(t, table.rows[r][c], `cell-${key}-${r}-${c}`));
  }

  // A cell's pieces (cellPieces), plain and bold text a word at a time: the cell wraps between words (text alone breaks
  // Korean between any two syllables), and min_w(0) lets a word longer than the cell wrap inside it. `id` is given for a
  // cell drawn, not for the measurer's copies: a link there opens on a click, and pressing it starts no selection.
  pieceViews(t, raw, id) {
    return cellPieces(raw).flatMap((p, i) => (p.br ? [div().w_full().h(0)] : (p.code || p.url ? [p.text] : p.text.split(/(?<=\s)/)).map((word, j) => div().min_w(0)
      .when(Boolean(p.bold), (x) => x.font_semibold())
      .when(Boolean(p.code), (x) => x.rounded(3).bg(t.foreground + "0f").font_family(String(settings()?.font ?? "monospace")).text_size(12.5))
      .when(Boolean(p.url), (x) => x.text_color(t.accent))
      .when(Boolean(p.url && id), (x) => x.id(`${id}-${i}-${j}`).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => openLink(p.url)))
      .child(word))));
  }

  // Invisible one-line copies of a table's cells (c:<cell>) and words (w:<word>), laid out to read their widths.
  measurer(t, key, keys) {
    return div().absolute().top_0().left_0().invisible().children(keys.map((k, i) => h_flex().id(`measure-${key}-${i}`).absolute().whitespace_nowrap()
      .children(k.startsWith("c:") ? this.pieceViews(t, k.slice(2)) : [div().child(k.slice(2))])
      .on_size_change((s, cx) => { if (!this.sizes.has(k) && this.unit) { this.sizes.set(k, s.width / this.unit); cx.notify(); } })));
  }

  // Letting go of a drag in a table copies the rectangle as TSV and shows "Copied" on the table for a moment.
  finishGrid(cx) {
    const g = this.grid;
    g.dragging = false;
    g.copied = true;
    cx.write_to_clipboard(tsv(g.rows, g.from, g.to));
    cx.notify();
    cx.timer.after(1500, (cx) => { g.copied = false; cx.notify(); });
  }

  statusRows(status, t) {
    const terminal = this.terminal();
    if (status === "blocked") {
      return [h_flex().w_full().px(14).py(12).gap(12).items_center().rounded(12)
        .bg(t.blocked + "10").border_1().border_color(t.blocked + "40")
        .child(image(shared("bots.icons")?.[this.bot] || LAMB).size(22).rounded(6).flex_none())
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(13).font_semibold().text_color(t.foreground).child(tr("확인이 필요해요", "Needs you")))
          .child(div().truncate().text_size(12.5).text_color(t.muted).child(this.asking || tr("봇이 권한 확인이나 선택을 기다립니다", "The bot is waiting for a permission or a choice"))))
        .child(div().id("answer-in-terminal").flex_none().px(12).py(6).rounded(8).bg(t.solid).text_color(t.solid_foreground)
          .text_size(12.5).cursor_pointer().on_click(() => this.toTerminal()).child(tr("터미널에서 답하기", "Answer in terminal")))];
    }
    const now = Date.now();
    const lastUser = [...this.messages].reverse().find((m) => m.role === "user" && m.at);
    // Agents the bot started (Claude Code subagents): the running ones, and with them the ones done since the last message
    // sent. They can run on after the bot's turn ends; then the card stays with only them.
    const running = this.runningAgents();
    const agents = this.agents.filter((a) => running.includes(a) || (a.done && a.last_at >= (lastUser?.at.getTime() ?? now)));
    const card = (head, rows) => v_flex().w_full().px(12).py(10).gap(5).rounded(12).bg(t.working + "10").border_1().border_color(t.working + "40")
      .child(h_flex().gap(10).items_center().text_size(12.5).text_color(t.muted)
        .child(h_flex().flex_none().gap(3).children([0, 1, 2].map((i) => div().size(6).rounded(3).bg(t.working).opacity(i === this.pulse ? 1 : 0.3))))
        .child(div().min_w(0).truncate().child(head)))
      .children(rows)
      .when(agents.length > 0 && rows.length > 0, (el) => el.child(div().w_full().h(1).my(3).bg(t.border)))
      .children(agents.map((a) => this.agentRow(a, t, now)));
    if (status !== "working") return running.length ? [card(tr(`에이전트 ${running.length}개 실행 중`, `${running.length} agents running`), [])] : [];
    const workers = terminal ? terminals().filter((x) => x.parent === terminal.address && x.state === "live").length : 0;
    // The turn in progress: the tool calls since the bot started working, or, in a chat opened mid-turn, since the last message
    // sent. Not "the reply after the last message": until a message sent reaches the transcript that is the previous turn, and
    // a message sent while the bot works lands in the middle of the turn. (Poll only waits for a script, so it is no step.)
    const since = (this.workSince ?? lastUser?.at.getTime() ?? now) - 1000;
    const calls = this.messages.filter((m) => m.role === "assistant").flatMap((m) => m.details ?? []).filter((d) => d.name !== "Poll" && d.at >= since);
    const steps = stepsOf(calls);
    const count = steps.length ? tr(`${steps.length}단계째`, `step ${steps.length}`) : calls.length ? tr(`도구 ${calls.length}회`, `${calls.length} tool calls`) : "";
    // The agent's own status line (hc) can run ahead of the transcript; shown unless it repeats the current step.
    const doing = this.doing !== steps.at(-1)?.title ? this.doing : "";
    const parts = [tr("작업 중", "Working"), lastUser ? elapsed(now - lastUser.at.getTime()) : "", count, doing, workers ? tr(`워커 ${workers}개 실행 중`, `${workers} workers running`) : "",
      running.length ? tr(`에이전트 ${running.length}개`, `${running.length} agents`) : ""];
    const head = parts.filter(Boolean).join(" · ");
    // Before its first tool call (reading the request, thinking) the card stays, with that as its only row.
    if (!calls.length) return [card(head, [h_flex().gap(8).items_center().text_size(12.5)
      .child(div().flex_none().w(14).text_color(t.working).child("●"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(tr("요청을 읽고 생각하는 중", "Reading the request and thinking")))])];
    // A finished item shows how long it took (until the next one started); the current one, how long it has run.
    const row = (item, next, sub) => h_flex().w_full().gap(8).items_center().text_size(sub || !steps.length ? 12 : 12.5).when(sub, (el) => el.pl(22))
      .child(div().flex_none().w(14).text_color(next ? t.done : t.working).child(next ? "✓" : "●"))
      .when(sub || !steps.length, (el) => el.child(div().flex_none().w(56).truncate().text_color(t.muted).child(toolLabel(item.name))))
      .child(div().flex_1().min_w(0).truncate().text_color(sub || !steps.length ? (next ? t.dim : t.foreground) : t.foreground).child(item.title ?? item.detail ?? ""))
      .child(div().flex_none().text_color(t.dim).child(next ? took(next.at - item.at) : elapsed(now - item.at)));
    const rows = [];
    if (steps.length) {
      steps.slice(-3).forEach((s, i, shown) => rows.push(row(s, shown[i + 1], false)));
      const current = steps.at(-1).calls;
      current.slice(-3).forEach((c, i, shown) => rows.push(row(c, shown[i + 1], true)));
    } else calls.slice(-4).forEach((c, i, shown) => rows.push(row(c, shown[i + 1], false)));
    return [card(head, rows)];
  }

  // An agent the bot started: its name and time, and for a running one its latest tool call.
  agentRow(a, t, now) {
    const last = a.last ? `${toolLabel(a.last.name)}${a.last.detail ? `  ${a.last.detail}` : ""}` : "";
    return v_flex().w_full().gap(1)
      .child(h_flex().w_full().gap(8).items_center().text_size(12.5)
        .child(div().flex_none().w(14).text_color(a.done ? t.done : t.working).child(a.done ? "✓" : "●"))
        .child(div().flex_none().w(56).truncate().text_color(t.muted).child(tr("에이전트", "Agent")))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(a.title || a.kind))
        .child(div().flex_none().text_color(t.dim).child(a.done ? took(a.last_at - a.at) : elapsed(now - a.at))))
      .when(!a.done && Boolean(last), (el) => el.child(div().pl(78).text_size(11.5).text_color(t.dim).truncate().child(last)));
  }

  // Running: not marked finished, and the bot is on. ponytail: an agent whose session died is never marked finished, so one
  // silent for 15 minutes is taken for gone (a longer single command would drop it from view; raise the limit if that shows).
  runningAgents() {
    return this.terminal() ? this.agents.filter((a) => !a.done && Date.now() - a.last_at < 15 * 60_000) : [];
  }

  // The running ones also show under the bot's row in the Agents list (agents-bots), which reads them from here.
  shareAgents() {
    if (this.view) return;
    const key = `bots.subagents.${this.bot}`, running = this.runningAgents().map(({ id, title, at }) => ({ id, title, at }));
    if (JSON.stringify(shared(key) ?? []) !== JSON.stringify(running)) setShared(key, running);
  }

  sessionList(t) {
    const row = (session) => v_flex().id(`session-${session.id}`).px(12).py(8).gap(2).rounded(8).cursor_pointer()
      .when((this.view ?? this.sessions[0]?.id) === session.id, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openSession(session, cx))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(session.title))
        .when(session.current, (el) => el.child(div().flex_none().px(6).rounded(4).text_size(11).text_color(t.done).child(tr("지금 대화", "current"))))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(session.at.toDateString() === new Date().toDateString() ? clock(session.at) : `${session.at.getMonth() + 1}/${session.at.getDate()}`)));
    return v_flex().id("session-list").flex_1().min_h(0).overflow_y_scrollbar().px(12).py(10).gap(2)
      .child(h_flex().id("new-chat").px(12).py(8).mb(6).gap(8).items_center().rounded(8).cursor_pointer().bg(t.solid).text_color(t.solid_foreground)
        .on_click((_e, cx) => this.newChat(cx)).child(tr("+ 새 대화", "+ New chat")))
      .when(this.sessions.length === 0, (el) => el.child(div().px(12).py(8).text_color(t.dim).child(tr("대화가 없습니다", "No chats"))))
      .children(this.sessions.map(row));
  }

  pastBanner(t) {
    const title = this.sessions.find((x) => x.id === this.view)?.title ?? tr("지난 대화", "Past chat");
    const button = (id, label, filled, onClick) => div().id(id).flex_none().px(12).py(6).rounded(8).text_size(12.5).cursor_pointer()
      .when(filled, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!filled, (el) => el.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_click(onClick).child(label);
    return h_flex().flex_none().w_full().justify_center().px(20).pb(18).pt(6)
      .child(h_flex().w_full().max_w(COLUMN).px(14).py(12).gap(10).items_center().rounded(12).border_1().border_color(t.border).bg(t.surface)
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(12).text_color(t.dim).child(tr("지난 대화를 보고 있습니다", "Viewing a past chat")))
          .child(div().truncate().text_size(13).text_color(t.foreground).child(title)))
        .child(button("back-current", tr("지금 대화로", "Back to current"), false, (_e, cx) => this.openSession({ current: true }, cx)))
        .child(button("resume", this.resuming ? tr("여는 중…", "Opening…") : tr("이 대화 이어가기", "Continue this chat"), true, (_e, cx) => { if (!this.resuming) this.resumeViewed(cx); })));
  }

  // The bot's question picker as buttons: a click moves the picker's cursor there and presses Enter; Esc cancels.
  askPanel(t) {
    const ask = this.ask, address = this.terminal()?.address;
    const press = (keys) => (_e, cx) => {
      this.ask = null;
      cx.notify();
      if (address) hc(["keys", address, ...keys]).catch(() => {});
    };
    return v_flex().w_full().gap(2).p(6).rounded(14).border_1().border_color(t.blocked).bg(t.surface)
      .child(h_flex().px(8).pt(2).gap(8).items_start()
        .child(div().flex_1().min_w(0).text_size(13).font_medium().text_color(t.foreground).child(ask.question || tr("응답이 필요합니다", "Needs your answer")))
        .child(div().id("ask-esc").flex_none().px(8).h(22).rounded(6).flex().items_center().text_size(12).text_color(t.muted).cursor_pointer()
          .hover((x) => x.bg(t.hover).text_color(t.foreground)).on_click(press(["esc"])).child(tr("취소", "Cancel"))))
      .children(ask.options.map((o) => h_flex().id(`ask-${o.n}`).w_full().items_start().gap(10).px(8).py(6).rounded(10).cursor_pointer()
        .when(o.cursor, (x) => x.bg(t.hover)).hover((x) => x.bg(t.hover)).on_click(press(keysFor(ask, o.n)))
        .child(div().flex_none().w(18).text_size(12.5).text_color(t.muted).child(`${o.n}.`))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(13.5).text_color(t.foreground).child(o.label))
          .when(Boolean(o.desc), (x) => x.child(div().text_size(12).text_color(t.muted).child(o.desc))))));
  }

  // Up next: what the last look around suggested. Take one (its ask is sent as your message) or put it away (not suggested again).
  upnextPanel(t) {
    const small = (id, label, f, primary) => h_flex().id(id).h(26).px(10).items_center().rounded(7).text_size(12).cursor_pointer().flex_none()
      .when(primary, (x) => x.bg(t.solid).text_color(t.solid_foreground).font_medium())
      .when(!primary, (x) => x.text_color(t.muted).hover((y) => y.bg(t.hover).text_color(t.foreground))).on_click(f).child(label);
    const openLink = (url) => /^https?:\/\//i.test(url) && (WIN() ? exec("explorer.exe", [url]) : exec("/usr/bin/open", [url])).catch(() => {});
    return v_flex().w_full().gap(2).p(6).rounded(14).border_1().border_color(t.border).bg(t.surface)
      .child(h_flex().px(8).pt(2).items_center()
        .child(div().text_size(12).font_medium().text_color(t.muted).child(tr(`다음 할 일 ${this.upnext.length}`, `Up next ${this.upnext.length}`)))
        .child(div().flex_1())
        .child(small("upnext-settings", tr("둘러보기 설정", "Settings"), () => run(`bots.look-${this.bot}`))))
      .children(this.upnext.map((i) => h_flex().id(`up-${i.id}`).w_full().items_start().gap(10).px(8).py(8).rounded(10)
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(13.5).font_medium().text_color(t.foreground).child(i.title))
          .when(Boolean(i.why), (x) => x.child(div().text_size(12.5).text_color(t.muted).child(i.why)))
          .when(Boolean(i.link), (x) => x.child(div().id(`up-link-${i.id}`).text_size(12).text_color(t.accent).truncate().cursor_pointer()
            .on_click(() => openLink(i.link)).child(i.link))))
        .child(h_flex().flex_none().gap(4).pt(1)
          .child(small(`up-hide-${i.id}`, tr("숨기기", "Dismiss"), (_e, cx) => this.actOn(i, "dismissed", cx)))
          .child(small(`up-go-${i.id}`, tr("맡기기", "Do it"), (_e, cx) => this.actOn(i, "started", cx), true)))));
  }

  render(cx) {
    const t = theme();
    const status = this.status();
    const terminal = this.terminal();
    const working = status === "working";
    // scroll_to_item only reaches direct children of the scroll element, so each row gets its own centered wrapper.
    const line = (child, top = 11, bottom = 11) => h_flex().w_full().flex_none().justify_center().pt(top).pb(bottom)
      .child(v_flex().w_full().max_w(COLUMN).px(20).child(child));
    const ordered = this.rows();
    const items = ordered.map((r) => line(r.divider
      ? h_flex().w_full().justify_center().child(div().text_size(11.5).text_color(t.dim).child(r.divider))
      : r.role === "user" ? this.userRow(r, t) : this.botRow(r, t)));
    const status_ = this.statusRows(status, t).map((row) => line(row));
    // Follow-up buttons: the bot's suggestions under its last reply (botsagent reads them from a hidden line), or the starters in an empty chat.
    const last = this.messages.at(-1);
    const suggestions = this.view || working || this.pending.length ? []
      : this.messages.length === 0 ? (terminal ? this.starters : [])
      : last?.role === "assistant" ? (last.next ?? []) : [];
    if (suggestions.length) items.push(line(v_flex().items_start().gap(6).pl(40)
      .children(suggestions.map((q, i) => h_flex().id(`next-${i}`).max_w("100%").px(12).py(6).rounded(14).border_1().border_color(t.border)
        .text_size(13).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover).border_color(t.accent))
        .on_click((_e, cx) => { this.input.set_value(q); this.send(cx); })
        .child(div().min_w(0).child(q)))), 0, 11));
    if (this.messages.length === 0 && this.pending.length === 0) items.push(line(div().text_color(t.dim).child(terminal ? tr("아직 대화가 없습니다. 아래에서 말을 걸어 보세요.", "No messages yet. Say something below.") : tr("봇이 꺼져 있습니다. 사이드바 Bots 에서 눌러 띄우세요.", "The bot is off. Click it in the Bots sidebar to start it."))));
    const children = [line(div(), 15, 0), ...items, ...status_, line(div(), 0, 15)];
    if (this.scrollTo) {   // only ever "end"
      this.stick = true;
      this.scroll.scroll_to_item(children.length - 1);
      this.scrollTo = null;
    }
    const matches = this.commandMatches();
    const round = (id, icon, onClick, filled) => div().id(id).size(32).rounded(16).flex_none().flex().items_center().justify_center()
      .cursor_pointer().on_click(onClick)
      .when(filled, (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(!filled, (el) => el.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .child(icon);
    // min_w(0) + overflow_hidden: a wide table or code line must not widen this chat's pane and squeeze the ones beside it.
    // The chat's header (bot, model, conversation name, Chats / Memory / Terminal) is drawn by the pane header (pane-bots).
    return v_flex().id("chat-root").size_full().min_w(0).min_h(0).overflow_hidden().bg(t.background).text_size(14)
      .on_window_mouse_up("left", (_e, cx) => { if (this.grid?.dragging) this.finishGrid(cx); })
      // A box 100 wide, measured: sizes come back scaled by the window's zoom, and w() takes them unscaled (tableGrid).
      .child(div().id("unit-probe").absolute().w(100).h(0).invisible()
        .on_size_change((s, cx) => { if (s.width / 100 !== this.unit) { this.unit = s.width / 100; cx.notify(); } }))
      .when(this.showModel, (body) => body.child(this.modelPanel(t)))
      .when(this.showSessions, (body) => body.child(this.sessionList(t)))
      .when(!this.showSessions, (body) => body.child(v_flex().id("chat").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_scroll_wheel(() => { this.stick = false; })   // the owner scrolls: stop holding the end
        .children(children)))
      .when(!this.showSessions && Boolean(this.view), (body) => body.child(this.pastBanner(t)))
      .when(!this.showSessions && !this.view, (body) => body.child(h_flex().flex_none().w_full().justify_center().px(20).pb(18).pt(6)
        .child(v_flex().w_full().max_w(COLUMN).gap(6)
          .when(Boolean(this.ask), (el) => el.child(this.askPanel(t)))
          .when(this.upnext.length > 0, (el) => el.child(this.upnextPanel(t)))
          .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
          .when(matches.length > 0, (el) => el.child(this.commandPanel(t, matches)))
          .child(v_flex().w_full().px(14).py(8).gap(8).rounded(16).border_1().border_color(t.border).bg(t.surface)
            .on_drop((event, cx) => cx.spawn(async (cx) => { await this.attach(event.paths ?? []); cx.notify(); }))   // files dropped here: their paths
            .when(this.attachments.length > 0, (el) => el.child(this.attachmentStrip(t)))
            .child(h_flex().items_center().gap(8)
              .child(div().flex_1().min_w(0).child(Textarea.new(this.input)))
              .when(working, (el) => el.child(round("stop", div().size(10).rounded(2).bg(t.foreground), () => this.stop(), false)))
              .child(round("send", "↑", (_e, cx) => this.send(cx), true)))))));
  }
}
