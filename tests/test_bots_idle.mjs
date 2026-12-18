// Idle stop of 1:1 bots (mods/bots/main.js): restingBots picks the terminals the app sees at rest, quiet reads botsagent activity.
// main.js imports the app's modules, so the functions are cut out of it. Run: node tests/test_bots_idle.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../mods/bots/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cut = (name) => { const at = src.indexOf(`function ${name}(`); return src.slice(at, src.indexOf("\n}\n", at) + 2); };
const line = (name) => { const at = src.indexOf(`const ${name} =`); return src.slice(at, src.indexOf("\n", at) + 1); };
const { restingBots, quiet } = new Function(`${line("BOT_IDLE_MIN")}${cut("restingBots")}${line("quiet")}return { restingBots, quiet };`)();

const MIN = 60_000, now = 10_000 * MIN;
const term = (address, bot, extra = {}) => ({ address, state: "live", labels: { "herdr.bot": bot }, program: { shell: false }, status: "idle", ...extra });
const agent = (address, status, minutesAgo) => ({ address, status, since: now - minutesAgo * MIN });
const rest = (terms, agents) => restingBots(now, terms, agents).map((x) => x.bot);

// Idle or done for more than 30 minutes: rest. A fresh start (state changed 5 minutes ago) is not.
assert.deepEqual(rest([term("t1", "a"), term("t2", "b"), term("t3", "c")], [agent("t1", "idle", 31), agent("t2", "done", 90), agent("t3", "idle", 5)]), ["a", "b"]);
// Working, or waiting for an answer (blocked), never rest; neither does an agent the app does not know, or one without a time.
assert.deepEqual(rest([term("t1", "a"), term("t2", "b"), term("t3", "c"), term("t4", "d")],
  [agent("t1", "working", 99), agent("t2", "blocked", 99), { address: "t4", status: "idle", since: null }]), []);
assert.deepEqual(rest([term("t1", "a", { status: "working" })], [agent("t1", "idle", 99)]), []);
// A restart's start time counts too, when the core reports it.
assert.deepEqual(rest([term("t1", "a", { created_ms: now - 2 * MIN })], [agent("t1", "idle", 99)]), []);
// Rooms, bare shells (agent gone), finished terminals and plain terminals are not 1:1 bots.
assert.deepEqual(rest([term("t1", "a", { labels: { "herdr.bot": "a", "herdr.room": "r" } }), term("t2", "b", { program: { shell: true } }),
  term("t3", "c", { state: "finished" }), { address: "t4", state: "live", labels: {}, program: { shell: false } }],
  ["t1", "t2", "t3", "t4"].map((x) => agent(x, "idle", 99))), []);
// A live worker (hc run: parent = the bot), or a worker's worker, keeps the bot; a finished one or another bot's worker does not.
const idle = [agent("t1", "idle", 99), agent("t9", "idle", 99)];
assert.deepEqual(rest([term("t1", "a"), { address: "w1", state: "live", parent: "t1" }], idle), []);
assert.deepEqual(rest([term("t1", "a"), { address: "w1", state: "live", parent: "w0" }, { address: "w0", state: "live", parent: "t1" }], idle), []);
assert.deepEqual(rest([term("t1", "a"), { address: "w1", state: "finished", parent: "t1" }, { address: "w2", state: "live", parent: "t9" }], idle), ["a"]);
assert.deepEqual(rest([term("t1", "a"), term("t9", "b"), { address: "w2", state: "live", parent: "t9" }], idle), ["a"]);
// A parent cycle does not hang.
assert.deepEqual(rest([term("t1", "a"), { address: "x", state: "live", parent: "y" }, { address: "y", state: "live", parent: "x" }], idle), ["a"]);

// botsagent activity: file not changed for 30 minutes and no sub-agent running.
assert.equal(quiet({ at: now - 31 * MIN, agents: 0 }, now), true);
assert.equal(quiet({ at: now - 29 * MIN, agents: 0 }, now), false);
assert.equal(quiet({ at: now - 99 * MIN, agents: 1 }, now), false);
assert.equal(quiet(undefined, now), false);
console.log("ok");
