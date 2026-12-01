"""botsd answers botsdb/botsagent calls in its own process and refuses a request without its token. Run: python -I tests/test_botsd.py"""
import json
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from importlib.machinery import SourceFileLoader
import importlib.util

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ["HOME"] = os.environ["USERPROFILE"] = tempfile.mkdtemp()   # botsdb opens ~/.herdr-bots/bots.db
os.makedirs(os.path.join(os.environ["HOME"], ".herdr-bots"))
loader = SourceFileLoader("botsd", os.path.join(ROOT, "runtime", "bin", "botsd"))
botsd = importlib.util.module_from_spec(importlib.util.spec_from_loader("botsd", loader))
loader.exec_module(botsd)

# A port of its own, so a running botsd does not matter.
server = botsd.http.server.HTTPServer(("127.0.0.1", 0), botsd.Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()


def post(body):
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/", data=json.dumps(body).encode(), method="POST")
    try:
        return json.loads(urllib.request.urlopen(req).read())
    except urllib.error.HTTPError as e:
        return e.code


r = post({"token": botsd.TOKEN, "script": "botsdb", "args": ["relay-snapshot"]})
assert r["code"] == 0 and json.loads(r["stdout"]) == {"rooms": [], "dms": {"queued": [], "sent": []}}, r
r = post({"token": botsd.TOKEN, "script": "botsagent", "args": ["watch-dirs"]})
assert r["code"] == 0 and json.loads(r["stdout"]) == [], r
assert post({"token": botsd.TOKEN, "script": "botsagent", "args": ["exec", "x"]})["code"] == 1
assert post({"token": "wrong", "script": "botsdb", "args": ["bots"]}) == 403
assert post({"token": botsd.TOKEN, "script": "herdr-bot", "args": []}) == 403
server.shutdown()
print("all ok")
