// スマホ版 秘密基地（段階 3：予定・今日の時間割・お金・習慣の書きこみ）
// データは Google の入口から「暗号の固まり」で受け取り、この iPhone の中で開く。
// 書くときも、この iPhone の中で暗号にしてから送る。
// 画面に文字を出すときは textContent だけを使う（HTML として入れない＝悪いコードを動かさない）。
"use strict";

const CFG_KEY = "bm.cfg";
const CACHE_KEY = "bm.boxes";   // 暗号のまま保存（電波がないときに使う）
const NAMES = ["events", "money", "habits"];
const APP_V = 5;   // index.html の ?v= と同じ数にする
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

const $ = (id) => document.getElementById(id);
let CFG = null;
let BOXES = {};   // 受け取った暗号の固まり（rev つき）
let DATA = {};    // 開いた中身

// ---- 設定（合言葉） ----

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY) || "null");
    return c && c.u && c.k && c.p ? c : null;
  } catch (e) {
    return null;
  }
}

// 設定コード＝ "BASE1:" ＋ base64（{u: 入口の URL, k: 入口の合言葉, p: 鍵の合言葉}）
function parseSetupCode(text) {
  const t = text.trim();
  if (!t.startsWith("BASE1:")) throw new Error("設定コードの形が違います");
  const c = JSON.parse(decodeURIComponent(escape(atob(t.slice(6)))));
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(c.u)) throw new Error("入口の URL が違います");
  if (typeof c.k !== "string" || c.k.length < 40 || typeof c.p !== "string" || c.p.length < 40) throw new Error("合言葉が短すぎます");
  return { u: c.u, k: c.k, p: c.p };
}

function showSetup() {
  $("app").hidden = true;
  $("setup").hidden = false;
  $("setup-save").onclick = () => {
    try {
      const cfg = parseSetupCode($("setup-code").value);
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
      $("setup-code").value = "";
      start(cfg);
    } catch (e) {
      $("setup-msg").textContent = e.message;
    }
  };
}

// ---- 入口とのやり取り ----

async function call(body) {
  const res = await fetch(CFG.u, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: CFG.k, ...body }),
  });
  const j = await res.json();
  if (!j.ok && j.error === "locked") throw new Error("合言葉の間違いが多く、1 時間お休み中です");
  return j;
}

async function fetchBoxes(names) {
  const j = await call({ action: "get", names });
  if (!j.ok) throw new Error("入口に断られました（" + j.error + "）");
  return j.boxes;
}

async function openBox(b) {
  return b && b.box ? BaseCrypto.open(b.box, CFG.p) : null;
}

// 新しい版が出ていたら、画面ごと読み直す（GitHub は画面を 10 分ほど取っておくので、別の URL にして取りに行く）
async function checkNewVersion() {
  try {
    const h = await (await fetch("index.html?t=" + Date.now(), { cache: "no-store" })).text();
    const m = h.match(/app\.js\?v=(\d+)/);
    if (m && Number(m[1]) > APP_V) {
      location.replace("./?v=" + m[1]);
      return true;
    }
  } catch (e) { /* 電波がないときはそのまま */ }
  return false;
}

async function load() {
  if (await checkNewVersion()) return;
  $("status").textContent = "読みこみ中…";
  let fromCache = false;
  try {
    BOXES = await fetchBoxes(NAMES);
    localStorage.setItem(CACHE_KEY, JSON.stringify(BOXES));
  } catch (e) {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) {
      $("status").textContent = "読みこめませんでした：" + e.message;
      return;
    }
    BOXES = JSON.parse(cached);
    fromCache = true;
  }
  try {
    for (const n of NAMES) DATA[n] = await openBox(BOXES[n]);
    renderAll();
    const pushed = (DATA.events && DATA.events.pushedAt) || "";
    $("status").textContent = fromCache ? "電波がないので、前に読んだ物を出しています" : "";
    $("sync-info").textContent =
      "読みこみ：" + formatTime(new Date()) + "\nPC から写した時刻：" + (pushed ? formatTime(new Date(pushed)) : "まだ");
  } catch (e) {
    $("status").textContent = e.message;
  }
}

function renderAll() {
  renderToday(DATA.events, DATA.habits);
  renderEvents(DATA.events);
  renderMoney(DATA.money);
  renderHabits(DATA.habits);
}

// 箱を書きかえる。ほかの人（橋渡し）と同時に書いたら、読み直してもう一度やる
async function updateBox(name, change, render) {
  for (let i = 0; i < 3; i++) {
    const cur = (await fetchBoxes([name]))[name];
    const data = (await openBox(cur)) || {};
    change(data);
    const box = await BaseCrypto.seal(data, CFG.p, cur.box && cur.box.salt);
    const w = await call({ action: "put", name, box, baseRev: cur.rev });
    if (w.ok) {
      BOXES[name] = { rev: w.rev, box };
      DATA[name] = data;
      localStorage.setItem(CACHE_KEY, JSON.stringify(BOXES));
      render(data);
      return;
    }
    if (w.error !== "conflict") throw new Error("書けませんでした（" + w.error + "）");
  }
  throw new Error("混み合っていて書けませんでした。少し待ってもう一度");
}
const updateMoney = (change) => updateBox("money", change, renderMoney);

// ---- 日付 ----

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parseYmd = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const formatTime = (d) => (d.getMonth() + 1) + "/" + d.getDate() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
const dayLabel = (s) => {
  const d = parseYmd(s);
  return (d.getMonth() + 1) + "/" + d.getDate() + "（" + WEEK[d.getDay()] + "）";
};
const toMin = (s) => {
  const [h, m] = String(s).split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
const fmtHM = (m) => Math.floor(m / 60) % 24 + ":" + pad(m % 60);

// 月曜はじまりの週の初日
function weekStart(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

// ---- 画面：要素づくり ----

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ---- 画面：今日の時間割 ----
// PC の秘密基地の時間割の「いつもの流れ」を簡単にしたもの。調子やチェックの状態は PC の方が正しい

const SCHED_DEF = { wake: "10:00", lunch: "12:00", dinner: "19:00", bed: "23:00" };

function todayBlocks(habits, todayEvents) {
  const S = { ...SCHED_DEF, ...((habits && habits.sched) || {}) };
  const w = new Date().getDay();
  const wake = toMin(S.wake);
  const fix = (m) => (m < wake ? m + 1440 : m);
  const lunch = fix(toMin(S.lunch)), dinner = fix(toMin(S.dinner)), bed = fix(toMin(S.bed));
  const B = [];
  const add = (s, e, kind, title) => { if (e > s) B.push({ s, e, kind, title }); };

  const pcE = wake + 20, lunchS = Math.max(lunch, pcE), lunchE = lunchS + 45, walkE = lunchE + 30;
  const meetE = w === 0 ? walkE + 15 : walkE, stockE = meetE + 20, rdE = stockE + 20;
  B.push({ s: wake, e: wake, kind: "fix", title: "起きる" });
  add(wake, pcE, "habit", "体重計・QR・薬・秘密基地を見る");
  add(pcE, lunchS, "free", "空き時間");
  add(lunchS, lunchE, "fix", "昼ごはん");
  add(lunchE, walkE, "habit", "散歩＋英語");
  if (w === 0) add(walkE, meetE, "habit", "作戦会議（15 分）");
  add(meetE, stockE, "habit", "株の講習（1 本まで）");
  add(stockE, rdE, "habit", "リーダブルコード（1 本まで）");
  add(rdE, dinner, "free", "空き時間");
  const pyE = dinner + 60 + 45, phE = pyE + 15, bookE = phE + 20, prep = bed - 30;
  add(dinner, dinner + 60, "fix", "夕飯・食器洗い");
  add(dinner + 60, pyE, "habit", "Python を読む（1 ファイルまで）");
  add(pyE, phE, "habit", "フレーズ拾い");
  add(phE, bookE, "habit", "読書（余裕があれば）");
  add(bookE, prep, "free", "空き時間");
  add(prep, bed, "fix", "寝る準備");
  B.push({ s: bed, e: bed, kind: "fix", title: "寝る" });

  // 時刻つきの予定を差しこむ（その時刻の行として目立たせる）
  for (const x of todayEvents) {
    if (!x.time) continue;
    const s = fix(toMin(x.time));
    B.push({ s, e: s, kind: "event", title: x.text });
  }
  B.sort((a, b) => a.s - b.s || (a.kind === "event" ? -1 : 1));
  return B;
}

function renderToday(events, habits) {
  const box = $("today");
  box.replaceChildren();
  const today = ymd(new Date());
  const todays = ((events && events.items) || []).filter((x) => !x.deleted && x.date === today);
  const B = todayBlocks(habits, todays);

  const d = new Date();
  let now = d.getHours() * 60 + d.getMinutes();
  if (now < B[0].s) now += 1440;
  const cur = B.find((b) => b.s <= now && now < b.e);

  box.append(el("h2", "day today", "今日 " + dayLabel(today) + " の時間割"));
  const ul = el("ul", "sched");
  for (const b of B) {
    const li = el("li", b.kind + (b === cur ? " now" : ""));
    li.append(el("span", "tm", b.kind === "fix" || b.kind === "event" ? fmtHM(b.s) : ""));
    const body = el("span", "bd");
    if (b === cur) body.append(el("span", "now-tag", "いま"));
    body.append(el("span", "", (b.kind === "event" ? "！ " : "") + b.title));
    if (b.kind === "free" && b.e > b.s) body.append(el("span", "dur", durText(b.e - b.s)));
    li.append(body);
    ul.append(li);
  }
  box.append(ul);
  // 時刻のない今日の予定
  const noTime = todays.filter((x) => !x.time);
  if (noTime.length) {
    box.append(el("div", "small", "時刻のない今日の予定"));
    for (const x of noTime) box.append(eventCard(x));
  }
}

function durText(m) {
  const r = Math.round(m / 30);
  return m >= 60 ? "約 " + Math.floor(r / 2) + " 時間" + (r % 2 ? "半" : "") : m + " 分";
}

// ---- 画面：これからの予定 ----

function renderEvents(events) {
  const box = $("tab-events-list");
  box.replaceChildren();
  const items = ((events && events.items) || []).filter((x) => !x.deleted);
  const today = ymd(new Date());
  const limit = new Date();
  limit.setDate(limit.getDate() + 14);
  // 今日の分は上の時間割に出しているので、明日から
  const soon = items.filter((x) => x.date > today && x.date <= ymd(limit)).sort(byDateTime);
  const later = items.filter((x) => x.date > ymd(limit)).sort(byDateTime);

  box.append(el("h2", "section", "これからの予定"));
  if (!soon.length) box.append(el("p", "empty", "2 週間のうちの予定はありません"));
  let lastDate = "";
  for (const x of soon) {
    if (x.date !== lastDate) {
      lastDate = x.date;
      box.append(el("h2", "day", dayLabel(x.date)));
    }
    box.append(eventCard(x));
  }
  if (later.length) {
    const d = el("details", "later");
    d.append(el("summary", "", "その先の予定（" + later.length + "）"));
    for (const x of later) {
      const c = eventCard(x);
      c.prepend(el("span", "date", dayLabel(x.date) + " "));
      d.append(c);
    }
    box.append(d);
  }
}

function byDateTime(a, b) {
  return (a.date + (a.time || "99:99")).localeCompare(b.date + (b.time || "99:99"));
}

function eventCard(x) {
  const card = el("div", "card");
  const head = el("div", "ev-head");
  if (x.time) head.append(el("span", "time", x.time));
  head.append(el("span", "ev-text", x.text || ""));
  card.append(head);
  if (Array.isArray(x.steps) && x.steps.length) {
    const d = el("details", "steps");
    d.append(el("summary", "", "やること " + x.steps.length + " つ"));
    const ul = el("ul");
    for (const s of x.steps) ul.append(el("li", "", s));
    d.append(ul);
    card.append(d);
  }
  return card;
}

// ---- 画面：お金 ----

function renderMoney(money) {
  const box = $("tab-money-view");
  box.replaceChildren();
  if (!money) {
    box.append(el("p", "empty", "まだ写されていません"));
    return;
  }
  const budget = Number(money.budget) || 15000;
  const carBudget = Number(money.carBudget) || 6000;
  const items = (money.items || []).filter((x) => !x.deleted);
  const now = new Date();
  const ws = ymd(weekStart(now));
  const month = ymd(now).slice(0, 7);

  // 週の目安に入れるのは、医療費・車の別枠でない物だけ
  const isNormal = (x) => !x.med && !x.car;
  const week = items.filter((x) => x.date >= ws);
  const used = week.filter(isNormal).reduce((s, x) => s + (Number(x.amt) || 0), 0);
  const left = budget - used;
  const rate = used / budget;

  const head = el("div", "card money-head");
  head.append(el("div", "label", "今週（" + dayLabel(ws) + "〜）"));
  head.append(el("div", left < 0 ? "big over" : "big", (left < 0 ? "こえた " : "あと ") + yen(Math.abs(left))));
  head.append(el("div", "sub", yen(used) + " / " + yen(budget)));
  const bar = el("div", "bar");
  const fill = el("div", rate >= 1 ? "fill red" : rate >= 0.8 ? "fill orange" : "fill");
  fill.style.width = Math.min(100, Math.round(rate * 100)) + "%";
  bar.append(fill);
  head.append(bar);
  box.append(head);

  // 今日つかってよい額＝（週の目安 − 昨日までの分）÷ 今週の残りの日数（今日を入れる）
  const todayY = ymd(now);
  const daysLeft = 7 - ((now.getDay() + 6) % 7);
  const usedBefore = week.filter((x) => isNormal(x) && x.date < todayY).reduce((s, x) => s + (Number(x.amt) || 0), 0);
  const usedToday = used - usedBefore;
  const perDay = Math.max(0, Math.floor((budget - usedBefore) / daysLeft));
  const todayLeft = perDay - usedToday;
  const td = el("div", "card money-today");
  td.append(el("div", "label", "今日つかってよい額（今週の残りを " + daysLeft + " 日で割った分）"));
  td.append(el("div", todayLeft < 0 ? "big over" : "big", (todayLeft < 0 ? "こえた " : "あと ") + yen(Math.abs(todayLeft))));
  td.append(el("div", "sub", "今日 " + yen(usedToday) + " / " + yen(perDay)));
  box.append(td);

  // 別枠（今月）
  const sumMonth = (f) => items.filter((x) => x.date.startsWith(month) && f(x)).reduce((s, x) => s + (Number(x.amt) || 0), 0);
  const extra = el("div", "card");
  extra.append(el("div", "row", "◆ 医療（別枠・今月）　" + yen(sumMonth((x) => x.med))));
  extra.append(el("div", "row", "◆ 車（別枠・今月）　" + yen(sumMonth((x) => x.car)) + " / " + yen(carBudget)));
  box.append(extra);

  // 今週の一覧（新しい順）。消すは 2 回押す
  box.append(el("h2", "day", "今週つかったもの"));
  if (!week.length) box.append(el("p", "empty", "まだありません"));
  for (const x of week.slice().sort((a, b) => b.date.localeCompare(a.date))) {
    const r = el("div", "card item");
    r.append(el("span", "date", dayLabel(x.date)));
    r.append(el("span", "memo", (x.med ? "［医］" : x.car ? "［車］" : "") + (x.memo || "")));
    r.append(el("span", "amt", yen(Number(x.amt) || 0)));
    const del = el("button", "del", "×");
    del.type = "button";
    del.setAttribute("aria-label", "消す");
    del.onclick = twoTap(del, "消す?", () => removeSpend(x.id));
    r.append(del);
    box.append(r);
  }

  // これまでの週（4 週）
  const past = el("details", "later");
  past.append(el("summary", "", "これまでの週"));
  for (let i = 1; i <= 4; i++) {
    const s = weekStart(now);
    s.setDate(s.getDate() - 7 * i);
    const e = new Date(s);
    e.setDate(e.getDate() + 7);
    const total = items
      .filter((x) => x.date >= ymd(s) && x.date < ymd(e) && isNormal(x))
      .reduce((t, x) => t + (Number(x.amt) || 0), 0);
    past.append(el("div", total > budget ? "row over" : "row", dayLabel(ymd(s)) + "〜　" + yen(total)));
  }
  box.append(past);
}

const yen = (n) => n.toLocaleString("ja-JP") + " 円";

// 1 回目で「本当に？」の文字に変わり、4 秒以内にもう 1 回押すと実行（このページでは確認の窓を使わない）
function twoTap(btn, armedText, action) {
  let armed = false;
  const orig = btn.textContent;
  return () => {
    if (!armed) {
      armed = true;
      btn.textContent = armedText;
      setTimeout(() => { armed = false; btn.textContent = orig; }, 4000);
      return;
    }
    action();
  };
}

function newId() {
  const r = crypto.getRandomValues(new Uint8Array(6));
  return "ph" + Date.now().toString(36) + Array.from(r, (b) => (b % 36).toString(36)).join("");
}

function setupMoneyForm() {
  $("mf-date").value = ymd(new Date());
  $("mf-save").onclick = async () => {
    const amt = Math.round(Number($("mf-amt").value));
    const memo = $("mf-memo").value.trim().slice(0, 100);
    const date = $("mf-date").value;
    const kind = document.querySelector("input[name=mf-kind]:checked").value;
    if (!(amt > 0 && amt < 1000000)) return msg("mf-msg", "金額を入れてください");
    if (!memo) return msg("mf-msg", "何に使ったかを入れてください");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return msg("mf-msg", "日付を入れてください");
    const item = { id: newId(), date, amt, memo, src: "phone", updatedAt: new Date().toISOString() };
    if (kind === "med") item.med = true;
    if (kind === "car") item.car = true;
    $("mf-save").disabled = true;
    msg("mf-msg", "保存中…");
    try {
      await updateMoney((d) => { d.items = d.items || []; d.items.push(item); });
      $("mf-amt").value = "";
      $("mf-memo").value = "";
      document.querySelector("input[name=mf-kind][value=none]").checked = true;
      msg("mf-msg", "足しました（PC の秘密基地には次の同期で入ります）");
    } catch (e) {
      msg("mf-msg", e.message);
    } finally {
      $("mf-save").disabled = false;
    }
  };
}

async function removeSpend(id) {
  try {
    await updateMoney((d) => {
      // すぐ消さずに「消した」印を残す（橋渡しが PC 側からも消すため）
      d.items = (d.items || []).map((x) => (x.id === id ? { id, deleted: true, updatedAt: new Date().toISOString() } : x));
    });
    msg("status", "消しました（PC の秘密基地からも次の同期で消えます）");
  } catch (e) {
    msg("status", e.message);
  }
}

function msg(id, text) {
  $(id).textContent = text;
}

// ---- 画面：習慣 ----
// 記録の形は PC の秘密基地と同じ（did＝やった物、lv＝床 1・中 2・大 3）。
// スマホで押した物は marks に入り、次の同期で PC の秘密基地に入る（それまでは marks を上に重ねて見せる）

const LV_NAME = ["", "床", "中", "大"];

// その日の記録に、まだ PC に入っていない印を重ねる
function dayView(habits, date) {
  const base = ((habits.days || {})[date]) || { did: [], lv: {} };
  const did = new Set(base.did || []);
  const lv = { ...(base.lv || {}) };
  const marks = ((habits.marks || {})[date]) || {};
  for (const [id, m] of Object.entries(marks)) {
    if (m.v > 0) { did.add(id); if (m.v <= 3) lv[id] = m.v; } else { did.delete(id); delete lv[id]; }
  }
  return { did, lv, pending: Object.keys(marks).length };
}

function renderHabits(habits) {
  const box = $("tab-habits");
  box.replaceChildren();
  const defs = (habits && habits.defs) || [];
  if (!defs.length) {
    box.append(el("p", "empty", "まだ写されていません（次の同期で出ます）"));
    return;
  }
  const today = ymd(new Date());
  const v = dayView(habits, today);
  const countable = defs.filter((d) => d.kind !== "chk");
  const done = countable.filter((d) => v.did.has(d.id)).length;

  box.append(el("h2", "day today", "今日 " + dayLabel(today) + "　できた " + done + " / " + countable.length));
  box.append(el("p", "small hb-hint", "床（いちばん小さい段階）だけで合格。同じ段階をもう一度押すと取り消し。"));

  // 朝の物（押すだけ）
  const morning = defs.filter((d) => d.kind === "chk");
  if (morning.length) {
    const c = el("div", "card hb-morning");
    c.append(el("div", "hb-name", "朝のくさり"));
    const row = el("div", "hb-chks");
    for (const d of morning) {
      const on = v.did.has(d.id);
      const b = el("button", "hb-chk" + (on ? " on" : ""), (on ? "✓ " : "") + d.name);
      b.type = "button";
      b.setAttribute("aria-pressed", String(on));
      b.onclick = () => setMark(d.id, on ? 0 : 1);
      row.append(b);
    }
    c.append(row);
    box.append(c);
  }

  // 段階のある習慣
  for (const d of defs.filter((x) => x.kind !== "chk")) {
    const on = v.did.has(d.id);
    const c = el("div", "card hb" + (on ? " done" : ""));
    const head = el("div", "hb-head");
    head.append(el("span", "hb-name", (on ? "★ " : "") + d.name));
    if (on && v.lv[d.id]) head.append(el("span", "hb-lv", LV_NAME[v.lv[d.id]]));
    c.append(head);
    if (d.when) c.append(el("div", "hb-when", "◆ " + d.when));
    if (d.kind === "view") {
      c.append(el("div", "small", on ? "今日は見ました（本数は PC で記録）" : "動画の本数で決まるので、PC で記録します"));
    } else {
      const seg = el("div", "hb-seg");
      d.lv.forEach((label, i) => {
        const n = i + 1;
        const sel = v.lv[d.id] === n || (on && !v.lv[d.id] && n === 1);
        const b = el("button", "lv" + n + (sel ? " on" : ""));
        b.type = "button";
        b.setAttribute("aria-pressed", String(sel));
        b.append(el("b", "", LV_NAME[n]), el("span", "", label));
        b.onclick = () => setMark(d.id, sel ? 0 : n);
        seg.append(b);
      });
      c.append(seg);
      if (d.alt) {
        const alt = el("details", "steps");
        alt.append(el("summary", "", "できない日は"), el("div", "small", d.alt + "（床として押してよい）"));
        c.append(alt);
      }
    }
    box.append(c);
  }

  // この 7 日（●＝やった）
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const x = new Date();
    x.setDate(x.getDate() - i);
    days.push(ymd(x));
  }
  box.append(el("h2", "day", "この 7 日の きろく"));
  const table = el("table", "hb-week");
  const tr0 = el("tr");
  tr0.append(el("th", "", ""));
  for (const ds of days) tr0.append(el("th", ds === today ? "today" : "", String(parseYmd(ds).getDate())));
  table.append(tr0);
  for (const d of defs) {
    const tr = el("tr");
    tr.append(el("td", "nm", d.name.replace(/（.*）$/, "")));
    let cnt = 0;
    for (const ds of days) {
      const has = dayView(habits, ds).did.has(d.id);
      if (has) cnt++;
      tr.append(el("td", has ? "dot on" : "dot", has ? "■" : "□"));
    }
    table.append(tr);
  }
  box.append(table);
  if (v.pending) box.append(el("p", "small", "スマホで押した " + v.pending + " つは、次の同期で PC の秘密基地に入ります"));
}

async function setMark(id, value) {
  const date = ymd(new Date());
  const def = ((DATA.habits && DATA.habits.defs) || []).find((d) => d.id === id);
  const name = def ? def.name.replace(/（.*）$/, "") : id;
  msg("status", "セーブ中…");
  try {
    await updateBox("habits", (d) => {
      d.marks = d.marks || {};
      d.marks[date] = d.marks[date] || {};
      d.marks[date][id] = { v: value, at: new Date().toISOString() };
    }, renderHabits);
    msg("status", value === 0 ? name + " を とりけした。"
      : def && def.kind === "chk" ? name + "：クリア！"
      : name + " の " + LV_NAME[value] + " を クリアした！");
    setTimeout(() => { if (/クリア|とりけし/.test($("status").textContent)) msg("status", ""); }, 4000);
  } catch (e) {
    msg("status", e.message);
  }
}

// ---- タブ ----

function setupTabs() {
  const names = { events: "予定", money: "お金", habits: "習慣", settings: "設定" };
  for (const b of document.querySelectorAll(".tabbar button")) {
    b.onclick = () => {
      for (const x of document.querySelectorAll(".tabbar button")) x.classList.toggle("on", x === b);
      for (const t of Object.keys(names)) $("tab-" + t).hidden = t !== b.dataset.tab;
      $("title").textContent = names[b.dataset.tab];
    };
  }
}

function setupForget() {
  $("forget").onclick = twoTap($("forget"), "もう一度押すと消えます", () => {
    localStorage.removeItem(CFG_KEY);
    localStorage.removeItem(CACHE_KEY);
    location.reload();
  });
}

function start(cfg) {
  CFG = cfg;
  $("setup").hidden = true;
  $("app").hidden = false;
  $("reload").onclick = () => load();
  load();
}

setupTabs();
setupForget();
setupMoneyForm();
const saved = loadCfg();
if (saved) start(saved);
else showSetup();
// 画面に戻ってきたら読み直す（時間割の「いま」も進める）
document.addEventListener("visibilitychange", () => {
  if (CFG && document.visibilityState === "visible") load();
});
