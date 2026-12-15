// まぜ方のテスト：node tests/test-merge.js
const assert = require("assert");
const { mergeItems } = require("../bridge/merge.js");

const db = [
  { id: "a", date: "2026-12-14", amt: 500, memo: "パン" },
  { id: "b", date: "2026-12-15", amt: 1200, memo: "ラーメン" },
];

// 1. スマホで足した物（sy なし）は DB に入る。印は外れる
let r = mergeItems(db, [
  { id: "a", date: "2026-12-14", amt: 500, memo: "パン", sy: true },
  { id: "b", date: "2026-12-15", amt: 1200, memo: "ラーメン", sy: true },
  { id: "p1", date: "2026-12-16", amt: 300, memo: "綾鷹", updatedAt: "2026-12-16T10:00:00Z", src: "phone" },
]);
assert.strictEqual(r.dbOut.length, 3);
assert.ok(r.dbOut.find((x) => x.id === "p1" && !("sy" in x)));
assert.ok(r.gOut.every((x) => x.sy));
console.log("OK 1 スマホで足した物が DB に入る");

// 2. スマホで消した物は DB からも消える
r = mergeItems(db, [{ id: "b", deleted: true, updatedAt: "2026-12-16T10:00:00Z" }]);
assert.deepStrictEqual(r.dbOut.map((x) => x.id), ["a"]);
console.log("OK 2 スマホで消した物は DB からも消える");

// 3. PC で消した物（Google には同期ずみで残っている）は Google からも消える
r = mergeItems([db[0]], [{ ...db[0], sy: true }, { ...db[1], sy: true }]);
assert.deepStrictEqual(r.gOut.map((x) => x.id), ["a"]);
console.log("OK 3 PC で消した物は Google からも消える");

// 4. PC で足した物は Google に入る
r = mergeItems(db, [{ ...db[0], sy: true }]);
assert.deepStrictEqual(r.gOut.map((x) => x.id), ["a", "b"]);
console.log("OK 4 PC で足した物は Google に入る");

// 5. スマホで直した物（updatedAt あり）はスマホ側が勝つ。直していない物は DB 側
r = mergeItems(db, [
  { ...db[0], amt: 600, updatedAt: "2026-12-16T10:00:00Z", sy: true },
  { ...db[1], amt: 9999, sy: true },
]);
assert.strictEqual(r.dbOut.find((x) => x.id === "a").amt, 600);
assert.strictEqual(r.dbOut.find((x) => x.id === "b").amt, 1200);
console.log("OK 5 直した方が残る");

// 6. 何度まぜても同じ結果（2 回目で変わらない）
const once = mergeItems(db, [{ id: "p1", date: "2026-12-16", amt: 300, memo: "綾鷹", updatedAt: "2026-12-16T10:00:00Z", src: "phone" }]);
const twice = mergeItems(once.dbOut, once.gOut);
assert.deepStrictEqual(twice.dbOut, once.dbOut);
console.log("OK 6 くり返しても変わらない");

console.log("全部合格");
