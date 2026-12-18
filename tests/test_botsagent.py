"""Parser checks on sample records (shapes from each agent's docs or real files). Run: /usr/bin/python3 -I tests/test_botsagent.py"""
import json
import os
import sqlite3
import sys
import tempfile
from importlib.machinery import SourceFileLoader
import importlib.util

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
loader = SourceFileLoader("botsagent", os.path.join(ROOT, "runtime", "bin", "botsagent"))
agent = importlib.util.module_from_spec(importlib.util.spec_from_loader("botsagent", loader))
loader.exec_module(agent)
P = agent.PROVIDERS


def write(lines):
    f = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False)
    f.write("\n".join(json.dumps(x) for x in lines) + "\n")
    f.close()
    return f.name


def check(name, messages, tool="bash"):
    roles = [(m["role"], m["text"], [t["name"] for t in m.get("tools", [])]) for m in messages]
    want = [("user", "[room: r · m1] hi", []), ("assistant", "done", [tool])]
    assert roles == want, (name, roles)
    assert agent.answer_after(messages, "m1")["text"] == "done", name
    print("ok", name)


ts = "2026-11-25T10:00:00.000Z"
check("claude", P["claude"].parse(write([
    {"type": "user", "uuid": "u", "timestamp": ts, "message": {"content": '<hc from="t1">[room: r · m1] hi</hc>'}},
    {"type": "assistant", "uuid": "a", "timestamp": ts, "message": {"content": [
        {"type": "tool_use", "name": "bash", "input": {"command": "ls"}}, {"type": "text", "text": "done"}]}}])))
check("codex", P["codex"].parse(write([
    {"type": "event_msg", "timestamp": ts, "payload": {"type": "item_completed", "item": {"type": "UserMessage", "id": "u", "content": [{"type": "text", "text": "[room: r · m1] hi"}]}}},
    {"type": "event_msg", "timestamp": ts, "payload": {"type": "item_completed", "item": {"type": "CommandExecution", "id": "c", "command": "ls"}}},
    {"type": "event_msg", "timestamp": ts, "payload": {"type": "item_completed", "item": {"type": "AgentMessage", "id": "a", "content": [{"type": "Text", "text": "done"}], "phase": "final_answer"}}}])), tool="shell")
check("codex-old", P["codex"].parse(write([
    {"type": "response_item", "timestamp": ts, "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "[room: r · m1] hi"}]}},
    {"type": "response_item", "timestamp": ts, "payload": {"type": "function_call", "name": "bash", "arguments": "{\"command\": \"ls\"}"}},
    {"type": "response_item", "timestamp": ts, "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "done"}]}}])))
check("pi", P["pi"].parse(write([
    {"type": "session", "version": 3, "id": "s", "cwd": "/x"},
    {"type": "message", "id": "u", "timestamp": ts, "message": {"role": "user", "content": "[room: r · m1] hi"}},
    {"type": "message", "id": "a", "timestamp": ts, "message": {"role": "assistant", "content": [
        {"type": "toolCall", "name": "bash", "arguments": {"command": "ls"}}, {"type": "text", "text": "done"}]}}])))
check("copilot", P["copilot"].parse(write([
    {"type": "user.message", "id": "u", "timestamp": ts, "data": {"content": "[room: r · m1] hi"}},
    {"type": "assistant.message", "id": "a", "timestamp": ts, "data": {"content": "", "toolRequests": [{"name": "bash", "arguments": {"command": "ls"}}]}},
    {"type": "assistant.message", "id": "b", "timestamp": ts, "data": {"content": "done"}}])))
up = lambda event, **kw: {"method": "session/update", "params": {"update": {"sessionUpdate": event, **kw}}}
check("grok", P["grok"].parse(write([
    up("user_message_chunk", content={"type": "text", "text": "[room: r · m1] "}), up("user_message_chunk", content={"type": "text", "text": "hi"}),
    up("tool_call", kind="bash", title="ls"), up("agent_message_chunk", content={"type": "text", "text": "do"}),
    up("agent_message_chunk", content={"type": "text", "text": "ne"})])))
check("kimi", P["kimi"].parse(write([
    {"role": "_system_prompt", "content": "x"}, {"role": "user", "content": "[room: r · m1] hi"},
    {"role": "assistant", "content": "", "tool_calls": [{"type": "function", "id": "c", "function": {"name": "bash", "arguments": "{\"command\":\"ls\"}"}}]},
    {"role": "tool", "content": "out"}, {"role": "assistant", "content": [{"type": "text", "text": "done"}]}])))
check("gemini", P["gemini"].parse(write([
    {"sessionId": "s", "projectHash": "h"}, {"id": "u", "timestamp": ts, "type": "user", "content": [{"text": "[room: r · m1] hi"}]},
    {"$set": {"x": 1}}, {"id": "a", "timestamp": ts, "type": "gemini", "content": "done", "toolCalls": [{"name": "bash", "args": {"command": "ls"}}]}])))

home = tempfile.mkdtemp()
os.makedirs(os.path.join(home, ".crush"))
db = sqlite3.connect(os.path.join(home, ".crush", "crush.db"))
db.executescript("create table sessions (id text primary key, parent_session_id text, updated_at int);"
                 "create table messages (id text primary key, session_id text, role text, parts text, created_at int);")
db.execute("insert into sessions values ('s1', null, 5)")
db.executemany("insert into messages values (?, 's1', ?, ?, ?)", [
    ("u", "user", json.dumps([{"type": "text", "data": {"text": "[room: r · m1] hi"}}]), 1),
    ("a", "assistant", json.dumps([{"type": "tool_call", "data": {"name": "bash", "input": "{\"command\":\"ls\"}"}}, {"type": "text", "data": {"text": "done"}}]), 2)])
db.commit()
sid, path = P["crush"].session_files(home)[0]
assert sid == "s1" and P["crush"].mtime(path) == 5.0
check("crush", P["crush"].parse(path))

assert agent.answer_after([{"role": "user", "text": "m9"}, {"role": "assistant", "text": "quiet", "tools": []}], "m9") == {"silent": True}
assert agent.answer_after([{"role": "user", "text": "m9"}], "m9") is None
# Stock lines for no reply are quiet too (Claude Code writes "No response requested." when it resumes an unanswered turn); a longer reply is not.
for line in ("No response requested.", "no response needed", "Nothing to add.", "할 말 없음"):
    assert agent.answer_after([{"role": "user", "text": "m9"}, {"role": "assistant", "text": line, "tools": []}], "m9") == {"silent": True}, line
assert agent.answer_after([{"role": "user", "text": "m9"}, {"role": "assistant", "text": "Nothing to add. The job ran.", "tools": []}], "m9")["text"] == "Nothing to add. The job ran."
# The reply is all the text after the last tool call (Claude marks no final answer), every paragraph of it; without tools, the whole turn.
msgs = P["claude"].parse(write([
    {"type": "user", "uuid": "u", "timestamp": ts, "message": {"content": "[room: r · m2] hi"}},
    {"type": "assistant", "uuid": "a", "timestamp": ts, "message": {"content": [{"type": "text", "text": "Looking."}, {"type": "tool_use", "name": "bash", "input": {}}]}},
    {"type": "user", "uuid": "r", "timestamp": ts, "message": {"content": [{"type": "tool_result", "content": "ok"}]}},
    {"type": "assistant", "uuid": "b", "timestamp": ts, "message": {"content": [{"type": "text", "text": "one\n\ntwo"}]}},
    {"type": "assistant", "uuid": "c", "timestamp": ts, "message": {"content": [{"type": "text", "text": "three"}]}},
    {"type": "user", "uuid": "v", "timestamp": ts, "message": {"content": "[room: r · m3] again"}},
    {"type": "assistant", "uuid": "d", "timestamp": ts, "message": {"content": [{"type": "text", "text": "first\n\nsecond"}]}}]))
assert agent.answer_after(msgs, "m2") == {"text": "one\n\ntwo\n\nthree", "turn": "u"}, msgs
assert agent.answer_after(msgs, "m3") == {"text": "first\n\nsecond", "turn": "v"}, msgs
assert "cut" not in msgs[1]
assert agent.user_entry("u", '\n\n<pasted_content id="5">\n[room: r · m9]\nhi\n</pasted_content id="5">\n', None)["text"] == "[room: r · m9]\nhi"
assert P["codex"].argv("gpt-x", "low", "abc", False)[:2] == ["codex", "resume"] and P["codex"].argv("gpt-x", "low", None, True)[0] == "codex"
assert P["claude"].argv("m", "low", "id", True)[-2:] == ["--session-id", "id"]
assert "--model" not in P["pi"].argv("default", "default", None, False)

# Follow-up suggestions: the hidden line becomes m["next"] and leaves the text; a reply of only that line is dropped.
turns = agent.Turns()
turns.assistant("a", 1, text="answer\n\n<!-- next: one | two | three | four -->")
m = turns.messages()[0]
assert m["text"] == "answer" and m["next"] == ["one", "two", "three"], m
bare = agent.Turns()
bare.assistant("b", 1, text="<!-- next: one -->")
assert bare.messages() == []

# Settings: a bot skips ~/.claude/settings.json and gets a copy without Orca's hooks; only mcp.txt servers start.
with tempfile.TemporaryDirectory() as home:
    cj, st = os.path.join(home, "claude.json"), os.path.join(home, "settings.json")
    with open(cj, "w") as f:
        json.dump({"mcpServers": {"rea": {}, "context7": {"command": "c7"}, "aside": {}}}, f)
    orca, keep = {"type": "command", "command": "C:\\Users\\x\\.orca\\agent-hooks\\orca-agent-hook.exe claude"}, {"type": "command", "command": "mine"}
    with open(st, "w") as f:
        json.dump({"model": "m", "hooks": {"PreToolUse": [{"matcher": "*", "hooks": [orca]}], "SessionStart": [{"hooks": [keep, orca]}]}}, f)
    flags = agent.claude_settings(home, st, cj)
    assert flags[2:4] == ["--setting-sources", "project,local"] and "--mcp-config" not in flags, flags
    copy = json.load(open(flags[flags.index("--settings") + 1]))
    assert copy["model"] == "m" and copy["hooks"]["SessionStart"][0]["hooks"] == [keep] and copy["hooks"]["PreToolUse"][0]["hooks"] == [], copy
    with open(os.path.join(home, "mcp.txt"), "w") as f:
        f.write("# needed\ncontext7\n")
    flags = agent.claude_settings(home, st, cj)
    assert json.load(open(flags[flags.index("--mcp-config") + 1])) == {"mcpServers": {"context7": {"command": "c7"}}}
    print("ok claude_settings")

# A message with a pasted image: Claude Code stores "[Image #1]" text + the image, then a meta record naming the file.
msgs = P["claude"].parse(write([
    {"type": "user", "uuid": "u", "timestamp": ts, "message": {"content": [
        {"type": "text", "text": "[Image #1]look here"}, {"type": "image", "source": {"type": "base64", "data": ""}}]}},
    {"type": "user", "uuid": "s", "parentUuid": "u", "isMeta": True, "timestamp": ts, "message": {"content": [
        {"type": "text", "text": "[Image: source: C:\\x\\shot.png]"}]}},
    {"type": "user", "uuid": "t", "timestamp": ts, "message": {"content": [{"type": "tool_result", "content": "ok"}]}}]))
assert [(m["text"], m.get("images")) for m in msgs] == [("look here", ["C:\\x\\shot.png"])], msgs
# Slash commands: the owner's and the bot folder's skills and commands, and an enabled plugin's as /plugin:name.
with tempfile.TemporaryDirectory() as top:
    def put(path, text):
        os.makedirs(os.path.dirname(os.path.join(top, path)), exist_ok=True)
        with open(os.path.join(top, path), "w", encoding="utf-8") as f:
            f.write(text)
    put("user/skills/demo/SKILL.md", "---\nname: demo\ndescription: >\n  Does a demo\n  in two lines\n---\nbody\n")
    put("user/skills/hidden/SKILL.md", "---\nname: hidden\nuser-invocable: false\n---\n")
    put("user/commands/hello.md", "Say hello\n")
    put("bot/.claude/skills/mine/SKILL.md", "---\ndescription: \"Bot's own\"\n---\n")
    put("plug/on/commands/go.md", "---\ndescription: Go\n---\n")
    put("plug/off/commands/no.md", "x\n")
    put("user/settings.json", json.dumps({"enabledPlugins": {"on@m": True, "off@m": False}}))
    put("user/plugins/installed_plugins.json", json.dumps({"plugins": {
        "on@m": [{"installPath": os.path.join(top, "plug", "on")}], "off@m": [{"installPath": os.path.join(top, "plug", "off")}]}}))
    got = P["claude"].commands(os.path.join(top, "bot"), os.path.join(top, "user"), builtins=[])
    assert {"compact", "clear"} <= {c["name"] for c in got}, got   # the stand-in built-in ones
    got = [c for c in got if c["name"] not in dict(P["claude"].BUILTIN)]
    assert got == [{"name": "demo", "about": "Does a demo in two lines"}, {"name": "hello", "about": ""},
                   {"name": "mine", "about": "Bot's own"}, {"name": "on:go", "about": "Go"}], got
    assert P["codex"].commands(top) == []
# A / command run in the session and what it printed, in both shapes Claude Code records them: the owner's message with its output.
msgs = P["claude"].parse(write([
    {"type": "user", "uuid": "c1", "timestamp": ts, "message": {"content": "<command-name>/model</command-name>\n <command-message>model</command-message>\n <command-args>opus</command-args>"}},
    {"type": "user", "uuid": "o1", "timestamp": ts, "message": {"content": "<local-command-stdout>Set model to `Opus`</local-command-stdout>"}},
    {"type": "system", "subtype": "local_command", "uuid": "c2", "timestamp": ts, "content": "<command-name>/remote-control</command-name>\n <command-message>remote-control</command-message>\n <command-args></command-args>"},
    {"type": "system", "subtype": "local_command", "uuid": "o2", "timestamp": ts, "content": "<local-command-stdout>Not available</local-command-stdout>"},
    {"type": "user", "uuid": "r1", "timestamp": ts, "message": {"content": "<command-name>/rename</command-name>\n <command-message>rename</command-message>\n <command-args>Topic</command-args>"}},
    {"type": "user", "uuid": "r2", "timestamp": ts, "message": {"content": "<local-command-stdout>Session renamed to: Topic</local-command-stdout>"}},
    {"type": "user", "uuid": "u3", "timestamp": ts, "message": {"content": "hello"}}]))
assert [(m["text"], m.get("output")) for m in msgs] == [("/model opus", "Set model to `Opus`"), ("/remote-control", "Not available"), ("hello", None)], msgs
# A ! shell command: the owner's message exactly as sent (the chat matches it to its "sending" bubble); what it printed stays out.
msgs = P["claude"].parse(write([
    {"type": "user", "uuid": "b1", "timestamp": ts, "message": {"content": "<bash-input> a && b</bash-input>"}},
    {"type": "user", "uuid": "b2", "timestamp": ts, "message": {"content": "<bash-stdout>https://login.example/x?a=1&amp;b=2</bash-stdout><bash-stderr></bash-stderr>"}},
    {"type": "user", "uuid": "b3", "timestamp": ts, "message": {"content": "<bash-input>ls</bash-input>"}}]))
assert [m["text"] for m in msgs] == ["! a && b", "!ls"], msgs

# Claude Code's own commands, read from its program text: hidden ones are left out, an alias is listed like its command,
# a computed description gives its usual text, and of two definitions the one with a description wins.
text = (b'x={type:"local",name:"compact",description:"Free up context",isEnabled:()=>!0},'
        b'y={type:"local",name:"heapdump",description:"Dump",isHidden:!0},'
        b'z={type:"local-jsx",name:"usage",aliases:["cost","stats"],description:"Show usage"},'
        b'r={type:"local-jsx",name:"remote-control",aliases:["rc"],get description(){return nc()?"Disconnect":"Control from your phone"},isEnabled:e},'
        b'm={type:"local-jsx",name:"model",get description(){return`Switch (${x})`}},n={type:"local",name:"model",description:"Set the model"}')
assert agent.builtin_commands(text) == [
    {"name": "compact", "about": "Free up context"}, {"name": "cost", "about": "Show usage"}, {"name": "model", "about": "Set the model"},
    {"name": "rc", "about": "Control from your phone"}, {"name": "remote-control", "about": "Control from your phone"},
    {"name": "stats", "about": "Show usage"}, {"name": "usage", "about": "Show usage"}], agent.builtin_commands(text)
# Agents the session started (subagents/): a running one with its latest tool call (Poll left out), a finished one without.
with tempfile.TemporaryDirectory() as top:
    session = os.path.join(top, "s1.jsonl")
    open(session, "w").close()
    os.makedirs(os.path.join(top, "s1", "subagents"))
    def sub(id_, meta, lines):
        with open(os.path.join(top, "s1", "subagents", f"agent-{id_}.meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f)
        with open(os.path.join(top, "s1", "subagents", f"agent-{id_}.jsonl"), "w", encoding="utf-8") as f:
            f.write("\n".join(json.dumps(x) for x in lines) + "\n")
    sub("a1", {"description": "조사 A", "agentType": "general-purpose"}, [
        {"type": "user", "timestamp": ts, "message": {"content": "go"}},
        {"type": "assistant", "timestamp": ts, "message": {"content": [{"type": "tool_use", "name": "Bash", "input": {"command": "aws glue get-job"}}]}},
        {"type": "assistant", "timestamp": ts, "message": {"content": [{"type": "tool_use", "name": "Poll", "input": {}}]}}])
    sub("a2", {"description": "조사 B", "agentType": "general-purpose", "finished": True}, [
        {"type": "user", "timestamp": "2026-11-25T10:00:05.000Z", "message": {"content": "go"}}])
    got = P["claude"].subagents(session)
    assert [(a["id"], a["title"], a["done"], a["at"], a["last"]) for a in got] == [
        ("a1", "조사 A", False, agent.iso_ms(ts), {"name": "Bash", "detail": "aws glue get-job"}),
        ("a2", "조사 B", True, agent.iso_ms(ts) + 5000, None)], got
    assert P["codex"].subagents(session) == []
# Claude gets the rules inlined as well: an @../RULES.md import (outside the bot folder) needs approval and was skipped.
with tempfile.TemporaryDirectory() as top:
    agent.HOME = top
    os.makedirs(os.path.join(top, "b1"))
    for name, text in (("RULES.md", "rule one"), ("b1/SOUL.md", "soul"), ("b1/MEMORY.md", "mem")):
        with open(os.path.join(top, name), "w", encoding="utf-8") as f:
            f.write(text)
    agent.write_persona(P["claude"], "b1")
    with open(os.path.join(top, "b1", "CLAUDE.md"), encoding="utf-8") as f:
        persona = f.read()
    assert all(s in persona for s in ("rule one", "soul", "mem")) and "@" not in persona, persona
# A picture sent while the agent works is only a queued_command with "[Image #1]" and inlinedImagePaths: kept, with its image.
msgs = P["claude"].parse(write([
    {"type": "attachment", "uuid": "q", "timestamp": ts, "attachment": {
        "type": "queued_command", "prompt": "[Image #1]", "commandMode": "prompt", "inlinedImagePaths": ["/x/a.png"]}}]))
assert [(m["text"], m.get("images")) for m in msgs] == [("", ["/x/a.png"])], msgs
print("ok queued image")
# activity (idle stop): the newest 1:1 conversation's time, and sub-agents that are not finished and were written to lately.
with tempfile.TemporaryDirectory() as top:
    import time
    fake = sqlite3.connect(":memory:")
    fake.row_factory = sqlite3.Row
    fake.executescript("create table bots (id text, model text, effort text, provider text);"
                       "create table room_members (bot text, session_id text);")
    claude = P["claude"]
    claude.folder = lambda home: top
    old, last = time.time() - 3600, time.time() - 2400
    for name, at in (("older", old), ("s1", last)):
        open(os.path.join(top, name + ".jsonl"), "w").close()
        os.utime(os.path.join(top, name + ".jsonl"), (at, at))
    os.makedirs(os.path.join(top, "s1", "subagents"))
    def worker(id_, meta, age):
        for suffix, body in ((".meta.json", json.dumps(meta)), (".jsonl", json.dumps({"type": "user", "timestamp": ts}) + "\n")):
            path = os.path.join(top, "s1", "subagents", f"agent-{id_}{suffix}")
            with open(path, "w") as f:
                f.write(body)
            os.utime(path, (time.time() - age, time.time() - age))
    worker("fin", {"finished": True}, 10)             # finished: not running
    worker("stale", {"description": "x"}, 20 * 60)    # no record for 20 minutes: not running
    got = agent.activity(fake, ["b1"])["b1"]
    assert got["agents"] == 0 and abs(got["at"] - last * 1000) < 2000, got
    worker("live", {"description": "x"}, 60)
    assert agent.activity(fake, ["b1"])["b1"]["agents"] == 1
    claude.folder = lambda home: os.path.join(top, "none")
    assert agent.activity(fake, ["b1"]) == {"b1": {"at": 0, "agents": 0}}
    print("ok activity")
print("all ok")
