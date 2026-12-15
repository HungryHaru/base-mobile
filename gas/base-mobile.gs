/**
 * スマホ版 秘密基地 — Google 側の入口（Google Apps Script 用）
 *
 * ここに置くのは「暗号の固まり」{ v, salt, iv, ct } だけ。中身はスマホと橋渡し役でしか開けない。
 * このスクリプトは鍵の合言葉を知らない（中身を読めない）。
 *
 * 使い方：このファイルの中身を Apps Script のエディタ（コード.gs）にまるごと貼り付ける。
 * スクリプト プロパティ（プロジェクトの設定 → スクリプト プロパティ）に 1 つ入れる：
 *   ACCESS_KEY … 入口の合言葉（アキが作る 40 文字以上のでたらめな文字）。鍵の合言葉とは別のもの
 *
 * 守り：
 *   - 合言葉は URL ではなく POST の本文で受け取る（履歴やログに残さない）
 *   - 合言葉の照合は、文字の一致の速さで中身がばれない比べ方にする
 *   - 合言葉の間違いが 1 時間に 20 回を超えたら、1 時間だれも入れない（総当たりよけ）
 *   - 使える箱の名前は決めた 4 つだけ
 *   - Google ドライブは使わない（このスクリプト専用の保存場所＝スクリプト プロパティだけ）
 */

const COLLECTIONS = ['events', 'money', 'stock', 'habits'];
const CHUNK = 8000;              // スクリプト プロパティは 1 つ 9KB まで → 8,000 文字ずつに分けて置く
const MAX_BOX = 300000;          // 1 つの箱の上限（30 万文字）。大きすぎる書きこみを断る
const MAX_FAILS_PER_HOUR = 20;

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }

  const props = PropertiesService.getScriptProperties();
  if (isLocked_(props)) return json_({ ok: false, error: 'locked' });
  if (!checkKey_(props, req.key)) {
    countFail_(props);
    return json_({ ok: false, error: 'denied' });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // 橋渡しとスマホが同時に書いても、片方ずつ順番に
  try {
    if (req.action === 'get') return json_(getBoxes_(props, req.names));
    if (req.action === 'put') return json_(putBox_(props, req.name, req.box, req.baseRev));
    return json_({ ok: false, error: 'unknown_action' });
  } finally {
    lock.releaseLock();
  }
}

// 箱をまとめて読む。返すのは { ok, boxes: { 名前: { rev, box } } }
function getBoxes_(props, names) {
  const list = Array.isArray(names) ? names : COLLECTIONS;
  const boxes = {};
  for (const name of list) {
    if (COLLECTIONS.indexOf(name) < 0) return { ok: false, error: 'bad_name' };
    boxes[name] = readBox_(props, name);
  }
  return { ok: true, boxes: boxes };
}

// 箱を書く。baseRev が今の番号と違えば書かない（あとから来た古いデータで上書きしないため）
function putBox_(props, name, box, baseRev) {
  if (COLLECTIONS.indexOf(name) < 0) return { ok: false, error: 'bad_name' };
  if (!isSealedBox_(box)) return { ok: false, error: 'not_sealed' };
  const text = JSON.stringify(box);
  if (text.length > MAX_BOX) return { ok: false, error: 'too_large' };

  const now = readBox_(props, name);
  if (baseRev !== now.rev) return { ok: false, error: 'conflict', rev: now.rev };

  const rev = now.rev + 1;
  const parts = [];
  for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));

  const values = {};
  parts.forEach(function (p, i) { values[name + '.' + i] = p; });
  values[name + '.meta'] = JSON.stringify({ rev: rev, parts: parts.length, at: new Date().toISOString() });
  props.setProperties(values);
  // 前より短くなったときに、余った古い分を消す
  for (let i = parts.length; i < now.parts; i++) props.deleteProperty(name + '.' + i);
  return { ok: true, rev: rev };
}

function readBox_(props, name) {
  const meta = JSON.parse(props.getProperty(name + '.meta') || '{"rev":0,"parts":0}');
  if (!meta.parts) return { rev: meta.rev, parts: 0, box: null };
  let text = '';
  for (let i = 0; i < meta.parts; i++) text += props.getProperty(name + '.' + i) || '';
  return { rev: meta.rev, parts: meta.parts, box: JSON.parse(text) };
}

// 暗号の固まりの形をしているか（中身が平文のまま送られてきたら断る）
function isSealedBox_(box) {
  if (!box || typeof box !== 'object') return false;
  const keys = Object.keys(box).sort().join(',');
  return keys === 'ct,iv,salt,v' && box.v === 1 &&
    typeof box.ct === 'string' && typeof box.iv === 'string' && typeof box.salt === 'string';
}

function checkKey_(props, given) {
  const real = props.getProperty('ACCESS_KEY');
  if (!real || real.length < 40 || typeof given !== 'string') return false;
  // 長さが違っても、同じだけ比べてから答える
  let diff = real.length ^ given.length;
  for (let i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ (given.charCodeAt(i) || 0);
  return diff === 0;
}

function isLocked_(props) {
  const until = Number(props.getProperty('lock.until') || 0);
  return Date.now() < until;
}

function countFail_(props) {
  const hour = Math.floor(Date.now() / 3600000);
  const rec = JSON.parse(props.getProperty('fail') || '{"hour":0,"n":0}');
  const n = rec.hour === hour ? rec.n + 1 : 1;
  props.setProperty('fail', JSON.stringify({ hour: hour, n: n }));
  if (n > MAX_FAILS_PER_HOUR) props.setProperty('lock.until', String(Date.now() + 3600000));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
