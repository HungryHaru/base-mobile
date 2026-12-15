// 橋渡し：claude.ai の DB ⇄ Google の入口
//   予定 … PC → スマホの片道（写すだけ）
//   お金 … 両方向（スマホで足した・消した物を、PC 側にも入れる）
//   習慣 … 両方向（スマホで押した印を、PC 側の habitlog にも入れる）
//
// 使い方：
//   node bridge/sync.js --events ev.json --money mo.json --money-out mo-new.json \
//     --habits hb.json --habitlog hl.json --habitlog-out hl-new.json
//   *.json は ArtifactData で読んだ data をそのまま保存したもの（読み終わったら消す）
//   hl.json は habitlog の直近の日を { "日付": data, ... } にした物
//   --money-out に、DB に書きもどすお金の中身が出る。最後の行に MONEY_DB_CHANGED=true/false
//   --habitlog-out に、DB に書きもどす日（habitlog/日付 の中身）が出る。HABITLOG_CHANGED=日付,日付 または none
"use strict";
const fs = require("fs");
const path = require("path");
const { seal, open } = require("../crypto.js");
const { mergeItems, sameItems } = require("./merge.js");
const { extractDefs, applyMarks, slimDays } = require("./habits.js");
const BASE_HTML = process.env.BASE_HTML || path.join(__dirname, "..", "..", "secret-base", "boss-base.html");

const SECRETS = path.join(__dirname, "..", "secrets");
const read = (f) => fs.readFileSync(path.join(SECRETS, f), "utf8").trim();
const URL_ = process.env.BASE_GAS_URL || read("gas-url.txt");
const KEY = process.env.BASE_ACCESS_KEY || read("access-key.txt");
const PASS = process.env.BASE_PASSPHRASE || read("passphrase.txt");

// 写してよい項目だけを選ぶ。ここに無い項目（本の題名・やりたいこと・欲しい物など）は外に出さない
const PICK = {
  events: (d) => ({ items: d.items || [], updated: d.updated || "" }),
};

async function post(body) {
  const r = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) });
  return r.json();
}

async function getBox(name) {
  const j = await post({ key: KEY, action: "get", names: [name] });
  if (!j.ok) throw new Error(name + " を読めません：" + j.error);
  return j.boxes[name];
}

async function putBox(name, data, cur) {
  const box = await seal({ ...data, pushedAt: new Date().toISOString() }, PASS, cur.box && cur.box.salt);
  return post({ key: KEY, action: "put", name, box, baseRev: cur.rev });
}

async function pushOneWay(name, data) {
  const cur = await getBox(name);
  const w = await putBox(name, PICK[name](data), cur);
  if (!w.ok) throw new Error(name + " を書けません：" + w.error);
  console.log(name + " rev " + w.rev);
}

// お金：Google を読む → まぜる → Google に書く（スマホと同時に書いたら、やり直す）
async function syncMoney(db, outFile) {
  for (let i = 0; i < 3; i++) {
    const cur = await getBox("money");
    const g = cur.box ? await open(cur.box, PASS) : { items: [] };
    const { dbOut, gOut } = mergeItems(db.items || [], g.items || []);
    const w = await putBox("money", { items: gOut, budget: db.budget, carBudget: db.carBudget, updated: db.updated || "" }, cur);
    if (w.ok) {
      const changed = !sameItems(db.items || [], dbOut);
      fs.writeFileSync(outFile, JSON.stringify({ ...db, items: dbOut, updated: changed ? new Date().toISOString() : db.updated }));
      const added = dbOut.filter((x) => !(db.items || []).some((y) => y.id === x.id)).length;
      const removed = (db.items || []).filter((y) => !dbOut.some((x) => x.id === y.id)).length;
      console.log("money rev " + w.rev + "（スマホから 足す " + added + "・消す " + removed + "）");
      console.log("MONEY_DB_CHANGED=" + changed);
      return;
    }
    if (w.error !== "conflict") throw new Error("money を書けません：" + w.error);
  }
  throw new Error("money：混み合っていて書けませんでした");
}

// 習慣：Google を読む → スマホの印を PC の記録に当てる → 印を空にして Google に書く
async function syncHabits(state, log, outFile) {
  const defs = extractDefs(fs.readFileSync(BASE_HTML, "utf8"));
  const today = new Date().toLocaleDateString("sv");
  for (let i = 0; i < 3; i++) {
    const cur = await getBox("habits");
    const g = cur.box ? await open(cur.box, PASS) : {};
    const { changed, days } = applyMarks(log, g.marks || {}, defs);
    const data = { sched: state.sched || {}, focus: state.focus || "", defs, days: slimDays(days, today), marks: {} };
    const w = await putBox("habits", data, cur);
    if (w.ok) {
      fs.writeFileSync(outFile, JSON.stringify(changed));
      const dates = Object.keys(changed);
      console.log("habits rev " + w.rev + "（スマホの印を入れた日 " + dates.length + "）");
      console.log("HABITLOG_CHANGED=" + (dates.length ? dates.join(",") : "none"));
      return;
    }
    if (w.error !== "conflict") throw new Error("habits を書けません：" + w.error);
  }
  throw new Error("habits：混み合っていて書けませんでした");
}

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i += 2) o[a[i].replace(/^--/, "")] = a[i + 1];
  return o;
}

function load(f) {
  const d = JSON.parse(fs.readFileSync(f, "utf8"));
  return d.data && typeof d.data === "object" ? d.data : d;
}

(async () => {
  const o = args();
  if (o.events) await pushOneWay("events", load(o.events));
  if (o.habits) {
    if (!o.habitlog || !o["habitlog-out"]) throw new Error("--habitlog と --habitlog-out が要ります");
    await syncHabits(load(o.habits), JSON.parse(fs.readFileSync(o.habitlog, "utf8")), o["habitlog-out"]);
  }
  if (o.money) {
    if (!o["money-out"]) throw new Error("--money-out が要ります");
    await syncMoney(load(o.money), o["money-out"]);
  }
})().catch((e) => {
  console.error("失敗:", e.message);
  process.exit(1);
});
