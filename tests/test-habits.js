// 習慣の橋渡し（一覧の取り出し・印の当て方）のテスト
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { extractDefs, applyMarks, slimDays } = require("../bridge/habits.js");

let n = 0;
const t = (name, f) => { f(); n++; console.log("ok -", name); };

const html = fs.readFileSync(path.join(__dirname, "..", "..", "secret-base", "boss-base.html"), "utf8");
const defs = extractDefs(html);

t("PC のページから習慣の一覧が取れる（朝の物も）", () => {
  const ids = defs.map((d) => d.id);
  for (const id of ["walk", "stock", "python", "weigh", "med"]) assert(ids.includes(id), id);
  assert.strictEqual(defs.find((d) => d.id === "walk").lv.length, 3);
  assert.strictEqual(defs.find((d) => d.id === "med").kind, "chk");
  assert.strictEqual(defs.find((d) => d.id === "study").kind, "view");
  assert.strictEqual(ids[0], "weigh");
  // 一覧に note（作戦会議の話など）は入れない
  assert(!defs.some((d) => "note" in d));
});

t("段階を押すと did と lv に入る・調子は残る", () => {
  const db = { "2026-12-15": { date: "2026-12-15", did: ["walk"], lv: { walk: 1 }, sleep: 1 } };
  const { changed } = applyMarks(db, { "2026-12-15": { stock: { v: 2 }, walk: { v: 3 } } }, defs);
  const d = changed["2026-12-15"];
  assert.deepStrictEqual(d.did, ["walk", "stock"]);
  assert.deepStrictEqual(d.lv, { walk: 3, stock: 2 });
  assert.strictEqual(d.sleep, 1);
});

t("0 で取り消し", () => {
  const db = { "2026-12-15": { date: "2026-12-15", did: ["walk", "med"], lv: { walk: 1 } } };
  const { changed } = applyMarks(db, { "2026-12-15": { walk: { v: 0 }, med: { v: 0 } } }, defs);
  assert.deepStrictEqual(changed["2026-12-15"], { date: "2026-12-15", did: [] });
});

t("朝の物は段階なし・記録のない日は新しく作る", () => {
  const { changed } = applyMarks({}, { "2026-12-16": { med: { v: 1 }, weigh: { v: 3 } } }, defs);
  assert.deepStrictEqual(changed["2026-12-16"], { date: "2026-12-16", did: ["med", "weigh"] });
});

t("講座・知らない id・変な日付は無視、変化なしは書かない", () => {
  const db = { "2026-12-15": { date: "2026-12-15", did: ["walk"], lv: { walk: 2 } } };
  const { changed } = applyMarks(db, { "2026-12-15": { study: { v: 1 }, hack: { v: 1 }, walk: { v: 2 } }, "x/../y": { walk: { v: 1 } } }, defs);
  assert.deepStrictEqual(changed, {});
});

t("スマホに送るのは直近 14 日の did と lv だけ", () => {
  const days = { "2026-12-15": { date: "2026-12-15", did: ["walk"], lv: { walk: 2 }, sleep: 0, head: 1, onset: 0, vids: ["j1"] }, "2026-11-01": { did: ["walk"] } };
  assert.deepStrictEqual(slimDays(days, "2026-12-15"), { "2026-12-15": { did: ["walk"], lv: { walk: 2 } } });
});

console.log(n + " 件 OK");
