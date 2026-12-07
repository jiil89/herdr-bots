"""herdr-bot run(): returns when the program exits even if a grandchild keeps its output open, and stops at the timeout.
Run: python -I tests/test_run.py"""
import importlib.util
import os
import subprocess
import sys
import time
from importlib.machinery import SourceFileLoader

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
loader = SourceFileLoader("herdr_bot", os.path.join(ROOT, "runtime", "bin", "herdr-bot"))
hb = importlib.util.module_from_spec(importlib.util.spec_from_loader("herdr_bot", loader))
loader.exec_module(hb)
PY = sys.executable

# The program prints and exits at once; a grandchild it leaves behind holds the same stdout for 8 s (as hc.exe's did).
LEAVES_CHILD = [PY, "-c", f"import subprocess; subprocess.Popen([{PY!r}, '-c', 'import time; time.sleep(8)']); print('done')"]

start = time.time()
piped = subprocess.run(LEAVES_CHILD, capture_output=True, text=True)
assert time.time() - start > 6, "the old pipe reading should have waited for the grandchild"

start = time.time()
r = hb.run(LEAVES_CHILD)
assert time.time() - start < 4 and r.returncode == 0 and r.stdout.strip() == "done", (time.time() - start, r)
print("ok exits with the program, not with its pipe")

start = time.time()
r = hb.run([PY, "-c", "import time; time.sleep(20)"], timeout=1)
assert time.time() - start < 6 and r.returncode == 124 and "timed out" in r.stderr, (time.time() - start, r)
print("ok timeout")

r = hb.run([PY, "-c", "import sys; print(sys.stdin.read().upper())"], input="héllo")
assert r.returncode == 0 and r.stdout.strip() == "HÉLLO", r
print("ok input and text")
