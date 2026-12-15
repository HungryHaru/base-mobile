// 本物の GAS の入口を試す：node tests/live-gas.js（secrets/ の URL と合言葉を使う）
const fs = require("fs");
const { seal, open } = require("../crypto.js");
const URL_ = fs.readFileSync(__dirname + "/../secrets/gas-url.txt", "utf8").trim();
const KEY = fs.readFileSync(__dirname + "/../secrets/access-key.txt", "utf8").trim();
const PASS = fs.readFileSync(__dirname + "/../secrets/passphrase.txt", "utf8").trim();
const post = async (body) => {
  const r = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { raw: t.slice(0, 200), status: r.status }; }
};
(async () => {
  console.log("1 合言葉ちがい:", (await post({ key: "wrong-key", action: "get" })).error);
  const g = await post({ key: KEY, action: "get" });
  console.log("2 読む:", g.ok, Object.entries(g.boxes || {}).map(([k, v]) => k + "=rev" + v.rev).join(" "));
  const rev = g.boxes.habits.rev;
  const box = await seal({ test: "つながったか確かめる箱", at: new Date().toISOString() }, PASS);
  const w = await post({ key: KEY, action: "put", name: "habits", box, baseRev: rev });
  console.log("3 書く:", w.ok, "rev", w.rev, w.error || "");
  const back = (await post({ key: KEY, action: "get", names: ["habits"] })).boxes.habits;
  console.log("4 読み直して開ける:", JSON.stringify(await open(back.box, PASS)));
  console.log("5 平文は断る:", (await post({ key: KEY, action: "put", name: "habits", box: { test: 1 }, baseRev: back.rev })).error);
})().catch((e) => { console.error("失敗:", e.message); process.exit(1); });
