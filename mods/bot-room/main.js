// Room window: shows the room's history (local database, botsdb) as colored bubbles per bot and posts your messages to the room.
// By bot (default): one pane per bot, the host on the left; or the whole room as one timeline (handoffs between bots in order).
// Sending to bots and posting their replies is the Bots mod relay's job. This window reads, and writes only your messages.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, ScrollHandle, TextView, InputState, Input } from "gpui-base";
import { props, agents, terminals, run, theme, exec, home, checking, shared, closeOverlay, openOverlay, panes, spaces, window, watchFolder, readTextFile } from "herdr";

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

const LAMB = "mods/bots/lamb.png";
const COLUMN = 720;
const ROUNDS = 3; // same as the relay (bots mod): bot rounds per human message
async function botsdb(...args) {
  const r = await runBot(`${home()}/.herdr-bots/bin/botsdb`, args);
  if (r.code !== 0) throw new Error(`botsdb ${args[0]}: ${r.stderr.trim()}`);
  return JSON.parse(r.stdout);
}
const pad = (n) => String(n).padStart(2, "0");
// Agents a bot can run as (Claude Code, Codex, …) with their models and efforts, from botsagent.
async function providers() {
  const r = await runBot(`${home()}/.herdr-bots/bin/botsagent`, ["providers"]);
  return r.code === 0 ? JSON.parse(r.stdout) : [];
}
const clock = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
// UI text follows the system language (the Bots mod puts it in shared("bots.lang")): Korean when Korean comes first, English otherwise.
const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);
const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// This window looks at the bot's session for its room (not its 1:1 session). Module code is shared by every open room, so the room is passed in.
// A bare shell left in a kept terminal (after a reboot) is not a running bot.
const botTerminal = (bot, room) => terminals().find((x) => x.labels?.["herdr.bot"] === bot && x.labels?.["herdr.room"] === room && x.state === "live"
  && (!x.program?.shell || x.status === "working")) ?? null;
const botStatus = (bot, room) => {
  const terminal = botTerminal(bot, room);
  return terminal ? agents().find((a) => a.address === terminal.address)?.status ?? "idle" : null;
};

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

// A bot's pane: what was sent to it (the owner's messages, another bot handing work over) and what it said, in order.
// An owner message the relay has not sent yet shows in every pane until it goes out.
export function paneEvents(bot, events) {
  const sent = events.filter((e) => e.t === "send");
  const to = new Set(sent.filter((e) => e.bot === bot).map((e) => e.id));
  const out = new Set(sent.map((e) => e.id));
  return events.filter((e) => e.t === "msg" && (e.from === bot || to.has(e.id) || (e.from === "owner" && !out.has(e.id))));
}

// The other members' panes, two to a row on the right (the host has the left side): as many rows as they need.
export const paneRows = (members) => Array.from({ length: Math.ceil((members.length - 1) / 2) }, (_, i) => members.slice(1 + i * 2, 3 + i * 2));

export default class BotRoom extends View {
  init(_props, cx) {
    this.room = props()?.room ?? "";
    this.seq = 0;           // last event number read; only later events are read
    this.meta = { title: this.room, members: [] };
    this.events = [];
    this.optimistic = [];   // my messages already shown but not yet stored
    this.written = [];
    // A room just created with the sidebar + opens with the bot picker expanded.
    this.adding = Boolean(props()?.adding);
    this.showMembers = false;
    this.editingTitle = false;
    this.titleInput = InputState.new({ value: "", placeholder: tr("방 이름", "Room name") });
    this.titleInput.on("submit", (_e, cx) => cx.spawn(async (cx) => { await this.saveTitle(cx); }));
    this.configs = {};             // { model, effort } per bot (database)
    this.pendingRestart = new Set(); // bots to restart after their turn to apply a model change
    this.restarting = new Set();
    this.scroll = ScrollHandle.new();
    this.scrollTo = null;
    this.paneScrolls = {};
    this.timeline = localStorage.getItem("view") === "timeline";   // by bot or one timeline; the choice is kept
    this.input = TextareaState.new({ placeholder: tr("메시지 · @이름은 그 봇에게, @전체·다들·모두는 모든 봇에게 (없으면 방장에게)", "Message · @name for one bot, @all for every bot (otherwise the room host)") });
    this.input.set_auto_grow(2, 8);
    this.input.on("submit", (e, cx) => { if (!e.shift) this.send(cx); });
    if (checking()) return;
    cx.spawn(async (cx) => { await this.load(); this.scrollTo = "end"; cx.notify(); });
    // Room history is in ~/.herdr-bots/bots.db; read new events as soon as that folder changes.
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(`${home()}/.herdr-bots`).catch(() => null);
        if (changed === null) return;
        // Reads touch bots.db-shm (ours and the sidebar's); only writes (bots.db-wal) mean new events.
        if (changed.length && changed.every((path) => path.endsWith("-shm"))) continue;
        if (!this.loadingNow) { this.loadingNow = true; try { if (await this.load()) cx.notify(); } finally { this.loadingNow = false; } }
      }
    });
    cx.spawn(async (cx) => { await this.loadConfigs(); cx.notify(); });
    // Fallback check, and status refresh while members work. A bot waiting for a model change is restarted once it is idle.
    cx.timer.every(2000, (cx) => cx.spawn(async (cx) => {
      for (const bot of [...this.pendingRestart]) if (botStatus(bot, this.room) !== "working") await this.applyModel(bot, cx);
      const working = this.meta.members.some((b) => botStatus(b, this.room) === "working");
      // Folder changes already reload; read here only while a member works or every 30 s. Out of sight (another tab, a window
      // put away) every 10 s while one works, with no redraw for the elapsed time.
      const age = Date.now() - (this.loadedAt ?? 0), away = this.away();
      const due = away ? age > (working ? 10_000 : 30_000) : working || age > 30_000;
      const changed = this.loadingNow || !due ? false : await this.load();
      if (changed || (working && !away)) cx.notify();
    }));
  }

  // Timers keep running while the room is out of sight. A room tab holds only this pane, so a room pane in the shown tab of
  // the shown space counts for every room; a room window, or no pane found, counts as in sight.
  away() {
    if (window()?.visible === false) return true;
    if (props()?.overlay) return false;
    const rooms = panes().filter((p) => p.mod === "bot-room");
    const shown = new Set(spaces().filter((s) => s.active).flatMap((s) => s.tabs.filter((t) => t.active).map((t) => t.id)));
    return rooms.length > 0 && !rooms.some((p) => shown.has(p.tab));
  }

  async load() {
    this.loadedAt = Date.now();
    const read = await botsdb("room-read", this.room, String(this.seq));
    const meta = read.meta;
    // The read right after sending and the read on a folder change can overlap and return the same event; drop numbers already seen.
    const events = read.events.filter((e) => e.seq > this.seq);
    const metaChanged = JSON.stringify(meta) !== JSON.stringify(this.meta);
    if (!events.length && !metaChanged) return false;
    this.meta = meta;
    for (const bot of meta.members) this.paneScrolls[bot] ??= ScrollHandle.new();   // a pane's scroll position; render cannot make one
    // Close this window too when the room was left from the sidebar.
    if (meta.archived && props()?.overlay) { closeOverlay(props().overlay); return false; }
    if (events.length) {
      this.seq = events.at(-1).seq;
      this.written = [...this.written, ...events];
      this.scrollTo = "end";
    }
    const ids = new Set(this.written.map((e) => e.id));
    this.optimistic = this.optimistic.filter((e) => !ids.has(e.id));
    this.events = [...this.written, ...this.optimistic];
    // An expanded window means everything so far has been read.
    if (this.seq && !props()?.minimized) botsdb("room-mark-read", this.room, String(this.seq)).catch(() => {});
    return true;
  }

  roomTitle() {
    return this.meta.title || tr("이름 없는 방", "Untitled room");
  }

  startRename(cx) {
    this.editingTitle = true;
    this.titleInput.set_value(this.meta.title ?? "");
    this.titleInput.focus();
    cx.notify();
  }

  async saveTitle(cx) {
    await botsdb("room-rename", this.room, this.titleInput.value().trim());
    this.editingTitle = false;
    run("bots.reload");
    await this.load();
    cx.notify();
  }

  // Remove a member: stop its session for this room and drop it from the members (history stays). Added again, it starts a new room session.
  async removeMember(bot, cx) {
    await runBot(`${home()}/.herdr-bots/bin/herdr-bot`, ["stop-room", bot, this.room]).catch(() => {});
    await botsdb("room-remove-member", this.room, bot);
    run("bots.reload");
    await this.load();
    cx.notify();
  }

  async setHost(bot, cx) {
    await botsdb("room-set-host", this.room, bot);
    run("bots.reload");
    await this.load();
    cx.notify();
  }

  title(bot) {
    return shared("bots.titles")?.[bot] || bot;
  }

  color(bot, t) {
    return shared("bots.colors")?.[bot] ?? t.accent;
  }

  // Input as text: token spans become the token's text (@name).
  plainText() {
    const content = this.input.content();
    const spans = [...content.tokens].sort((a, b) => a.range.start - b.range.start);
    let out = "";
    let at = 0;
    for (const span of spans) {
      out += content.text.slice(at, span.range.start) + span.token.text;
      at = span.range.end;
    }
    return out + content.text.slice(at);
  }

  // Draw a sent message at once (without waiting for the write), and wake the relay as soon as the write ends.
  send(cx) {
    const text = this.plainText().trim();
    if (!text) return;
    if (this.meta.members.length === 0) { this.error = tr("먼저 「+ 봇 추가」로 봇을 넣어 주세요.", "Add a bot first with “+ Add bot”."); cx.notify(); return; }
    this.input.set_value("");
    this.error = "";
    const event = { t: "msg", id: newId(), from: "owner", text, hop: 0, at: new Date().toISOString() };
    this.optimistic.push(event);
    this.events = [...this.events, event];
    this.scrollTo = "end";
    cx.notify();
    cx.spawn(async (cx) => {
      await botsdb("room-append", this.room, JSON.stringify(event));
      run("bots.relay");
      await this.load();
      cx.notify();
    });
  }

  async loadConfigs() {
    const bots = await botsdb("bots");
    this.configs = Object.fromEntries(bots.map((b) => [b.id, { provider: b.provider, model: b.model, effort: b.effort }]));
    if (!this.providers?.length) this.providers = await providers();
  }

  // Changing a member's model or effort saves it and restarts that bot (the conversation continues); while working, after the turn.
  async chooseModel(bot, model, effort, cx) {
    await botsdb("set-model", bot, model, effort);
    this.configs[bot] = { ...this.configs[bot], model, effort };
    this.pendingRestart.add(bot);
    cx.notify();
    if (botStatus(bot, this.room) !== "working") await this.applyModel(bot, cx);
  }

  // Switching the agent takes its default model and effort.
  async chooseProvider(bot, provider, cx) {
    const r = await runBot(`${home()}/.herdr-bots/bin/botsagent`, ["use", bot, provider]);
    if (r.code !== 0) return;
    this.configs[bot] = JSON.parse(r.stdout);
    this.pendingRestart.add(bot);
    cx.notify();
    if (botStatus(bot, this.room) !== "working") await this.applyModel(bot, cx);
  }

  async applyModel(bot, cx) {
    this.pendingRestart.delete(bot);
    this.restarting.add(bot);
    cx.notify();
    await runBot(`${home()}/.herdr-bots/bin/herdr-bot`, ["restart", bot], { timeout: 120_000 }).catch(() => {});
    // Stop this room's session; the next relay starts it again with the new model (the conversation continues).
    await runBot(`${home()}/.herdr-bots/bin/herdr-bot`, ["stop-room", bot, this.room]).catch(() => {});
    this.restarting.delete(bot);
    cx.notify();
  }

  membersPanel(t, keep) {
    const installed = (this.providers ?? []).filter((p) => p.installed);
    const option = (id, text, on, onClick) => div().id(id).px(8).py(2).rounded(999).text_size(11.5).cursor_pointer()
      .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click(onClick).child(text);
    const row = (bot) => {
      const config = this.configs[bot] ?? {};
      const provider = installed.find((p) => p.id === config.provider) ?? (this.providers ?? []).find((p) => p.id === config.provider);
      const label = Object.fromEntries(provider?.models ?? []);
      const state = this.restarting.has(bot) ? tr("다시 띄우는 중…", "Restarting…") : this.pendingRestart.has(bot) ? tr("작업 끝나면 적용", "Applies after this turn") : "";
      const isHost = this.meta.members[0] === bot;
      const small = (id, text, onClick, danger) => div().id(id).px(8).py(1).rounded(6).text_size(11.5).cursor_pointer()
        .text_color(danger ? t.blocked : t.muted).hover((x) => x.bg(t.hover)).on_click(onClick).child(text);
      return v_flex().gap(4).py(4)
        .child(h_flex().gap(8).items_center()
          .child(div().size(8).rounded(4).flex_none().bg(this.color(bot, t)))
          .child(div().text_size(12.5).font_semibold().text_color(this.color(bot, t)).child(this.title(bot)))
          .when(isHost, (el) => el.child(div().px(6).rounded(4).bg(t.selected).text_size(11).text_color(t.muted).child(tr("방장", "host"))))
          .child(div().text_size(11.5).text_color(t.dim).child(`${provider?.label ?? config.provider ?? ""} · ${label[config.model] ?? config.model ?? ""} · ${config.effort ?? ""}`))
          .when(Boolean(state), (el) => el.child(div().text_size(11.5).text_color(t.working).child(state)))
          .child(div().flex_1())
          .when(!isHost, (el) => el.child(small(`host-${bot}`, tr("방장으로", "Make host"), (_e, cx) => cx.spawn(async (cx) => { await this.setHost(bot, cx); }))))
          .child(small(`remove-${bot}`, tr("빼기", "Remove"), (_e, cx) => cx.spawn(async (cx) => { await this.removeMember(bot, cx); }), true)))
        .when(installed.length > 1, (el) => el.child(h_flex().gap(4).flex_wrap().pl(16)
          .children(installed.map((p) => option(`p-${bot}-${p.id}`, p.label, config.provider === p.id, (_e, cx) => cx.spawn(async (cx) => { await this.chooseProvider(bot, p.id, cx); }))))))
        .child(h_flex().gap(4).flex_wrap().pl(16)
          .children((provider?.models ?? []).map(([id, text]) => option(`m-${bot}-${id}`, text, config.model === id, (_e, cx) => cx.spawn(async (cx) => { await this.chooseModel(bot, id, config.effort ?? provider.default_effort, cx); }))))
          .child(div().w(8))
          .children((provider?.efforts ?? []).map((e) => option(`e-${bot}-${e}`, e, config.effort === e, (_e, cx) => cx.spawn(async (cx) => { await this.chooseModel(bot, config.model ?? provider.default_model, e, cx); })))));
    };
    return v_flex().flex_none().px(18).py(8).gap(2).border_b_1().border_color(t.border).on_mouse_down("left", keep)
      .when(this.meta.members.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child(tr("아직 멤버가 없습니다", "No members yet"))))
      .children(this.meta.members.map(row))
      .child(div().pt(2).text_size(11).text_color(t.dim).child(tr("에이전트나 모델을 고르면 그 봇을 다시 띄워 적용합니다(모델만 바꾸면 대화는 이어집니다). 첫 멤버가 방장으로, 멘션 없는 말을 받습니다. @전체나 '다들'·'각자'·'모두'·'전원'이 들어간 말은 모든 봇이 받습니다.",
        "Picking an agent or model restarts that bot (a model change continues the conversation). The first member is the host and gets messages without a mention. @all reaches every bot.")));
  }

  async addMember(bot, cx) {
    await botsdb("room-add", this.room, bot);
    run("bots.reload");
    await this.load();
    cx.notify();
  }

  // Mention button: move the cursor to the end, insert a chip (token) in the bot's color, add a space. On send the token's text (@name) goes into the message.
  insertMention(bot) {
    const end = this.input.content().text.length;
    this.input.set_selected_range({ start: end, end });
    if (end > 0 && !/\s$/.test(this.input.content().text)) this.input.replace(" ");
    const name = bot === "all" ? tr("@전체", "@all") : `@${this.title(bot)}`;   // the relay sends @all to every member
    this.input.replace_with_token({ id: `mention:${bot}:${Date.now()}`, text: name, label: name });
    this.input.replace(" ");
    this.input.focus();
  }

  mentionToken(context, t) {
    const bot = context.token.id.split(":")[1];
    const color = this.color(bot, t);
    return div().px(5).rounded(5).bg(color + "1f").text_color(color).font_medium().child(context.token.label ?? context.token.text);
  }

  resize(minimized) {
    openOverlay({ kind: "window", mod: "bot-room", key: `room-${this.room}`, keep: true, width: minimized ? 320 : 620, height: minimized ? 52 : 720, props: { room: this.room, minimized } });
  }

  // Turn @mentions of room members into links (bot:<id>), like ticket links; a click opens that bot's chat window.
  // TextView takes no CSS, so links use the theme's link color, not the bot's color.
  markdown(text) {
    const titles = shared("bots.titles") ?? {};
    return hardBreaks(text).replace(/@([^\s@,.!?:;()[\]「」]+)/g, (whole, word) => {
      const bot = this.meta.members.find((b) => b === word || titles[b] === word);
      return bot ? `[@${word}](bot:${bot})` : whole;
    });
  }

  messageText(id, text) {
    return TextView.markdown(id, this.markdown(text)).on_link_click((url) => {
      if (/^https?:\/\//i.test(url)) { (WIN() ? exec("explorer.exe", [url]) : exec("/usr/bin/open", [url])).catch(() => {}); return; }
      // Links can come from text a bot wrote: open only bots that are members.
      const bot = url.startsWith("bot:") ? url.slice(4) : "";
      if (!this.meta.members.includes(bot)) return;
      run(`bots.chat-${bot}`);   // the Bots mod lines chat windows up
    });
  }

  // scope: the pane's prefix for element ids, as one message can show in several panes.
  ownerRow(m, t, scope = "") {
    return v_flex().w_full().items_end().gap(4)
      .child(div().max_w("80%").px(14).py(10).rounded(18).bg(t.selected).text_color(t.foreground).child(this.messageText(`r-${scope}${m.id}`, m.text)))
      .child(div().text_size(11).text_color(t.dim).child(m.at ? clock(new Date(m.at)) : ""));
  }

  // bare: in the bot's own pane, which already shows its picture and name.
  botRow(m, t, bare = false, scope = "") {
    const color = this.color(m.from, t);
    return h_flex().w_full().items_start().gap(12)
      .when(!bare, (el) => el.child(div().flex_none().p(1).rounded(8).border_2().border_color(color).child(image(shared("bots.icons")?.[m.from] || LAMB).size(26).rounded(6))))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().gap(6).items_center()
          .when(!bare, (el) => el.child(div().text_size(12.5).font_semibold().text_color(color).child(this.title(m.from))))
          .child(div().text_size(11.5).text_color(t.dim).child(m.at ? clock(new Date(m.at)) : "")))
        .child(div().px(12).py(8).bg(color + "0f").rounded(10).when(Boolean(m.needs), (el) => el.border_1().border_color(t.blocked))
          .text_color(t.foreground).child(this.messageText(`r-${scope}${m.id}`, m.text)))
        .when(Boolean(m.needs), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(tr("확인이 필요해요 — 이 방에 답해 주세요", "Needs you — reply in this room")))));
  }

  // One line for a bot calling another bot: "Reviewer -> Deployer · 2/3" (rounds)
  handoffRow(send, from, t) {
    return h_flex().w_full().justify_center().child(div().px(12).py(2).rounded(999).border_1().border_color(t.border)
      .text_size(11.5).text_color(t.muted).child(tr(`${this.title(from)} → ${this.title(send.bot)} 전달 · ${send.hop}/${ROUNDS}`, `${this.title(from)} → ${this.title(send.bot)} · round ${send.hop}/${ROUNDS}`)));
  }

  // Stop: record it so the relay does not continue earlier requests, and stop working members' sessions for this room.
  async stopRoom(cx) {
    await botsdb("room-append", this.room, JSON.stringify({ t: "stop", id: newId(), at: new Date().toISOString() }));
    for (const bot of this.meta.members) {
      const terminal = botTerminal(bot, this.room);
      if (terminal && botStatus(bot, this.room) === "working") await exec("hc", ["interrupt", terminal.address]).catch(() => {});
    }
    await this.load();
    cx.notify();
  }

  async continueRoot(root, cx) {
    await botsdb("room-append", this.room, JSON.stringify({ t: "continue", id: root, at: new Date().toISOString() }));
    run("bots.relay");
    await this.load();
    cx.notify();
  }

  // Requests paused at the bot reply limit that have not been continued.
  pausedRoots() {
    const continues = (root) => this.events.filter((e) => e.t === "continue" && e.id === root).length;
    const stopSeq = Math.max(0, ...this.events.filter((e) => e.t === "stop").map((e) => e.seq ?? 0));
    return this.events.filter((e) => e.t === "pause" && (e.seq ?? 0) > stopSeq && Number(e.bot) > continues(e.id))
      .filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i);
  }

  // One bot's pane: its picture, name and status on top, then what it was sent and said in this room.
  pane(bot, t, toEnd) {
    const color = this.color(bot, t);
    const STATUS = { working: [tr("작업 중", "working"), t.working], blocked: [tr("확인 필요", "needs you"), t.blocked],
      done: [tr("완료", "done"), t.done], idle: [tr("대기", "idle"), t.idle] };
    const [label, dot] = this.restarting.has(bot) ? [tr("다시 띄우는 중…", "Restarting…"), t.working]
      : STATUS[botStatus(bot, this.room)] ?? [tr("꺼짐", "off"), null];
    const said = paneEvents(bot, this.events);
    const scroll = this.paneScrolls[bot];
    if (toEnd) scroll?.scroll_to_item(Math.max(said.length, 1));   // the spacer after the last message
    return v_flex().flex_1().min_w(0).min_h(0).rounded(12).border_1().border_color(t.border)
      .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b_1().border_color(t.border)
        .child(div().flex_none().p(1).rounded(6).border_1().border_color(color).child(image(shared("bots.icons")?.[bot] || LAMB).size(18).rounded(4)))
        .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(color).child(this.title(bot)))
        .when(this.meta.members[0] === bot, (el) => el.child(div().flex_none().px(6).rounded(4).bg(t.selected).text_size(11).text_color(t.muted).child(tr("방장", "host"))))
        .child(div().flex_1())
        .child(h_flex().flex_none().gap(6).items_center().text_size(11.5).text_color(t.dim)
          .child(dot ? div().size(6).rounded(3).bg(dot) : div().size(6).rounded(3).border_1().border_color(t.dim))
          .child(label)))
      .child(v_flex().id(`pane-${bot}`).flex_1().min_h(0).overflow_y_scrollbar().when(Boolean(scroll), (el) => el.track_scroll(scroll)).px(12).pt(12).gap(14)
        .when(said.length === 0, (el) => el.child(div().text_size(12.5).text_color(t.dim).child(tr("이 방에서 아직 받은 말이 없습니다", "Nothing for this bot here yet"))))
        .children(said.map((m) => (m.from === "owner" ? this.ownerRow(m, t, `${bot}-`) : this.botRow(m, t, m.from === bot, `${bot}-`))))
        .child(div().flex_none().h(0)));
  }

  // By bot: the host's pane on the left at full height, the others two to a row on the right.
  panesView(t, keep, hint, toEnd) {
    const host = this.meta.members[0];
    if (!host) return v_flex().flex_1().min_h(0).px(20).pt(12).text_color(t.dim).child(hint);
    const rows = paneRows(this.meta.members);
    return h_flex().flex_1().min_h(0).items_stretch().gap(10).px(14).pt(12).pb(4).on_mouse_down("left", keep)
      .child(this.pane(host, t, toEnd))
      .when(rows.length > 0, (el) => el.child(v_flex().flex_1().min_w(0).min_h(0).gap(10)
        .children(rows.map((row) => h_flex().flex_1().min_h(0).items_stretch().gap(10).children(row.map((bot) => this.pane(bot, t, toEnd)))))));
  }

  // byBot: the panes show who works, so only what needs you is listed.
  statusRows(t, byBot = false) {
    const rows = [];
    const open = new Set(this.events.filter((e) => e.t === "send").map((e) => e.bot));
    for (const e of this.events.filter((x) => x.t === "done")) open.delete(e.bot);
    for (const bot of this.meta.members) {
      const status = botStatus(bot, this.room);
      const color = this.color(bot, t);
      if (status === "blocked") {
        const terminal = botTerminal(bot, this.room);
        rows.push(h_flex().w_full().px(14).py(10).gap(10).items_center().rounded(12).bg(t.blocked + "10").border_1().border_color(t.blocked + "40")
          .child(div().size(8).rounded(4).flex_none().bg(color))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(tr(`${this.title(bot)} 이(가) 확인을 기다립니다`, `${this.title(bot)} is waiting for you`)))
          .child(div().id(`peek-${bot}`).flex_none().px(10).py(4).rounded(8).bg(t.solid).text_color(t.solid_foreground).text_size(12).cursor_pointer()
            .on_click(() => terminal && run("terminal.peek", { terminal: terminal.address })).child(tr("터미널에서 답하기", "Answer in terminal"))));
      } else if (status === "working" && open.has(bot) && !byBot) {
        rows.push(h_flex().gap(8).items_center().text_size(12.5).text_color(t.muted)
          .child(div().size(7).rounded(4).flex_none().bg(color))
          .child(tr(`${this.title(bot)} 작업 중`, `${this.title(bot)} is working`)));
      }
    }
    for (const pause of this.pausedRoots()) {
      rows.push(h_flex().w_full().px(14).py(10).gap(10).items_center().rounded(12).border_1().border_color(t.border).bg(t.surface)
        .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.foreground).child(tr("봇끼리 주고받은 답이 많아 멈췄습니다.", "Paused: the bots exchanged many replies.")))
        .child(div().id(`continue-${pause.id}`).flex_none().px(10).py(4).rounded(8).bg(t.solid).text_color(t.solid_foreground).text_size(12)
          .cursor_pointer().on_click((_e, cx) => cx.spawn(async (cx) => { await this.continueRoot(pause.id, cx); })).child(tr("계속", "Continue"))));
    }
    return rows;
  }

  render(cx) {
    const t = theme();
    const minimized = Boolean(props()?.minimized);
    const keep = (_e, cx) => cx.stop_propagation();
    const chip = (text) => div().px(10).py(2).rounded(999).border_1().border_color(t.border).text_size(12).text_color(t.muted).child(text);
    const windowButton = (id, label, onClick) => div().id(id).size(26).flex_none().rounded(6).flex().items_center().justify_center()
      .cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", keep).on_click(onClick).child(label);
    const line = (child, top = 9, bottom = 9) => h_flex().w_full().flex_none().justify_center().pt(top).pb(bottom)
      .child(v_flex().w_full().max_w(COLUMN).px(20).child(child));

    const msgs = new Map(this.events.filter((e) => e.t === "msg").map((e) => [e.id, e]));
    const items = [];
    for (const e of this.events) {
      if (e.t === "msg") items.push(line(e.from === "owner" ? this.ownerRow(e, t) : this.botRow(e, t)));
      // Relaying a human message needs no line; only a bot calling a bot is shown.
      if (e.t === "send" && msgs.get(e.id)?.from && msgs.get(e.id).from !== "owner") items.push(line(this.handoffRow(e, msgs.get(e.id).from, t), 2, 2));
    }
    const hint = this.meta.members.length ? tr("첫 메시지를 보내 보세요. @이름으로 봇을 고르고, @전체로 모든 봇을 부를 수 있습니다.", "Send the first message. @name picks a bot; @all calls every bot.") : tr("「+ 봇 추가」로 이 방에 봇을 넣으세요. 처음 넣은 봇이 방장입니다.", "Add bots with “+ Add bot”. The first one becomes the host.");
    if (items.length === 0) items.push(line(div().text_color(t.dim).child(hint)));
    const children = [line(div(), 12, 0), ...items, ...this.statusRows(t).map((row) => line(row, 4, 4)), line(div(), 0, 12)];
    const toEnd = Boolean(this.scrollTo);
    this.scrollTo = null;
    if (toEnd) this.scroll.scroll_to_item(children.length - 1);
    // Switch between panes by bot and the one timeline (kept for the next window).
    const seg = (id, label, timeline) => div().id(id).px(8).rounded(999).text_size(12).cursor_pointer()
      .when(this.timeline === timeline, (x) => x.bg(t.selected).text_color(t.foreground))
      .when(this.timeline !== timeline, (x) => x.text_color(t.muted).hover((y) => y.text_color(t.foreground)))
      .on_click((_e, cx) => { this.timeline = timeline; localStorage.setItem("view", timeline ? "timeline" : "bots"); this.scrollTo = "end"; cx.notify(); })
      .child(label);

    const colors = shared("bots.colors") ?? {};
    const allBots = Object.keys(colors);
    const addable = allBots.filter((b) => !this.meta.members.includes(b));

    return v_flex().size_full().min_h(0).bg(t.background).text_size(14)
      .child(h_flex().h(52).cursor_grab().flex_none().px(minimized ? 14 : 18).gap(10).items_center().border_b_1().border_color(t.border)
        .when(!this.editingTitle, (el) => el.child(div().id("room-title").min_w(0).truncate().font_semibold().cursor_pointer()
          .text_color(this.meta.title ? t.foreground : t.muted).tooltip(tr("눌러서 이름 바꾸기", "Click to rename"))
          .on_mouse_down("left", keep).on_click((_e, cx) => this.startRename(cx)).child(this.roomTitle())))
        .when(this.editingTitle, (el) => el.child(div().w(200).on_mouse_down("left", keep)
          .on_key_down((e, cx) => { if (e.key === "escape") { this.editingTitle = false; cx.stop_propagation(); cx.notify(); } })
          .child(Input.new(this.titleInput).h(28).px(8).items_center().rounded(6).border(1).border_color(t.accent).bg(t.background).text_color(t.foreground))))
        .child(h_flex().flex_none().children(this.meta.members.slice(0, 5).map((bot, i) =>
          div().size(16).rounded(8).border_2().border_color(t.background).bg(colors[bot] ?? t.dim).when(i > 0, (el) => el.ml(-6)))))
        .when(!minimized, (el) => el.child(div().id("members").cursor_pointer().on_mouse_down("left", keep)
            .on_click((_e, cx) => { this.showMembers = !this.showMembers; if (this.showMembers) cx.spawn(async (cx) => { await this.loadConfigs(); cx.notify(); }); cx.notify(); })
            .child(chip(tr(`봇 ${this.meta.members.length} ▾`, `${this.meta.members.length} bots ▾`))))
          .child(div().id("add-bot").cursor_pointer().on_mouse_down("left", keep)
            .on_click((_e, cx) => { this.adding = !this.adding; cx.notify(); }).child(chip(this.adding ? tr("닫기", "Close") : tr("+ 봇 추가", "+ Add bot"))))
          .child(h_flex().flex_none().p(2).gap(2).rounded(999).border_1().border_color(t.border).on_mouse_down("left", keep)
            .child(seg("view-bots", tr("봇별", "By bot"), false))
            .child(seg("view-timeline", tr("타임라인", "Timeline"), true))))
        .child(div().flex_1())
        .when(!minimized && this.meta.members.some((b) => botStatus(b, this.room) === "working"), (el) => el.child(div().id("stop-room").cursor_pointer()
          .on_mouse_down("left", keep).on_click((_e, cx) => cx.spawn(async (cx) => { await this.stopRoom(cx); }))
          .child(div().px(10).py(2).rounded(999).border_1().border_color(t.blocked).text_size(12).text_color(t.blocked).child(tr("■ 정지", "■ Stop")))))
        .when(Boolean(props()?.overlay), (el) => el
          .child(windowButton("minimize", minimized ? "□" : "–", () => this.resize(!minimized)))
          .child(windowButton("close", "✕", () => closeOverlay(props().overlay)))))
      .when(!minimized && this.showMembers, (el) => el.child(this.membersPanel(t, keep)))
      .when(!minimized && this.adding, (el) => el.child(h_flex().flex_none().px(18).py(8).gap(6).flex_wrap().border_b_1().border_color(t.border).on_mouse_down("left", keep)
        .when(addable.length === 0, (e) => e.child(div().text_size(12).text_color(t.dim).child(tr("더 넣을 봇이 없습니다", "No more bots to add"))))
        .children(addable.map((bot) => h_flex().id(`add-${bot}`).gap(6).px(10).py(4).rounded(999).border_1().border_color(colors[bot]).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => cx.spawn(async (cx) => { await this.addMember(bot, cx); }))
          .child(div().size(8).rounded(4).bg(colors[bot])).child(div().text_size(12.5).text_color(t.foreground).child(this.title(bot)))))))
      .when(!minimized && !this.timeline, (el) => el.child(this.panesView(t, keep, hint, toEnd)))
      .when(!minimized && this.timeline, (el) => el.child(v_flex().id("room-chat").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).on_mouse_down("left", keep)
        .children(children)))
      .when(!minimized, (el) => el.child(h_flex().flex_none().w_full().justify_center().px(20).pb(16).pt(6).on_mouse_down("left", keep)
        .child(v_flex().w_full().max_w(COLUMN).gap(6)
          .when(!this.timeline, (e) => e.children(this.statusRows(t, true)))
          .when(Boolean(this.error), (e) => e.child(div().text_size(11.5).text_color(t.blocked).child(this.error)))
          .child(v_flex().w_full().px(14).pt(10).pb(10).gap(8).rounded(16).border_1().border_color(t.border).bg(t.surface)
            .child(Textarea.new(this.input).token((context) => this.mentionToken(context, t)))
            .child(h_flex().items_center().gap(6)
              .when(this.meta.members.length > 1, (e) => e.child(div().id("mention-all").px(8).py(1).rounded(999).border_1().border_color(t.accent)
                .text_size(12).text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.insertMention("all")).child(tr("@전체", "@all"))))
              .children(this.meta.members.map((bot) => div().id(`mention-${bot}`).px(8).py(1).rounded(999).border_1().border_color(colors[bot] ?? t.accent)
                .text_size(12).text_color(colors[bot] ?? t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.insertMention(bot)).child(`@${this.title(bot)}`)))
              .child(div().flex_1())
              .child(div().id("send").size(32).rounded(16).flex_none().flex().items_center().justify_center().cursor_pointer()
                .bg(t.solid).text_color(t.solid_foreground).on_click((_e, cx) => this.send(cx)).child("↑")))))));
  }
}
