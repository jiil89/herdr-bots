// Opens a file from a Files panel as a tab, like an editor's preview tab: a click shows it in the space's one preview tab
// (its name in italics in the tab bar), a double click or the view's Pin button keeps it as an ordinary tab, and a file
// already open in a tab of the space goes to that tab. Used by files-bots; the same file is copied into the installed
// files mod (mods may not import from another mod's folder). The file-view mod reads KEY.
import { spaces, panes, run, shared, setShared } from "herdr";

// { [view id]: { file, on, root, space, preview, at, tab?, pane?, dirty? } }; the view sets dirty (unsaved changes). A view's tab and pane are found once they appear:
// run() returns nothing, and a new pane can take a few seconds to show in panes().
export const KEY = "fileView.views";
export const views = () => shared(KEY) ?? {};
const save = (all) => setShared(KEY, all);
const base = (file) => file.split(/[\\/]/).pop();

// Views whose tab is still there, or that are still being opened.
function live() {
  const tabs = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id))), now = Date.now();
  return Object.fromEntries(Object.entries(views()).filter(([, v]) => (v.tab ? tabs.has(v.tab) : now - v.at < 20000)));
}

function name(v, file) {
  if (v.tab) run("tab.rename", { id: v.tab, name: base(file) });
  if (v.pane) run("pane.rename", { pane: v.pane, name: base(file) });
}

export function openFile(file, { on = null, root = null, pin = false }, cx) {
  const space = spaces().find((s) => s.active)?.id;
  if (!space) return;
  const all = live(), mine = Object.entries(all).filter(([, v]) => v.space === space);
  const [id, v] = mine.find(([, v]) => v.file === file && v.on === on) ?? mine.find(([, v]) => v.preview && !v.dirty) ?? [];
  if (id) {
    all[id] = { ...v, file, on, root, preview: v.preview && !pin };
    save(all);
    if (v.file !== file) name(v, file);
    if (v.tab) run("tab.select", { id: v.tab });
    return;
  }
  const fresh = `fv${Date.now().toString(36)}`;
  save({ ...all, [fresh]: { file, on, root, space, preview: !pin, at: Date.now() } });
  run("tab.new", { space, name: base(file), mod: "file-view", props: { id: fresh, file, on } });
  cx.spawn(async (cx) => {
    for (let i = 0; i < 60; i++) {
      await cx.sleep(250);
      const claimed = new Set(Object.values(views()).map((v) => v.pane));
      const tabs = new Set(spaces().find((s) => s.id === space)?.tabs.map((t) => t.id));
      const p = panes().find((p) => p.mod === "file-view" && tabs.has(p.tab) && !claimed.has(p.pane));
      const v = views()[fresh];
      if (!v) return;
      if (!p) continue;
      const found = { ...v, tab: p.tab, pane: p.pane };
      save({ ...views(), [fresh]: found });
      name(found, v.file);
      return;
    }
  });
}

// The folder a Files panel keeps showing while a file view has the focus (a mod pane has no folder of its own): the one
// the file was opened from. A view still being opened (its pane not in panes() yet) counts as the newest in its space.
export function viewRoot(focusedPane, pane, space) {
  if (!focusedPane || (pane && pane.mod !== "file-view")) return null;
  const all = Object.values(views());
  return (all.find((v) => v.pane === focusedPane) ?? all.filter((v) => !v.pane && v.space === space).sort((a, b) => a.at - b.at).pop())?.root ?? null;
}
