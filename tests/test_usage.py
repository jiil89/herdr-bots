"""botsdb usage: which processes count as Herdr, and a live reading. Run: python -I tests/test_usage.py"""
import importlib.util
import os
import sys
from importlib.machinery import SourceFileLoader

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
loader = SourceFileLoader("botsdb", os.path.join(ROOT, "runtime", "bin", "botsdb"))
db = importlib.util.module_from_spec(importlib.util.spec_from_loader("botsdb", loader))
loader.exec_module(db)

# 0 is its own parent (System Idle), 9 is a stranger, 7's parent is gone.
parents = {0: (0, "[System Process]"), 1: (0, "explorer.exe"), 2: (1, "C:\\x\\herdr-app.exe"), 3: (2, "herdr-core.exe"),
           4: (3, "OpenConsole.exe"), 5: (4, "claude.exe"), 6: (5, "node.exe"), 7: (999, "/usr/local/bin/herdr-core"),
           8: (7, "zsh"), 9: (1, "chrome.exe")}
assert db.herdr_tree(parents) == {2, 3, 4, 5, 6, 7, 8, os.getpid()}, db.herdr_tree(parents)
print("ok tree")

u = db.usage()
assert set(u) == {"cpu", "mem", "procs"} and u["cpu"] >= 0 and u["mem"] > 0 and u["procs"] >= 1, u
u2 = db.usage()   # second call measures since the first
assert u2["cpu"] >= 0, u2
print("ok live", u, u2)
