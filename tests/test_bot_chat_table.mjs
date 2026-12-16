// Tables in the bot-chat mod: splitTables takes them out of a message, cellPieces and cellText read a cell, columnWidths fits
// the columns, tsv copies a rectangle of cells. main.js imports the app's modules, so the functions are cut out of it.
// Run: node tests/test_bot_chat_table.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../mods/bot-chat/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const cut = (name) => { const at = src.indexOf(`function ${name}(`); return src.slice(at, src.indexOf("\n}\n", at) + 2); };
const line = (name) => { const at = src.indexOf(`const ${name} =`); return src.slice(at, src.indexOf("\n", at) + 1); };
const { splitTables, cellPieces, columnWidths, tsv } = new Function(`${line("TABLE_DELIM")}${line("NUMBER")}${
  ["cellsOf", "cellText", "cellPieces", "splitTables", "columnWidths", "tsv"].map(cut).join("")}return { splitTables, cellPieces, columnWidths, tsv };`)();

// A table between two paragraphs; one in fenced code stays text.
const md = "Intro\n\n| Name | Qty | Note |\n|---|---|:-:|\n| **bold** cell | 1,200 | [`C:\\a (x)`](<file:///C:/a%20(x)>) |\n| pipe\\|here | 3 |\n\nAfter\n```\n| a | b |\n|---|---|\n```";
const parts = splitTables(md);
assert.deepEqual(parts.map((p) => (p.table ? "table" : p.md)), ["Intro\n", "table", "\nAfter\n```\n| a | b |\n|---|---|\n```"]);
const { rows, align } = parts[1].table;
assert.deepEqual(rows, [["Name", "Qty", "Note"], ["**bold** cell", "1,200", "[`C:\\a (x)`](<file:///C:/a%20(x)>)"], ["pipe\\|here", "3", ""]]);
assert.deepEqual(align, ["left", "right", "center"]);   // Qty: no colon, all numbers
// No outer pipes; a mapper for each cell (linkPaths in replies); not a table when the delimiter row's cells do not match.
assert.deepEqual(splitTables("x | y\n--- | ---\na | 2", (s) => s.toUpperCase())[0].table.rows, [["X", "Y"], ["A", "2"]]);
assert.deepEqual(splitTables("a | b\n---\nc").map((p) => p.md), ["a | b\n---\nc"]);

// A cell's pieces: bold, code, a link (to open), a line break.
assert.deepEqual(cellPieces("**배** (신고)"), [{ text: "배", bold: true, code: false }, { text: " (신고)", bold: false, code: false }]);
assert.deepEqual(cellPieces(rows[1][2]), [{ text: "C:\\a (x)", url: "file:///C:/a%20(x)", code: true }]);
assert.deepEqual(cellPieces("a<br>b").map((p) => p.text ?? "br"), ["a", "br", "b"]);

// Widths: natural ones that fit are kept; else each column its least and the spare by how much more it wants.
assert.deepEqual(columnWidths([100, 51, 72], [60, 51, 72], 600), [100, 51, 72]);
assert.deepEqual(columnWidths([900, 51, 72], [120, 51, 72], 646), [523, 51, 72]);
assert.deepEqual(columnWidths([600, 300, 72], [100, 100, 72], 572).map(Math.round), [314, 186, 72]);
// Not even the least fit: the columns that wrap give way first (the number column keeps 60), else all alike.
assert.deepEqual(columnWidths([300, 60, 200], [150, 60, 50], 200), [105, 60, 35]);
assert.deepEqual(columnWidths([150, 50], [150, 50], 100), [75, 25]);

// Copying: the rectangle between two corners, either way round, without markup.
assert.equal(tsv(rows, [0, 0], [2, 2]), "Name\tQty\tNote\nbold cell\t1,200\tC:\\a (x)\npipe|here\t3\t");
assert.equal(tsv(rows, [2, 1], [1, 0]), "bold cell\t1,200\npipe|here\t3");
console.log("ok");
