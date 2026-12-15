// すぐの同期（5 分ごと）：スマホで押した・書いた物だけを拾う。Claude は使わない部分
//   node bridge/watch.js check          … Google をのぞいて、PC に入れる物（ops）を JSON で出す。無ければ {}
//   node bridge/watch.js ack ops.json   … PC に書けたあとで、Google の印を片づける（同じ時刻の印だけ）
// PC の秘密基地への書きこみは watch.py が Claude にたのむ（DB に書けるのは Claude だけなので）
"use strict";
const fs = require("fs");
const path = require("path");
const { seal, open } = require("../crypto.js");
const { applyMark } = require("./habits.js");

const SECRETS = path.join(__dirname, "..", "secrets");
const read = (f) => fs.readFileSync(path.join(SECRETS, f), "utf8").trim();
const URL_ = process.env.BASE_GAS_URL || read("gas-url.txt");
const KEY = process.env.BASE_ACCESS_KEY || read("access-key.txt");
const PASS = process.env.BASE_PASSPHRASE || read("passphrase.txt");

async function post(body) {
  const r = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ key: KEY, ...body }) });
  return r.json();
}
async function getBox(name) {
  const j = await post({ action: "get", names: [name] });
  if (!j.ok) throw new Error(name + " を読めません：" + j.error);
  const cur = j.boxes[name];
  return { cur, data: cur.box ? await open(cur.box, PASS) : {} };
}
async function putBox(name, data, cur) {
  const box = await seal(data, PASS, cur.box && cur.box.salt);
  return post({ action: "put", name, box, baseRev: cur.rev });
}

const isPendingAdd = (x) => x.src === "phone" && !x.sy && !x.deleted;

async function check() {
  const ops = {};
  const h = (await getBox("habits")).data;
  for (const [date, m] of Object.entries(h.marks || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    for (const [id, mk] of Object.entries(m || {})) {
      if (!/^[a-z]+$/.test(id)) continue;
      const def = (h.defs || []).find((d) => d.id === id);
      if (!def || def.kind === "view") continue;
      const v = Math.max(0, Math.min(def.kind === "chk" ? 1 : 3, Math.round(Number(mk.v) || 0)));
      ((ops.habits = ops.habits || {})[date] = ops.habits[date] || {})[id] = { v, chk: def.kind === "chk", at: mk.at };
    }
  }
  const mo = (await getBox("money")).data;
  const add = (mo.items || []).filter(isPendingAdd).map((x) => {
    const o = { id: x.id, date: x.date, amt: x.amt, memo: x.memo, src: "phone", updatedAt: x.updatedAt };
    if (x.med) o.med = true;
    if (x.car) o.car = true;
    return o;
  });
  const del = (mo.items || []).filter((x) => x.deleted).map((x) => ({ id: x.id, updatedAt: x.updatedAt }));
  if (add.length || del.length) ops.money = { add, del };
  return ops;
}

async function ack(ops) {
  if (ops.habits) {
    for (let i = 0; i < 3; i++) {
      const { cur, data } = await getBox("habits");
      data.days = data.days || {};
      for (const [date, m] of Object.entries(ops.habits)) {
        for (const [id, op] of Object.entries(m)) {
          const mk = data.marks && data.marks[date] && data.marks[date][id];
          if (!mk || mk.at !== op.at) continue; // あとで押し直した物は次の回に回す
          delete data.marks[date][id];
          const d = applyMark(data.days[date] || { did: [], lv: {} }, id, op.v, op.chk);
          data.days[date] = { did: d.did, lv: d.lv || {} };
        }
        if (data.marks && data.marks[date] && !Object.keys(data.marks[date]).length) delete data.marks[date];
      }
      const w = await putBox("habits", data, cur);
      if (w.ok) break;
      if (w.error !== "conflict" || i === 2) throw new Error("habits を片づけられません：" + w.error);
    }
  }
  if (ops.money) {
    const added = new Set(ops.money.add.map((x) => x.id));
    const gone = new Map(ops.money.del.map((x) => [x.id, x.updatedAt]));
    for (let i = 0; i < 3; i++) {
      const { cur, data } = await getBox("money");
      data.items = (data.items || [])
        .filter((x) => !(x.deleted && gone.get(x.id) === x.updatedAt))
        .map((x) => (added.has(x.id) && !x.deleted ? { ...x, sy: true } : x));
      const w = await putBox("money", data, cur);
      if (w.ok) break;
      if (w.error !== "conflict" || i === 2) throw new Error("money を片づけられません：" + w.error);
    }
  }
}

(async () => {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === "check") process.stdout.write(JSON.stringify(await check()));
  else if (cmd === "ack") { await ack(JSON.parse(fs.readFileSync(file, "utf8"))); console.log("ACK_OK"); }
  else throw new Error("check か ack");
})().catch((e) => { console.error("失敗:", e.message); process.exit(1); });
