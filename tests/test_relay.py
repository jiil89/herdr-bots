"""Room rules in the mods (mods/bots relay, mods/bot-room panes), run in node with the app's modules stubbed.
Run: python -I tests/test_relay.py (needs node; skipped without it)"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if not shutil.which("node"):
    print("skip: no node")
    sys.exit(0)

DRIVER = r"""
import assert from "node:assert/strict";
// The app's modules: View is a class, shared() reads below, and botsdb/botsagent calls go to the fetch stub (botsd).
const shared = { "bots.titles": { a: "잡부", b: "데브", c: "작가" } };
const calls = [];
globalThis.STUB = new Proxy({}, { get: (_, k) => ({
  View: class {}, shared: (key) => shared[key], home: () => "/home/x", terminals: () => [], agents: () => [],
  readTextFile: async () => JSON.stringify({ port: 1, token: "t" }),
}[k] ?? (() => {})) });
globalThis.fetch = async (_url, { body }) => {
  const { script, args } = JSON.parse(body);
  calls.push([script, ...args]);
  const stdout = script === "botsdb" ? JSON.stringify({ inserted: args.slice(2).map(() => true) }) : JSON.stringify(globalThis.REPLY ?? null);
  return { ok: true, json: async () => ({ code: 0, stdout, stderr: "" }) };
};
const bots = await import("./bots.mjs");
const room = await import("./bot-room.mjs");

// B: the owner calling everyone reaches every member; otherwise @mentions, else the host. Quoted or code text does not count.
const members = ["a", "b", "c"], owner = (text) => ({ from: "owner", text });
for (const text of ["@전체 상태 알려줘", "@all status", "다들 뭐해", "각자 정리해", "모두 멈춰", "전원 보고"])
  assert.deepEqual(bots.targetsOf(owner(text), members), members, text);
assert.deepEqual(bots.targetsOf(owner("@데브 확인"), members), ["b"]);
assert.deepEqual(bots.targetsOf(owner("확인해 줘"), members), ["a"]);
assert.deepEqual(bots.targetsOf(owner("`다들` 이라는 단어"), members), ["a"]);
assert.deepEqual(bots.targetsOf(owner("@allison"), members), ["a"]);
assert.deepEqual(bots.targetsOf({ from: "b", text: "다들 보세요 @작가" }, members, new Map()), ["c"]);   // bots cannot call everyone
console.log("ok everyone");

// D: a send from before Stop is closed unanswered and its bot is not asked; a send after it is asked for its reply.
const relay = (events) => { calls.length = 0; return bots.default.prototype.relayRoom.call({}, "r", { members: ["a", "b"] }, events,
  [{ bot: "a", session: "s1" }, { bot: "b", session: "s2" }]); };
await relay([{ t: "msg", id: "m1", from: "owner", text: "끝내", hop: 0, seq: 1 }, { t: "send", id: "m1", bot: "a", hop: 1, root: "m1", seq: 2 },
  { t: "stop", id: "s", seq: 3 }]);
assert.equal(calls.length, 1, JSON.stringify(calls));
const [script, command, roomId, raw] = calls[0];
const { at, ...done } = JSON.parse(raw);
assert.deepEqual([script, command, roomId, done], ["botsdb", "room-append", "r", { t: "done", id: "m1", bot: "a", silent: true }]);
await relay([{ t: "stop", id: "s", seq: 1 }, { t: "msg", id: "m2", from: "owner", text: "hi", hop: 0, seq: 2 }, { t: "send", id: "m2", bot: "a", hop: 1, root: "m2", seq: 3 }]);
assert.deepEqual(calls, [["botsagent", "reply", "a", "r", "s1", "m2"]]);
console.log("ok stop closes earlier sends");

// F: messages typed while a bot was busy reach it as one prompt: its one answer is posted once, and both sends point at it.
globalThis.REPLY = { text: "대기 중입니다", turn: "u1" };
await relay([{ t: "msg", id: "m3", from: "owner", text: "뭐해", hop: 0, seq: 1 }, { t: "msg", id: "m4", from: "owner", text: "뭐하냐", hop: 0, seq: 2 },
  { t: "send", id: "m3", bot: "a", hop: 1, root: "m3", seq: 3 }, { t: "send", id: "m4", bot: "a", hop: 1, root: "m4", seq: 4 }]);
const appended = calls.filter(([s, c]) => s === "botsdb" && c === "room-append").flatMap(([, , , ...raw]) => raw.map((r) => JSON.parse(r)));
const posts = appended.filter((e) => e.t === "msg");
assert.equal(posts.length, 1, JSON.stringify(appended));
assert.deepEqual(appended.filter((e) => e.t === "done").map((e) => [e.id, e.reply, e.turn]), [["m3", posts[0].id, "u1"], ["m4", posts[0].id, "u1"]]);
globalThis.REPLY = null;
console.log("ok one prompt, one reply");

// E: a pane shows what was sent to its bot and what it said; an owner message not sent yet shows in every pane.
const events = [
  { t: "msg", id: "o1", from: "owner", text: "@all" }, { t: "send", id: "o1", bot: "a" }, { t: "send", id: "o1", bot: "b" },
  { t: "msg", id: "a1", from: "a", text: "@데브 부탁", replyTo: "o1" }, { t: "send", id: "a1", bot: "b" },
  { t: "msg", id: "b1", from: "b", text: "네", replyTo: "a1" }, { t: "msg", id: "o2", from: "owner", text: "@데브" }, { t: "send", id: "o2", bot: "b" },
  { t: "msg", id: "o3", from: "owner", text: "pending" }];
const ids = (bot) => room.paneEvents(bot, events).map((e) => e.id);
assert.deepEqual(ids("a"), ["o1", "a1", "o3"]);
assert.deepEqual(ids("b"), ["o1", "a1", "b1", "o2", "o3"]);
assert.deepEqual(ids("c"), ["o3"]);
// The host on the left; the others two to a row on the right, rows growing and shrinking with them.
assert.deepEqual(room.paneRows(["h"]), []);
assert.deepEqual(room.paneRows(["h", "a"]), [["a"]]);
assert.deepEqual(room.paneRows(["h", "a", "b", "c", "d"]), [["a", "b"], ["c", "d"]]);
assert.deepEqual(room.paneRows(["h", "a", "b", "c", "d", "e"]), [["a", "b"], ["c", "d"], ["e"]]);
console.log("ok panes");
console.log("all ok");
"""


def module(path):
    """The mod's main.js with its app imports (gpui-kit, gpui-base, herdr) read from globalThis.STUB."""
    with open(path, encoding="utf-8") as f:
        source = f.read()
    return re.sub(r'^import \{([^}]*)\} from "(gpui-kit|gpui-base|herdr)";$', r"const {\1} = globalThis.STUB;", source, flags=re.M)


with tempfile.TemporaryDirectory() as tmp:
    for name, mod in (("bots.mjs", "bots"), ("bot-room.mjs", "bot-room")):
        with open(os.path.join(tmp, name), "w", encoding="utf-8") as f:
            f.write(module(os.path.join(ROOT, "mods", mod, "main.js")))
    with open(os.path.join(tmp, "test.mjs"), "w", encoding="utf-8") as f:
        f.write(DRIVER)
    r = subprocess.run(["node", os.path.join(tmp, "test.mjs")], capture_output=True, text=True, encoding="utf-8")
    print(r.stdout + r.stderr, end="")
    sys.exit(r.returncode)
