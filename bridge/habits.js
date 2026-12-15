// 習慣：PC の秘密基地 ⇄ スマホ
//   習慣の一覧 … PC の秘密基地のページ（boss-base.html）の HABITS から取り出す（作戦会議で変わっても、ここは直さなくてよい）
//   記録       … DB の habitlog/日付 と同じ形（did＝やった物の id、lv＝床 1・中 2・大 3）
//   スマホで押した物は marks に「日付 → id → {v, at}」で入る。v は段階（0＝取り消し）、朝の物は 1＝やった
// 調子（睡眠・体・頭・寝つき）や動画の記録は、体調の情報なのでスマホには送らない
"use strict";
const vm = require("vm");

// スマホの並び順（1 日の流れの順）。ここに無い習慣は最後に足す
const ORDER = ["weigh", "coke", "med", "walk", "english", "stock", "readable", "app", "python", "phrase", "books", "study"];
// 朝の物（段階なし・押すだけ）
const MORNING = ["WEIGH", "COKE", "MED"];
// 講座は動画の本数で決まるので、スマホでは見るだけ
const VIEW_ONLY = ["study"];

function extractDefs(html) {
  const m = html.match(/const HABITS = (\[[\s\S]*?\n\]);/);
  if (!m) throw new Error("boss-base.html に HABITS が見つかりません");
  const habits = vm.runInNewContext(m[1]);
  const defs = habits.map((h) => ({
    id: h.id,
    name: h.name + (h.sub ? "（" + h.sub + "）" : ""),
    when: h.when || "",
    lv: (h.lv || []).slice(0, 3),
    alt: h.alt || "",
    kind: VIEW_ONLY.includes(h.id) ? "view" : "lvl",
  }));
  for (const name of MORNING) {
    const mm = html.match(new RegExp("const " + name + " = (\\{.*\\});"));
    if (!mm) continue;
    const o = vm.runInNewContext("(" + mm[1] + ")");
    defs.push({ id: o.hs[0], name: o.text, when: o.when || "", lv: [], alt: "", kind: "chk" });
  }
  const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : 99);
  return defs.sort((a, b) => rank(a.id) - rank(b.id));
}

// 記録の 1 日ぶんに、スマホの印を当てる（PC の秘密基地の押し方と同じ動き）
// 朝の物（isChk）は段階を付けない
function applyMark(day, id, v, isChk) {
  const t = { ...day, did: [...(day.did || [])], lv: { ...(day.lv || {}) } };
  if (v > 0) {
    if (!t.did.includes(id)) t.did.push(id);
    if (!isChk) t.lv[id] = v;
  } else {
    t.did = t.did.filter((x) => x !== id);
    delete t.lv[id];
  }
  if (!Object.keys(t.lv).length) delete t.lv;
  return t;
}

// dbDays: { "2026-12-15": {date, did, lv, ...}, ... }（DB の habitlog）
// marks:  { "2026-12-15": { walk: {v:2, at:"..."}, ... } }（スマホの印）
// defs:   習慣の一覧（朝の物は lv を付けない）
// 返す物：changed＝DB に書く日だけ（中身まるごと）、days＝まぜたあとの全部
function applyMarks(dbDays, marks, defs) {
  const chk = new Set(defs.filter((d) => d.kind === "chk").map((d) => d.id));
  const ok = new Set(defs.filter((d) => d.kind !== "view").map((d) => d.id));
  const days = { ...dbDays };
  const changed = {};
  for (const date of Object.keys(marks || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    let t = days[date] || { date, did: [] };
    const before = JSON.stringify(t);
    for (const [id, mk] of Object.entries(marks[date] || {})) {
      if (!ok.has(id)) continue; // 知らない id・講座は無視
      const v = Math.max(0, Math.min(3, Math.round(Number(mk && mk.v) || 0)));
      t = applyMark(t, id, chk.has(id) ? Math.min(v, 1) : v, chk.has(id));
    }
    if (JSON.stringify(t) !== before) changed[date] = t;
    days[date] = t;
  }
  return { changed, days };
}

// スマホに送るのは、やった物と段階だけ（直近 14 日）
function slimDays(days, todayYmd, n = 14) {
  const from = new Date(todayYmd + "T00:00:00");
  from.setDate(from.getDate() - (n - 1));
  const fromY = from.toLocaleDateString("sv");
  const out = {};
  for (const [date, d] of Object.entries(days)) {
    if (date < fromY || date > todayYmd) continue;
    out[date] = { did: d.did || [], lv: d.lv || {} };
  }
  return out;
}

module.exports = { extractDefs, applyMarks, applyMark, slimDays, ORDER };
