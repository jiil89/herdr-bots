// A file opened from a Files panel, in a tab of its own: pictures fitted to the pane, CSV/TSV as a table and Markdown rendered
// (each with its source a click away), other text in a code view. Text files on this computer can be edited and saved.
// What a view shows comes from a shared value (KEY), so the space's preview tab can switch files: a pane's props never
// change after it is made.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Scrollbar, v_virtual_list, TextView, ScrollHandle } from "gpui-base";
import { props, shared, setShared, theme, settings, readTextFile, writeTextFile, exec, home, appHome, window, run, closeOverlay } from "herdr";
import * as fs from "fs/promises";
import { parseDelimited } from "./csv.js";

// What each view shows; files-bots/open.js writes it. This view adds dirty (unsaved changes) and keeps preview off then.
const KEY = "fileView.views", views = () => shared(KEY) ?? {};
// A request from the close dialog to save these views: { ids, at }. A view whose save fails sets saveFailed (a time).
const SAVE = "fileView.save";
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, TABLE = /\.(csv|tsv)$/i, MARKDOWN = /\.(md|markdown)$/i;
// Same as the files mod.
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
// readTextFile reads up to 1 MiB; past EDIT_MAX characters the code view is read-only (the files mod cut its preview there).
const MAX_ROWS = 2000, ROW = 26, EDIT_MAX = 400000;
const tr = (ko, en) => (shared("bots.lang") === "ko" ? ko : en);
const win = () => window()?.platform === "windows";
// Removes a folder the view made under the app folder (its name holds only the app folder, a sanitized id and digits).
const remove = (dir) => (win() ? exec("cmd", ["/c", "rmdir", "/s", "/q", dir.replace(/\//g, "\\")]) : exec("/bin/rm", ["-rf", dir])).catch(() => {});
const slash = (p) => (p ?? "").replace(/\\/g, "/");
const tilde = (p) => { const h = slash(home()).replace(/\/$/, ""); return slash(p).toLowerCase().startsWith(h.toLowerCase() + "/") ? "~" + slash(p).slice(h.length) : slash(p); };
// Wide (CJK) characters take about one and a half columns.
const textWidth = (s) => [...s].reduce((n, c) => n + (c.codePointAt(0) > 0x1100 ? 1.6 : 1), 0);

function table(text, file) {
  const rows = parseDelimited(text, /\.tsv$/i.test(file) ? "\t" : ",");
  const head = rows.shift() ?? [], body = rows.slice(0, MAX_ROWS);
  const cols = Math.max(head.length, ...body.slice(0, 200).map((r) => r.length));
  const widths = Array.from({ length: cols }, (_, c) => Math.min(280, Math.max(56,
    18 + 7.6 * Math.max(textWidth(head[c] ?? ""), ...body.slice(0, 200).map((r) => textWidth(r[c] ?? ""))))));
  return { head, body, total: rows.length, widths };
}

export default class FileView extends View {
  init(_props, cx) {
    // Opened by a tab bar's × on a tab with unsaved changes: asks Save / Don't save / Cancel.
    if (props()?.ask) { this.handle = cx.focus_handle(); this.handle.focus(); return; }
    this.id = props()?.id;
    this.saveAsked = shared(SAVE)?.at ?? 0;
    this.shown = null;
    this.mdScroll = ScrollHandle.new();
    // A dirty mark kept from before a restart has no edits behind it any more.
    if (views()[this.id]?.dirty) this.mark({ dirty: false });
  }

  entry() {
    return views()[this.id] ?? props() ?? {};
  }

  mark(change) {
    const all = views();
    if (all[this.id]) setShared(KEY, { ...all, [this.id]: { ...all[this.id], ...change } });
  }

  // Loads the file once per (machine, path), or again after "Reload".
  load(v, cx) {
    const key = JSON.stringify([v.on ?? null, v.file ?? null]);
    if (key === this.shown) return;
    this.shown = key;
    this.code?.release();
    this.code = this.table = this.picture = this.note = this.markdown = this.locked = this.saveNote = null;
    this.disk = this.base = null; this.dirty = this.conflict = false;
    if (!v.file) return;
    const file = v.file, on = v.on ?? null, current = () => this.shown === key;
    cx.spawn(async (cx) => {
      try {
        if (IMAGE.test(file)) {
          if (on) { this.note = tr("다른 컴퓨터의 그림은 여기서 보여 줄 수 없습니다.", "Pictures on another machine can't be shown here."); return; }
          const picture = await this.copyIn(file);
          if (current()) this.picture = picture ?? (this.note = tr("그림을 불러오지 못했습니다.", "Cannot load this picture."), null);
          return;
        }
        const text = await readTextFile(file, { on });
        if (!current()) return;
        if (text === null) { this.note = tr("파일이 없습니다.", "This file is no longer available."); return; }
        // A file Fasoo DRM encrypted reads as binary, or as text that isn't UTF-8 (readTextFile then throws, below).
        if (text.includes("\0")) { this.note = tr("바이너리이거나 암호화된 파일이라 미리 볼 수 없습니다.", "Binary or encrypted file · no preview."); return; }
        if (TABLE.test(file)) this.table = table(text, file);
        if (MARKDOWN.test(file)) { this.markdown = text; this.mdScroll.scroll_to_item(0); }
        // Editing: text on this computer (writeTextFile writes here only), not too long, and read without broken characters.
        this.locked = on ? tr("다른 컴퓨터의 파일은 편집할 수 없습니다", "Files on another machine are read-only")
          : text.length > EDIT_MAX ? tr("파일이 커서 편집할 수 없습니다", "Too large to edit")
          : text.includes("\ufffd") ? tr("깨진 글자가 있어 편집할 수 없습니다", "Has broken characters; read-only") : null;
        this.disk = this.base = text;
        const t = theme(), ext = file.includes(".") ? file.split(".").pop().toLowerCase() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: Boolean(this.locked), value: text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        this.code.on("change", (_e, cx) => this.changed(cx));
      } catch {
        // readTextFile reads up to 1 MiB of UTF-8.
        if (current()) this.note = tr("너무 크거나, 암호화되었거나, 읽을 수 없는 파일이라 미리 볼 수 없습니다.", "Cannot preview this file (too large, encrypted or unreadable).");
      } finally {
        if (current()) cx.notify();
      }
    });
  }

  // An edit pins a preview tab (as an editor does), so another file clicked in Files opens in a new preview instead.
  changed(cx) {
    const dirty = this.code.value() !== this.base;
    if (dirty === this.dirty) return;
    this.dirty = dirty;
    this.mark(dirty ? { dirty, preview: false } : { dirty });
    cx.notify();
  }

  // Saves only over the text read from disk: if it changed since (another bot edited it), asks first. The text keeps the
  // file's line breaks (a CRLF file stays CRLF) and is written as UTF-8.
  save(cx, { force = false } = {}) {
    const v = this.entry(), key = this.shown;
    if (!this.code || this.locked || !this.dirty || this.saving) return;
    const value = this.code.value(), text = this.disk.includes("\r\n") ? value.replace(/\r?\n/g, "\r\n") : value;
    this.saving = true; this.saveNote = null;
    cx.spawn(async (cx) => {
      try {
        const expected = force ? await readTextFile(v.file) : this.disk;
        await writeTextFile(v.file, text, expected);
        if (this.shown !== key) return;
        this.disk = text; this.base = value; this.conflict = false;
        if (this.markdown !== null) this.markdown = text;
        if (this.table) this.table = table(text, v.file);
        this.changed(cx);
      } catch (e) {
        this.mark({ saveFailed: Date.now() });
        if (this.shown !== key) return;
        if (/changed outside/i.test(String(e))) this.conflict = true;
        else this.saveNote = tr("저장하지 못했습니다: ", "Cannot save: ") + String(e).replace(/^Error: (`[^`]*`: )?/, "");
      } finally {
        this.saving = false;
        cx.notify();
      }
    });
  }

  reload(cx) {
    this.shown = null;
    if (this.dirty) this.mark({ dirty: false });
    cx.notify();
  }

  // image() draws only files under the app folder: a picture elsewhere is copied in, as bot-chat does. fs.writeFile writes no
  // bytes here, so the system copies it (robocopy, cp; the paths go as arguments). Each load gets a folder of its own
  // (image() keeps showing the first picture it drew from a path). Copies this view made before, and those of views that
  // are gone, are removed then: close() is not called for a tab closed while another one is shown.
  async copyIn(file) {
    const p = slash(file), app = slash(appHome()).replace(/\/$/, "");
    if (p.toLowerCase().startsWith(app.toLowerCase() + "/")) return p.slice(app.length + 1);
    const id = String(this.id ?? "view").replace(/[^\w-]/g, "_"), all = views();
    const old = await fs.readdir(`${app}/file-view-images`).catch(() => []);
    for (const d of old) { const owner = d.replace(/-\d+$/, ""); if (owner === id || !(owner in all)) remove(`${app}/file-view-images/${d}`); }
    const name = p.split("/").pop(), sub = `file-view-images/${id}-${Date.now()}`, dir = `${app}/${sub}`;
    const r = await (win()
      ? exec("robocopy", [p.slice(0, -name.length - 1).replace(/\//g, "\\"), dir.replace(/\//g, "\\"), name, "/NJH", "/NJS", "/NP"])
      : exec("/bin/mkdir", ["-p", dir]).then(() => exec("/bin/cp", [p, `${dir}/${name}`]))).catch(() => null);
    if (!r || (win() ? r.code >= 8 : r.code !== 0)) return null;   // robocopy: below 8 is success
    this.copy = sub;
    return `${sub}/${name}`;
  }

  open(v) {
    const p = window()?.platform;
    const [cmd, arg] = win() ? ["explorer.exe", /^https?:/i.test(v.file) ? v.file : slash(v.file).replace(/\//g, "\\")] : [p === "macos" ? "/usr/bin/open" : "xdg-open", v.file];
    exec(cmd, [arg]).catch(() => {});
  }

  // Table or Markdown, or its source. Back from the source, the rendered view shows the text being edited.
  showSource(raw, cx) {
    this.raw = raw;
    if (!raw && this.dirty) {
      const text = this.code.value(), file = this.entry().file;
      if (this.markdown !== null) this.markdown = text;
      if (this.table) this.table = table(text, file);
    }
    cx.notify();
  }

  renderTable(t) {
    const { head, body, total, widths } = this.table;
    const width = widths.reduce((a, b) => a + b, 0);
    const height = Math.max(0, (this.size?.height ?? 0) / settings().zoom - 36 - 28 - 26);
    const cells = (row, header) => h_flex().h(header ? 28 : ROW).flex_none().border_b(1).border_color(t.border)
      .when(header, (el) => el.bg(t.raised).font_medium())
      .children(widths.map((w, c) => div().w(w).flex_none().px(8).truncate().border_r(1).border_color(t.border).child(row[c] ?? "")));
    return v_flex().flex_1().min_h(0)
      .child(div().id("table-x").flex_1().min_h(0).overflow_x_scrollbar()
        .child(v_flex().w(width).h_full().text_size(12.5)
          .child(cells(head, true))
          .child(div().relative().w(width).h(height)
            .child(v_virtual_list("table-rows", body.length, ROW, (i) => String(i), (range) => body.slice(range.start, range.end).map((r) => cells(r, false))))
            .child(Scrollbar.vertical("table-rows").absolute().inset_0()))))
      .child(h_flex().h(26).flex_none().px(12).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
        .child(total > body.length ? tr(`${total.toLocaleString()}행 중 ${body.length.toLocaleString()}행 표시`, `Showing ${body.length.toLocaleString()} of ${total.toLocaleString()} rows`)
          : tr(`${total.toLocaleString()}행`, `${total.toLocaleString()} rows`)));
  }

  renderAsk(t, cx) {
    const { tab, ids = [], names = [] } = props().ask, overlay = props().overlay;
    const button = (id, label, solid, f) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().cursor_pointer()
      .border_color(solid ? t.solid : t.input).bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.foreground)
      .hover((s) => s.opacity(0.88)).on_click(f).child(label);
    const discard = () => {
      const all = views();
      setShared(KEY, Object.fromEntries(Object.entries(all).map(([id, v]) => [id, ids.includes(id) ? { ...v, dirty: false } : v])));
      closeOverlay(overlay);
      run("tab.close", { id: tab });
    };
    // The views save themselves (they hold the text); the tab closes once none of them is dirty.
    const save = (cx) => {
      const at = Date.now();
      this.askNote = tr("저장 중…", "Saving…");
      setShared(SAVE, { ids, at });
      cx.spawn(async (cx) => {
        for (let i = 0; i < 40; i++) {
          await cx.sleep(250);
          const all = views();
          if (ids.every((id) => !all[id]?.dirty)) { closeOverlay(overlay); run("tab.close", { id: tab }); return; }
          if (ids.some((id) => all[id]?.saveFailed >= at)) break;
        }
        this.askNote = tr("저장하지 못했습니다. 탭에서 안내를 확인하세요.", "Not saved. See the tab for why.");
        cx.notify();
      });
      cx.notify();
    };
    return v_flex().id("ask").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).rounded(8).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(overlay);
        else if (e.key === "enter") save(cx);
        else return;
        cx.stop_propagation();
      })
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child(tr("저장하지 않은 변경이 있습니다", "Unsaved changes")))
      .child(div().flex_1().min_h(0).text_color(t.muted).child(tr(`${names.join(", ")}의 변경을 저장하고 닫을까요?`, `Save changes to ${names.join(", ")} before closing?`)))
      .when(Boolean(this.askNote), (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(this.askNote ?? "")))
      .child(h_flex().justify_end().gap(8).text_size(12)
        .child(button("ask-cancel", tr("취소", "Cancel"), false, () => closeOverlay(overlay)))
        .child(button("ask-discard", tr("저장하지 않고 닫기", "Close without saving"), false, discard))
        .child(button("ask-save", tr("저장", "Save"), true, (_e, cx) => save(cx))));
  }

  render(cx) {
    const t = theme();
    if (props()?.ask) return this.renderAsk(t, cx);
    const v = this.entry();
    this.load(v, cx);
    const asked = shared(SAVE);
    if (asked?.at > this.saveAsked) { this.saveAsked = asked.at; if (asked.ids?.includes(this.id)) this.save(cx); }
    const button = (id, label, f) => div().id(id).flex_none().px(10).py(3).rounded(6).cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(f).child(label);
    const toggle = (labels) => h_flex().flex_none().gap(2).p(2).rounded(8).bg(t.raised)
      .child(button("view-rendered", labels[0], (_e, cx) => this.showSource(false, cx)).when(!this.raw, (b) => b.bg(t.selected).text_color(t.foreground)))
      .child(button("view-source", labels[1], (_e, cx) => this.showSource(true, cx)).when(Boolean(this.raw), (b) => b.bg(t.selected).text_color(t.foreground)));
    const font = settings();
    const rendered = !this.raw && (this.table || this.markdown !== null);
    return v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .on_key_down((e, cx) => {
        if (e.keystroke !== "cmd-s" && e.keystroke !== "ctrl-s") return;
        cx.stop_propagation();
        this.save(cx);
      })
      .child(h_flex().h(36).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border).text_size(12.5)
        .when(this.dirty, (el) => el.child(div().flex_none().text_color(t.accent).child("●")))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(tilde(v.file)))
        .when(Boolean(this.locked) && Boolean(this.code), (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(this.locked)))
        .when(this.table !== null, (el) => el.child(toggle([tr("표", "Table"), tr("원본", "Source")])))
        .when(this.markdown !== null, (el) => el.child(toggle([tr("미리보기", "Preview"), tr("원본", "Source")])))
        .when(this.dirty, (el) => el.child(button("save", this.saving ? tr("저장 중…", "Saving…") : tr("저장", "Save"), (_e, cx) => this.save(cx))
          .bg(t.solid).text_color(t.solid_foreground).hover((s) => s.bg(t.solid).opacity(0.85))))
        .when(Boolean(v.preview), (el) => el.child(button("pin", tr("고정", "Keep open"), () => this.mark({ preview: false }))))
        .when(Boolean(v.file), (el) => el.child(button("open", tr("기본 앱으로 열기", "Open in default app"), () => this.open(v)))))
      .when(this.conflict, (el) => el.child(h_flex().flex_none().px(12).py(6).gap(6).items_center().border_b(1).border_color(t.border).bg(t.raised).text_size(12.5)
        .child(div().flex_1().min_w(0).text_color(t.blocked).child(tr("열어 둔 뒤 디스크의 파일이 바뀌었습니다(다른 봇이 고쳤을 수 있습니다). 저장하지 않았습니다.",
          "The file changed on disk since it was opened (another bot may have edited it). Not saved.")))
        .child(button("overwrite", tr("내 내용으로 덮어쓰기", "Overwrite with mine"), (_e, cx) => this.save(cx, { force: true })))
        .child(button("reload", tr("디스크 내용 불러오기(내 변경 버림)", "Reload from disk (drop mine)"), (_e, cx) => this.reload(cx)))))
      .when(Boolean(this.saveNote), (el) => el.child(div().flex_none().px(12).py(6).border_b(1).border_color(t.border).text_size(12.5).text_color(t.blocked).child(this.saveNote ?? "")))
      .child(this.picture ? div().flex_1().min_h(0).relative().child(image(this.picture).absolute().top(12).left(12).right(12).bottom(12))
        : rendered && this.table ? this.renderTable(t)
        // min_w(0) all the way down: a wide table or a long code line scrolls or wraps inside instead of widening the pane.
        : rendered ? v_flex().id("markdown").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().track_scroll(this.mdScroll).px(24).py(16)
          .child(div().w_full().min_w(0).max_w(900).child(TextView.markdown(`md-${this.shown}`, this.markdown).selectable(true)
            .on_link_click((url) => { if (/^https?:\/\//i.test(url)) this.open({ file: url }); })))
        : this.code ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0).min_w(0)
        : v_flex().flex_1().p(16).gap(10).items_start().text_color(t.dim)
          .child(this.note ?? (v.file ? tr("불러오는 중…", "Loading…") : tr("파일이 없습니다.", "No file.")))
          .when(Boolean(this.note && v.file && !v.on), (el) => el.child(button("open-note", tr("기본 앱으로 열기", "Open in default app"), () => this.open(v)))));
  }

  close() {
    this.code?.release();
    if (this.copy) remove(`${appHome()}/${this.copy}`);
  }
}
