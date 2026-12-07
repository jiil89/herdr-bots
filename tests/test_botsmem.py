"""The prompt hook tells a running bot what changed in RULES.md, SOUL.md and MEMORY.md. Run: python -I tests/test_botsmem.py"""
import io
import json
import os
import sqlite3
import sys
import tempfile
from importlib.machinery import SourceFileLoader
import importlib.util

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
loader = SourceFileLoader("botsmem", os.path.join(ROOT, "runtime", "bin", "botsmem"))
mem = importlib.util.module_from_spec(importlib.util.spec_from_loader("botsmem", loader))
loader.exec_module(mem)

home = tempfile.mkdtemp()
mem.HOME, mem.DB = home, os.path.join(home, "bots.db")
os.makedirs(os.path.join(home, "b1"))


def put(name, text):
    with open(os.path.join(home, "b1" if name != "RULES.md" else "", name), "w", encoding="utf-8") as f:
        f.write(text)


def transcript(name, description):
    """A named conversation with one script whose step name is description."""
    path = os.path.join(home, name)
    script = {"message": {"content": [{"type": "tool_use", "id": "t1", "name": "REPL", "input": {"description": description}}]}}
    with open(path, "w", encoding="utf-8") as f:
        for record in ({"type": "custom-title", "customTitle": "topic"}, script):
            f.write(json.dumps(record, separators=(",", ":")) + "\n")
    return path


titled = transcript("titled.jsonl", "코드 읽기")


def prompt(transcript=titled, text="hi"):
    event = {"cwd": os.path.join(home, "b1"), "session_id": "s1", "transcript_path": transcript, "prompt": text}
    sys.stdin, out = io.StringIO(json.dumps(event)), io.StringIO()
    sys.stdout, real = out, sys.stdout
    try:
        mem.hook_prompt(mem.connect())
    finally:
        sys.stdout = real
    return json.loads(out.getvalue())["hookSpecificOutput"]["additionalContext"] if out.getvalue() else ""


# A database from before RULES.md was tracked: the column is added and an old row is not reported as a change.
db = sqlite3.connect(mem.DB)
db.execute("create table bot_files_seen (bot text not null, session_id text not null, soul text, memory text, at text not null, primary key (bot, session_id))")
db.execute("insert into bot_files_seen values ('b1', 's1', 'soul', 'mem', 'x')")
db.commit(); db.close()
put("CLAUDE.md", ""); put("RULES.md", "rule one\n"); put("SOUL.md", "soul"); put("MEMORY.md", "mem")
assert prompt() == ""
put("RULES.md", "rule one\nrule two\n")
note = prompt()
assert "## RULES.md" in note and "+rule two" in note and "SOUL.md" not in note, note
assert prompt() == ""
put("MEMORY.md", "mem\n- new")
assert "+- new" in prompt()
# An unnamed 1:1 conversation is reminded to name itself; rooms, DMs and schedules are not.
assert "herdr-bot rename b1" in prompt(transcript=os.path.join(home, "missing.jsonl"))
assert "herdr-bot rename" not in prompt(transcript=None, text='<pasted_content id="1">\n[room: r · 1]\nhi</pasted_content>')
assert "herdr-bot rename" not in prompt(transcript=None, text="[schedule] daily")
# A session with no script yet, or whose step names are not in its owner's language, is reminded of step names.
assert "## Step names" in prompt(transcript=os.path.join(home, "missing.jsonl"))
english = transcript("english.jsonl", "Read code")
assert prompt(transcript=english) == "" and "## Step names" in prompt(transcript=english, text="코드 봐 줘")
print("ok hook_prompt")
