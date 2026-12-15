// Copying cells from a Markdown table in the bot-chat mod (tableCopy, on the source hardBreaks makes, as the view draws it).
// main.js imports the app's modules, so the two functions are cut out of it. Run: node tests/test_bot_chat_table.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../mods/bot-chat/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cut = (name) => { const at = src.indexOf(`function ${name}(`); return src.slice(at, src.indexOf("\n}\n", at) + 2); };
const { hardBreaks, tableCopy } = new Function(`${cut("hardBreaks")}${cut("tableCopy")}return { hardBreaks, tableCopy };`)();

// The selection from the first character of `from` to the last of `to`.
const copy = (md, from, to = from) => tableCopy(md, { start: md.indexOf(from), end: md.indexOf(to) + to.length });
const md = hardBreaks("Intro\n\n| Name | Path |\n|---|:-:|\n| **bold** cell | [`C:\\a (x)`](<file:///C:/a%20(x)>) |\n| pipe\\|here | last |\n\nAfter");
assert.ok(md.includes("| Name | Path |  \n"));   // the rows the view gets end in hardBreaks' two spaces

// Inside one cell: what is selected there, without markup.
assert.equal(copy(md, "bold"), "bold");
assert.equal(copy(md, "**bold** cell"), "bold cell");
assert.equal(copy(md, "pipe\\|here"), "pipe|here");
assert.equal(copy(md, "[`C:", ")>)"), "C:\\a (x)");
assert.equal(copy(md, "| Path", "Path"), "Path");   // a pipe goes with the cell after it
// Over several cells: the rectangle, rows on lines, cells split by tabs.
const all = "Name\tPath\nbold cell\tC:\\a (x)\npipe|here\tlast";
assert.equal(copy(md, "Name", "last"), all);
assert.equal(copy(md, "Path", "pipe"), all);   // right to left
assert.equal(copy(md, "Name", "Path"), "Name\tPath");
assert.equal(copy(md, "C:", "last"), "C:\\a (x)\nlast");
assert.equal(copy(md, "Name |", "Path |  \n"), "Name\tPath");   // to the end of the row
// Outside a table, or partly outside: null (the chat copies what TextView gives).
assert.equal(copy(md, "Intro"), null);
assert.equal(copy(md, "Intro", "Name"), null);
assert.equal(copy(md, "last", "After"), null);
assert.equal(tableCopy(md, undefined), null);
// A table without its outer pipes.
assert.equal(copy("x | y\n--- | ---\n1 | 2", "x", "2"), "x\ty\n1\t2");
console.log("ok");
