// CSV/TSV splitting for the file-view mod. Run: node tests/test_file_view_csv.mjs
import assert from "node:assert/strict";
import { parseDelimited } from "../mods/file-view/csv.js";

assert.deepEqual(parseDelimited('\ufeffa,b\r\n1,"x, y"\n2,"say ""hi""\nnext"\n', ","),
  [["a", "b"], ["1", "x, y"], ["2", 'say "hi"\nnext']]);
assert.deepEqual(parseDelimited("a\tb\n1\t\n", "\t"), [["a", "b"], ["1", ""]]);
assert.deepEqual(parseDelimited("a,b", ","), [["a", "b"]]);
console.log("ok");
