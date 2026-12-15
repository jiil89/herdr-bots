// herdr-bots: a copy of the shipped pane header (pane 0.1.21). A bot's chat pane (bot-chat) gets the chat's own header in
// this line: the bot's icon and name, the model chip, the conversation's name, and Chats / Memory / Terminal, so the chat
// keeps one header line instead of two. bot-chat publishes what only it knows (model, conversation name, open panels) in
// shared("bots.chathead.<key>") and takes the chips' clicks from shared("bots.chatcmd.<key>"); the key is <bot>.home in the
// bot's own tab (tb-bot-<bot>) and <bot>.all in the bots together tab, so the same bot's two chats stay apart.
// Other panes get the shipped header.
//
// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, layout, shared, setShared, terminals, agents } from "herdr";

const LAMB = "mods/bots/lamb.png";
const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

// The bot of a chat pane: in its own tab from the tab id, in the bots together tab from the pane's name (its display name).
function chatOf(p) {
  if (p?.mod !== "bot-chat") return null;
  const own = p.tab?.startsWith("tb-bot-");
  const titles = shared("bots.titles") ?? {};
  const bot = own ? p.tab.slice(7) : Object.keys(titles).find((id) => titles[id] === p.name) ?? p.name;
  return bot ? { bot, key: `${bot}.${own ? "home" : "all"}` } : null;
}

// The bot's live terminal and its status, as bot-chat reads them.
function botTerminal(bot) {
  return terminals().find((x) => x.labels?.["herdr.bot"] === bot && !x.labels?.["herdr.room"] && x.state === "live"
    && (!x.program?.shell || x.status === "working")) ?? null;
}

export default class Pane extends View {
  init() { this.hovered = false; }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .flex_none()
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane-bots/${icon}.svg`).size(14));
  }

  // The chat header's chips. They stop the click: the header's own click focuses the chat, which after Terminal would
  // take the bot's tab back from its terminal.
  chip(t, id, text, onClick) {
    return div().id(id).flex_none().px(8).py(1).rounded(999).border_1().border_color(t.border).text_size(11.5).text_color(t.muted)
      .truncate().cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(); })
      .child(text);
  }

  chatHead(t, p, chat, el) {
    const { bot, key } = chat;
    const head = shared(`bots.chathead.${key}`) ?? {};
    const send = (cmd) => setShared(`bots.chatcmd.${key}`, { cmd, at: Date.now() });
    const terminal = botTerminal(bot);
    const status = terminal ? agents().find((a) => a.address === terminal.address)?.status ?? "idle" : null;
    const termPane = panes().find((x) => x.tab === `tb-bot-${bot}` && x.terminal);
    return el
      .child(div().relative().size(18).flex_none()
        .child(image(shared("bots.icons")?.[bot] || LAMB).size(18).rounded(5))
        .child(div().absolute().right(-2).bottom(-2).size(8).rounded(4).border_1().border_color(t.background).bg(status ? t[status] : t.dim)))
      .child(div().flex_shrink_0().max_w(140).truncate().font_semibold().text_color(t.foreground).child(shared("bots.titles")?.[bot] || bot))
      // The model chip gives way after the conversation's name, which gives way first.
      .child(this.chip(t, `ph-model-${p.pane}`, `${head.model || tr("모델", "Model")} ▾`, () => send("model")).flex_shrink_1().min_w(0))
      .child(div().id(`ph-title-${p.pane}`).flex_1().min_w(0).truncate().text_color(t.dim)
        .when(Boolean(head.title), (x) => x.tooltip(head.title)).child(head.title ?? ""))
      .child(this.chip(t, `ph-chats-${p.pane}`, head.sessions ? tr("대화 닫기", "Close chats") : tr("대화", "Chats"), () => send("sessions")))
      .child(this.chip(t, `ph-memory-${p.pane}`, tr("기억", "Memory"), () => run(`bots.memory-${bot}`)))
      .when(Boolean(terminal && termPane), (x) => x.child(this.chip(t, `ph-term-${p.pane}`, tr("터미널", "Terminal"), () => run("pane.focus", { pane: termPane.pane }))));
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const chat = chatOf(p);
    const pane = p.pane;
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    const root = h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .min_w(0)
      .overflow_hidden()
      .px(10)
      .gap(chat ? 6 : 8)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }));
    const head = chat ? this.chatHead(t, p, chat, root) : this.terminalHead(t, p, root);
    // The split, zoom and close buttons show while the pointer is on the header. A chat's header keeps their room while they
    // are hidden (invisible), so Chats / Memory / Terminal stay where they are.
    return head
      .when(this.hovered || Boolean(chat), el => el.child(h_flex().flex_none().gap(chat ? 6 : 8).when(!this.hovered, (x) => x.invisible())
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane }))));
  }

  terminalHead(t, p, el) {
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    return el
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(p.cwd)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)));
  }
}
