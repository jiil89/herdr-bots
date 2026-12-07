// Bot memory window: what the bot remembers (MEMORY.md) grouped by kind, the change history with undo, an editor, and a reflection on demand.
// Every change goes through botsmem, so edits made here are in the same history as the automatic ones.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { props, theme, exec, home, checking, shared, closeOverlay, readTextFile, watchFolder } from "herdr";

const WIN = () => /^[A-Za-z]:/.test(home());
const BIN = (name) => `${home()}/.herdr-bots/bin/${name}`;
const runBot = (script, args, opts) => (WIN() ? exec("python", ["-I", "-X", "utf8", script, ...args], opts) : exec(script, args, opts));
const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);
const LAMB = "mods/bots/lamb.png";
// The kinds botsmem writes (`- YYYY-MM-DD Kind: text`); owner kinds are only added from the owner's own words and never removed automatically.
const KINDS = [
  ["Rule", "규칙", "Rules", true], ["Prefers", "선호", "Preferences", true], ["Decided", "결정", "Decisions", true],
  ["Fact", "사실", "Facts", false], ["Lesson", "교훈", "Lessons", false],
];
const LINE = /^- (\d{4}-\d{2}-\d{2}) (Rule|Prefers|Decided|Fact|Lesson): (.+)$/;
const SOURCE = { reflect: ["자동 정리", "Reflection"], owner: ["직접 편집", "Your edit"], undo: ["되돌림", "Undo"] };
const pad = (n) => String(n).padStart(2, "0");
const when = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export default class BotMemory extends View {
  init(_props, cx) {
    this.bot = props()?.bot;
    this.tab = "memory";
    this.text = "";
    this.history = [];
    this.status = null;
    this.editing = false;
    this.busy = "";
    this.notice = "";
    this.editor = TextareaState.new({ value: "", rows: 14 });
    if (checking() || !this.bot) return;
    cx.spawn(async (cx) => { await this.load(); cx.notify(); });
    // MEMORY.md changes (a reflection, an edit in another app) show here at once.
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(`${home()}/.herdr-bots/${this.bot}`).catch(() => null);
        if (changed === null) return;
        if (!this.editing) { await this.load(); cx.notify(); }
      }
    });
  }

  async load() {
    this.text = (await readTextFile(`${home()}/.herdr-bots/${this.bot}/MEMORY.md`).catch(() => null)) ?? "";
    const h = await runBot(BIN("botsmem"), ["history", this.bot, "40"]);
    this.history = h.code === 0 ? JSON.parse(h.stdout) : [];
    const s = await runBot(BIN("botsmem"), ["status", this.bot]);
    this.status = s.code === 0 ? JSON.parse(s.stdout) : null;
  }

  async reflect(cx) {
    this.busy = "reflect"; this.notice = ""; cx.notify();
    await runBot(BIN("herdr-bot"), ["reflect", this.bot], { timeout: 240_000 }).catch(() => null);
    const before = this.history[0]?.id;
    await this.load();
    this.busy = "";
    this.notice = this.history[0]?.id !== before ? tr("새로 정리한 내용을 반영했습니다.", "Memory updated.") : tr("새로 기억할 내용이 없었습니다.", "Nothing new to remember.");
    cx.notify();
  }

  async save(cx) {
    this.busy = "save"; cx.notify();
    const r = await runBot(BIN("botsmem"), ["set", this.bot, "MEMORY.md", this.editor.value()]);
    this.busy = "";
    if (r.code !== 0) { this.notice = r.stderr.trim(); cx.notify(); return; }
    this.editing = false;
    await this.load();
    cx.notify();
  }

  async undo(id, cx) {
    const r = await runBot(BIN("botsmem"), ["undo", this.bot, String(id)]);
    const out = r.code === 0 ? JSON.parse(r.stdout) : { ok: false, reason: r.stderr.trim() };
    this.notice = out.ok ? tr("되돌렸습니다.", "Undone.") : tr("되돌리지 못했습니다: 그 뒤의 변경을 먼저 되돌려야 합니다.", `Could not undo: ${out.reason}`);
    await this.load();
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const keep = (_e, cx) => cx.stop_propagation();
    const title = shared("bots.titles")?.[this.bot] || this.bot;
    const btn = (id, label, f, kind) => h_flex().id(id).h(28).px(12).items_center().rounded(7).text_size(12.5).cursor_pointer().flex_none()
      .on_mouse_down("left", keep).on_click(f)
      .when(kind === "primary", (x) => x.bg(t.solid).text_color(t.solid_foreground).font_medium())
      .when(kind !== "primary", (x) => x.border_1().border_color(t.border).text_color(t.foreground).hover((y) => y.bg(t.hover)))
      .child(label);
    const tabBtn = (id, label) => h_flex().id(`tab-${id}`).h(30).px(12).items_center().text_size(13).cursor_pointer()
      .border_b_2().border_color(this.tab === id ? t.accent : t.background)
      .text_color(this.tab === id ? t.foreground : t.muted).on_mouse_down("left", keep)
      .on_click((_e, cx) => { this.tab = id; this.notice = ""; cx.notify(); }).child(label);

    const header = h_flex().h(52).flex_none().px(20).gap(10).items_center().border_b_1().border_color(t.border).cursor_grab()
      .child(image(shared("bots.icons")?.[this.bot] || LAMB).size(24).rounded(6))
      .child(div().font_semibold().text_color(t.foreground).child(tr(`${title}의 기억`, `${title}'s memory`)))
      .child(div().flex_1())
      .when(!this.editing, (el) => el
        .child(btn("reflect", this.busy === "reflect" ? tr("정리 중…", "Reflecting…") : tr("지금 정리", "Reflect now"),
          (_e, cx) => { if (!this.busy) cx.spawn(async (cx) => this.reflect(cx)); }))
        .child(btn("edit", tr("편집", "Edit"), (_e, cx) => { this.editor.set_value(this.text); this.editing = true; this.tab = "memory"; this.editor.focus(); cx.notify(); })))
      .when(this.editing, (el) => el
        .child(btn("cancel", tr("취소", "Cancel"), (_e, cx) => { this.editing = false; cx.notify(); }))
        .child(btn("save", this.busy === "save" ? tr("저장 중…", "Saving…") : tr("저장", "Save"), (_e, cx) => cx.spawn(async (cx) => this.save(cx)), "primary")))
      .when(Boolean(props()?.overlay), (el) => el.child(div().id("close").size(28).flex().items_center().justify_center().rounded(7).cursor_pointer()
        .text_color(t.muted).hover((x) => x.bg(t.hover)).on_mouse_down("left", keep).on_click(() => closeOverlay(props().overlay)).child("✕")));

    const s = this.status;
    const next = s ? (s.reflecting ? tr("지금 정리하고 있습니다", "Reflecting now")
      : tr(`다음 자동 정리까지 ${Math.max(s.every - s.turns, 0)}턴`, `${Math.max(s.every - s.turns, 0)} turns to the next reflection`)) : "";
    const bar = h_flex().h(40).flex_none().px(20).gap(4).items_end().border_b_1().border_color(t.border)
      .child(tabBtn("memory", tr("기억", "Memory")))
      .child(tabBtn("history", tr(`변경 기록 ${this.history.length || ""}`.trim(), `History ${this.history.length || ""}`.trim())))
      .child(div().flex_1())
      .child(div().pb(9).text_size(11.5).text_color(t.dim).child(next));

    let body;
    if (this.editing) {
      body = v_flex().flex_1().min_h(0).p(20).gap(8)
        .child(div().text_size(12).text_color(t.dim).child(tr("한 줄에 하나씩 `- 날짜 종류: 내용` 형식으로 적습니다. 종류: Rule, Prefers, Decided, Fact, Lesson",
          "One per line as `- date Kind: text`. Kinds: Rule, Prefers, Decided, Fact, Lesson")))
        .child(div().flex_1().min_h(0).p(10).rounded(10).border_1().border_color(t.input).bg(t.surface).text_size(13)
          .on_mouse_down("left", keep).child(Textarea.new(this.editor)));
    } else if (this.tab === "memory") {
      const lines = this.text.split(/\r?\n/);
      const parsed = lines.map((l) => l.match(LINE)).filter(Boolean);
      const other = lines.filter((l) => l.trim() && !LINE.test(l) && !/^#/.test(l)).map((l) => l.replace(/^[-*]\s*/, ""));
      const section = (label, items, owner) => v_flex().gap(6)
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
          .child(div().text_size(11.5).text_color(t.dim).child(String(items.length)))
          .when(owner, (x) => x.child(div().text_size(11).text_color(t.dim).child(tr("· 주인이 정한 내용", "· set by you")))))
        .children(items.map(([date, text], i) => h_flex().id(`m-${label}-${i}`).w_full().items_start().gap(10).px(12).py(8).rounded(8).bg(t.surface)
          .child(div().flex_1().min_w(0).text_size(13.5).text_color(t.foreground).child(text))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(date))));
      const sections = KINDS.map(([kind, ko, en, owner]) => [tr(ko, en), parsed.filter((m) => m[2] === kind).map((m) => [m[1], m[3]]), owner])
        .filter(([, items]) => items.length);
      if (other.length) sections.push([tr("메모", "Notes"), other.map((x) => ["", x]), false]);
      body = v_flex().id("memory-list").flex_1().min_h(0).p(20).gap(18).overflow_y_scrollbar()
        .when(sections.length === 0, (x) => x.child(v_flex().gap(6).pt(20).items_center()
          .child(div().text_size(14).text_color(t.foreground).child(tr("아직 기억한 내용이 없습니다", "Nothing remembered yet")))
          .child(div().text_size(12.5).text_color(t.dim).child(tr("대화가 쌓이면 자동으로 정리하고, 지금 정리를 눌러 바로 정리할 수도 있습니다.",
            "Conversations are reflected on automatically; Reflect now does it at once.")))))
        .children(sections.map(([label, items, owner]) => section(label, items, owner)));
    } else {
      body = v_flex().id("history-list").flex_1().min_h(0).p(20).gap(10).overflow_y_scrollbar()
        .when(this.history.length === 0, (x) => x.child(div().pt(20).text_size(13).text_color(t.dim).child(tr("아직 변경 기록이 없습니다.", "No changes yet."))))
        .children(this.history.map((h) => v_flex().id(`h-${h.id}`).gap(6).p(12).rounded(10).border_1().border_color(t.border)
          .when(Boolean(h.undone), (x) => x.opacity(0.55))
          .child(h_flex().gap(8).items_center()
            .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(tr(SOURCE[h.source]?.[0] ?? h.source, SOURCE[h.source]?.[1] ?? h.source)))
            .child(div().text_size(12).text_color(t.dim).child(`${h.file} · ${when(h.at)}${h.undone ? tr(" · 되돌림", " · undone") : ""}`))
            .child(div().flex_1())
            .when(!h.undone && h.source !== "undo", (x) => x.child(btn(`undo-${h.id}`, tr("되돌리기", "Undo"), (_e, cx) => cx.spawn(async (cx) => this.undo(h.id, cx))))))
          .children((h.summary || "").split(/\r?\n/).filter(Boolean).slice(0, 12).map((l, i) => div().id(`h-${h.id}-${i}`).text_size(12.5)
            .text_color(l.startsWith("+") ? t.done : l.startsWith("-") ? t.blocked : t.muted).child(l)))));
    }

    return v_flex().size_full().min_h(0).bg(t.background).text_size(14)
      .child(header)
      .when(!this.editing, (el) => el.child(bar))
      .when(Boolean(this.notice), (el) => el.child(div().px(20).pt(10).text_size(12).text_color(t.muted).child(this.notice)))
      .child(body);
  }
}
