import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, exec, home, readTextFile } from "herdr";
import * as fs from "fs/promises";

// CPU and memory of Herdr and everything under it (botsdb usage). Through botsd when it runs, so a poll starts no process
// (on Windows each costs 0.6-1 s); otherwise botsdb itself.
async function usage() {
  try {
    const d = JSON.parse(await readTextFile(`${home()}/.herdr-bots/botsd.json`));
    const r = await fetch(`http://127.0.0.1:${d.port}/`, { method: "POST", body: JSON.stringify({ token: d.token, script: "botsdb", args: ["usage"] }) });
    if (r.ok) return JSON.parse((await r.json()).stdout);
  } catch {}
  const bin = `${home()}/.herdr-bots/bin/botsdb`;
  const r = await (/^[A-Za-z]:/.test(home()) ? exec("python", ["-I", "-X", "utf8", bin, "usage"]) : exec(bin, ["usage"]));
  return JSON.parse(r.stdout);
}
const size = (b) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`;

// Claude plan usage (5-hour and weekly windows, Fable) from ccstatusline's cache, which each Claude session refreshes as it
// draws its status line: reading files starts no process. One file per login; the one with the latest weekly window wins.
async function claudeUsage() {
  const dir = `${home()}/.cache/ccstatusline`;
  const files = (await fs.readdir(dir)).filter((f) => /^usage.*\.json$/.test(f));
  const all = await Promise.all(files.map((f) => fs.readFile(`${dir}/${f}`, "utf8").then(JSON.parse).catch(() => null)));
  return all.filter(Boolean).sort((a, b) => String(b.weeklyResetAt).localeCompare(String(a.weeklyResetAt)))[0] ?? null;
}
// "2시간 5분" until a reset; null once it has passed (the cached percentage then belongs to an old window).
function until(iso) {
  const m = Math.round((new Date(iso) - Date.now()) / 60000);
  if (!(m > 0)) return null;
  return m >= 60 * 24 ? `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간` : m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
}

export default class WorkspaceStatus extends View {
  init(_props, cx) {
    // Timers keep running while the window is hidden; skip the poll then.
    const poll = (cx) => window()?.visible === false || cx.spawn(async (cx) => {
      this.usage = await usage().catch(() => null);
      cx.notify();
    });
    poll(cx);
    cx.timer.every(10_000, poll);   // botsdb usage takes a sample of every process; the CPU figure is the average since the last one
    const pollClaude = (cx) => window()?.visible === false || cx.spawn(async (cx) => {
      this.claude = await claudeUsage().catch(() => null);
      cx.notify();
    });
    pollClaude(cx);
    cx.timer.every(30_000, pollClaude);
  }

  // Claude: 5h / 주간 / Fable as small bars (orange from 50%, red from 80%), then when the 5-hour window resets.
  claudeMeters(t) {
    const c = this.claude;
    const tone = (p) => (p >= 80 ? t.blocked : p >= 50 ? t.working : t.done);
    const meter = (label, p, resetAt) => {
      const live = p != null && until(resetAt) !== null;   // a window that has reset since the cache was written: no number
      return h_flex().gap(5).items_center().child(label)
        .child(div().w(36).h(4).rounded(2).bg(t.border)
          .when(live, (el) => el.child(div().h(4).rounded(2).w(Math.max(2, Math.round(36 * Math.min(p, 100) / 100))).bg(tone(p)))))
        .child(div().text_color(live ? tone(p) : t.dim).child(live ? `${p}%` : "–"));
    };
    const reset = until(c.sessionResetAt);
    return h_flex().id("claude-usage").gap(10).items_center()
      .tooltip(`Claude 사용량 (ccstatusline 캐시)\n주간 초기화: ${until(c.weeklyResetAt) ?? "지남"} 후 · Fable 초기화: ${until(c.fableResetAt) ?? "지남"} 후`)
      .child(div().text_color(t.foreground).child("Claude"))
      .child(meter("5h", c.sessionUsage, c.sessionResetAt))
      .child(meter("주간", c.weeklyUsage, c.weeklyResetAt))
      .when(c.fableUsage != null, (el) => el.child(meter("Fable", c.fableUsage, c.fableResetAt)))
      .when(Boolean(reset), (el) => el.child(div().text_color(t.dim).child(`${reset} 후 초기화`)));
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    const u = this.usage;
    return h_flex().id("root")
      .size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(div().flex_1())
      .when(Boolean(this.claude), el => el.child(this.claudeMeters(t)))
      .when(Boolean(u), el => el.child(div().id("usage").tooltip(`Herdr with its terminals and agents: ${u.procs} processes`)
        .child(`CPU ${u.cpu.toFixed(1)}%  ·  ${size(u.mem)}`)))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
  }
}
