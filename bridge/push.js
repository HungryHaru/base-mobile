// 橋渡し（片道）：claude.ai の DB の中身（JSON ファイル）を、暗号にして Google の入口に写す
// 使い方：node bridge/push.js <events.json> <money.json>
//   ファイルは ArtifactData で読んだ data をそのまま保存したもの。写し終わったら消してよい
const fs = require("fs");
const path = require("path");
const { seal } = require("../crypto.js");

const SECRETS = path.join(__dirname, "..", "secrets");
const read = (f) => fs.readFileSync(path.join(SECRETS, f), "utf8").trim();
const URL_ = process.env.BASE_GAS_URL || read("gas-url.txt");
const KEY = process.env.BASE_ACCESS_KEY || read("access-key.txt");
const PASS = process.env.BASE_PASSPHRASE || read("passphrase.txt");

// 写してよい項目だけを選ぶ（設計図 8 章。ほかの項目は外に出さない）
const PICK = {
  events: (d) => ({ items: d.items || [], updated: d.updated || "" }),
  money: (d) => ({ items: d.items || [], budget: d.budget, carBudget: d.carBudget, updated: d.updated || "" }),
};

async function post(body) {
  const r = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body) });
  return r.json();
}

async function push(name, data) {
  const now = await post({ key: KEY, action: "get", names: [name] });
  if (!now.ok) throw new Error(name + " を読めません：" + now.error);
  const cur = now.boxes[name];
  const box = await seal({ ...PICK[name](data), pushedAt: new Date().toISOString() }, PASS, cur.box && cur.box.salt);
  const w = await post({ key: KEY, action: "put", name, box, baseRev: cur.rev });
  if (!w.ok) throw new Error(name + " を書けません：" + w.error);
  return w.rev;
}

(async () => {
  const [eventsFile, moneyFile] = process.argv.slice(2);
  const load = (f) => {
    const d = JSON.parse(fs.readFileSync(f, "utf8"));
    return d.data && typeof d.data === "object" ? d.data : d;
  };
  if (eventsFile) console.log("events rev", await push("events", load(eventsFile)));
  if (moneyFile) console.log("money rev", await push("money", load(moneyFile)));
})().catch((e) => {
  console.error("失敗:", e.message);
  process.exit(1);
});
