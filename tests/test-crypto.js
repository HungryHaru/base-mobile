// 暗号の部品のテスト：node tests/test-crypto.js
const assert = require("assert");
const { seal, open } = require("../crypto.js");

(async () => {
  const pass = "テスト用の合言葉-0123456789-abcdefghij";
  const data = { items: [{ id: "a", date: "2026-12-16", text: "歯医者 14:30", amt: 1200 }] };

  // 1. かけた鍵を、同じ合言葉で開ける
  const box = await seal(data, pass);
  assert.deepStrictEqual(await open(box, pass), data);
  console.log("OK 1 開けた");

  // 2. Google に置く物に、元の文字が入っていない
  const stored = JSON.stringify(box);
  assert.ok(!stored.includes("歯医者") && !stored.includes("1200"));
  console.log("OK 2 中身は読めない文字だけ:", stored.slice(0, 60) + "…");

  // 3. 合言葉が違うと開けない
  await assert.rejects(open(box, pass + "x"));
  console.log("OK 3 合言葉ちがいは開けない");

  // 4. 1 文字でも書きかえられたら開けない
  const ct = Buffer.from(box.ct, "base64");
  ct[0] ^= 1;
  await assert.rejects(open({ ...box, ct: ct.toString("base64") }, pass));
  console.log("OK 4 書きかえは見つかる");

  // 5. 同じ salt を使い回しても、毎回ちがう暗号になる（iv が毎回ちがう）
  const box2 = await seal(data, pass, box.salt);
  assert.notStrictEqual(box2.ct, box.ct);
  assert.deepStrictEqual(await open(box2, pass), data);
  console.log("OK 5 同じ中身でも毎回ちがう暗号");

  console.log("全部合格");
})().catch((e) => {
  console.error("失敗:", e.message);
  process.exit(1);
});
