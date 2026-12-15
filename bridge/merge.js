// 橋渡しの「まぜ方」：claude.ai の DB の一覧と、Google 側の一覧を 1 つにする
//
// Google 側の 1 件に付く印：
//   sy: true      … 橋渡しが一度 DB に入れた（＝同期ずみ）
//   deleted: true … スマホで消した
//   updatedAt     … スマホで足した・直した時刻
//
// きまり：
//   1. スマホで消した（deleted）→ DB からも消す
//   2. Google にだけある・同期まだ（sy なし）・スマホ生まれ（src: "phone"）→ DB に足す
//   3. Google にだけある・それ以外 → PC で消した → Google からも消す
//   4. 両方にある → updatedAt が新しい方（DB 側に updatedAt が無ければ、スマホで直した時だけスマホ側）
"use strict";

function mergeItems(dbItems, gItems) {
  const result = new Map();
  for (const x of dbItems || []) result.set(x.id, x);

  for (const g of gItems || []) {
    if (!g || !g.id) continue;
    const inDb = result.get(g.id);
    if (g.deleted) {
      result.delete(g.id);
      continue;
    }
    if (!inDb) {
      if (!g.sy && g.src === "phone") result.set(g.id, strip(g)); // 2
      continue; // 3（同期ずみなのに DB に無い＝PC で消した）
    }
    if (g.updatedAt && (!inDb.updatedAt || g.updatedAt > inDb.updatedAt)) result.set(g.id, strip(g)); // 4
  }

  const dbOut = [...result.values()].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const gOut = dbOut.map((x) => ({ ...x, sy: true }));
  return { dbOut, gOut };
}

// DB に入れる前に、Google 側だけの印を外す
function strip(g) {
  const { sy, deleted, ...rest } = g;
  return rest;
}

// 2 つの一覧が同じか（DB を書き直す必要があるか）
function sameItems(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

module.exports = { mergeItems, sameItems };
