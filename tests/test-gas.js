// GAS の入口のテスト（Google のしくみをにせ物で置きかえて、PC で動かす）：node tests/test-gas.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { seal, open } = require("../crypto.js");

function makeGas() {
  const store = new Map();
  const props = {
    getProperty: (k) => (store.has(k) ? store.get(k) : null),
    setProperty: (k, v) => store.set(k, String(v)),
    setProperties: (o) => Object.entries(o).forEach(([k, v]) => store.set(k, String(v))),
    deleteProperty: (k) => store.delete(k),
  };
  const ctx = {
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (t) => ({ setMimeType: () => JSON.parse(t) }),
    },
    JSON, Date, Math, Number, String, Object, Array,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../gas/base-mobile.gs"), "utf8"), ctx);
  const call = (body) => ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return { store, call };
}

(async () => {
  const KEY = "k".repeat(20) + "0123456789abcdefghij-XYZ";
  const PASS = "鍵の合言葉-テスト-0123456789abcdef";
  const g = makeGas();

  // 1. 合言葉が設定されていない／違うと入れない
  assert.strictEqual(g.call({ key: KEY, action: "get" }).error, "denied");
  g.store.set("ACCESS_KEY", KEY);
  assert.strictEqual(g.call({ key: KEY + "x", action: "get" }).error, "denied");
  console.log("OK 1 合言葉ちがいは入れない");

  // 2. 空の箱は rev 0
  const r0 = g.call({ key: KEY, action: "get" });
  assert.ok(r0.ok && r0.boxes.events.rev === 0 && r0.boxes.events.box === null);
  console.log("OK 2 最初は空");

  // 3. 大きい箱（9KB をこえる）を分けて置いて、元どおりに戻せる
  const items = Array.from({ length: 200 }, (_, i) => ({ id: "e" + i, date: "2026-12-16", text: "予定の文 ".repeat(5) + i }));
  const box = await seal({ items }, PASS);
  const w = g.call({ key: KEY, action: "put", name: "events", box, baseRev: 0 });
  assert.ok(w.ok && w.rev === 1);
  const parts = JSON.parse(g.store.get("events.meta")).parts;
  assert.ok(parts > 1);
  const back = g.call({ key: KEY, action: "get", names: ["events"] }).boxes.events;
  assert.deepStrictEqual((await open(back.box, PASS)).items, items);
  console.log(`OK 3 大きい箱を ${parts} つに分けて置き、元に戻せた`);

  // 4. 古い番号での書きこみは断る（上書き事故よけ）
  const old = g.call({ key: KEY, action: "put", name: "events", box, baseRev: 0 });
  assert.strictEqual(old.error, "conflict");
  assert.strictEqual(old.rev, 1);
  console.log("OK 4 古い番号の書きこみは断る");

  // 5. 小さくなったら、余った古い分を消す
  const small = await seal({ items: [] }, PASS);
  assert.ok(g.call({ key: KEY, action: "put", name: "events", box: small, baseRev: 1 }).ok);
  assert.ok(!g.store.has("events.1"));
  console.log("OK 5 余った古い分は消えた");

  // 6. 平文（暗号でない物）・決めていない箱の名前は断る
  assert.strictEqual(g.call({ key: KEY, action: "put", name: "events", box: { items: [] }, baseRev: 2 }).error, "not_sealed");
  assert.strictEqual(g.call({ key: KEY, action: "put", name: "sleep", box: small, baseRev: 0 }).error, "bad_name");
  console.log("OK 6 平文と知らない箱は断る");

  // 7. Google 側の保存場所に、元の文字が残っていない
  const all = [...g.store.values()].join("");
  assert.ok(!all.includes("予定の文"));
  console.log("OK 7 保存場所には読めない文字だけ");

  // 8. 1 時間に 20 回をこえて間違えたら、正しい合言葉でも 1 時間入れない
  for (let i = 0; i < 21; i++) g.call({ key: "wrong", action: "get" });
  assert.strictEqual(g.call({ key: KEY, action: "get" }).error, "locked");
  console.log("OK 8 総当たりは閉め出す");

  console.log("全部合格");
})().catch((e) => {
  console.error("失敗:", e.message);
  process.exit(1);
});
