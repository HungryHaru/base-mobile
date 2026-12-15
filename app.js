// スマホ版 秘密基地（段階 2：予定・今日の時間割・お金の書きこみ）
// データは Google の入口から「暗号の固まり」で受け取り、この iPhone の中で開く。
// 書くときも、この iPhone の中で暗号にしてから送る。
// 画面に文字を出すときは textContent だけを使う（HTML として入れない＝悪いコードを動かさない）。
"use strict";

const CFG_KEY = "bm.cfg";
const CACHE_KEY = "bm.boxes";   // 暗号のまま保存（電波がないときに使う）
const NAMES = ["events", "money", "habits"];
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

async function load() {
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
}

// お金の箱を書きかえる。ほかの人（橋渡し）と同時に書いたら、読み直してもう一度やる
async function updateMoney(change) {
  for (let i = 0; i < 3; i++) {
    const cur = (await fetchBoxes(["money"])).money;
    const data = (await openBox(cur)) || { items: [] };
    change(data);
    const box = await BaseCrypto.seal(data, CFG.p, cur.box && cur.box.salt);
    const w = await call({ action: "put", name: "money", box, baseRev: cur.rev });
    if (w.ok) {
      BOXES.money = { rev: w.rev, box };
      DATA.money = data;
      localStorage.setItem(CACHE_KEY, JSON.stringify(BOXES));
      renderMoney(data);
      return;
    }
    if (w.error !== "conflict") throw new Error("書けませんでした（" + w.error + "）");
  }
  throw new Error("混み合っていて書けませんでした。少し待ってもう一度");
}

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
    body.append(el("span", "", (b.kind === "event" ? "📌 " : "") + b.title));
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

  // 別枠（今月）
  const sumMonth = (f) => items.filter((x) => x.date.startsWith(month) && f(x)).reduce((s, x) => s + (Number(x.amt) || 0), 0);
  const extra = el("div", "card");
  extra.append(el("div", "row", "🏥 医療（別枠・今月）　" + yen(sumMonth((x) => x.med))));
  extra.append(el("div", "row", "🚗 車（別枠・今月）　" + yen(sumMonth((x) => x.car)) + " / " + yen(carBudget)));
  box.append(extra);

  // 今週の一覧（新しい順）。消すは 2 回押す
  box.append(el("h2", "day", "今週つかったもの"));
  if (!week.length) box.append(el("p", "empty", "まだありません"));
  for (const x of week.slice().sort((a, b) => b.date.localeCompare(a.date))) {
    const r = el("div", "card item");
    r.append(el("span", "date", dayLabel(x.date)));
    r.append(el("span", "memo", (x.med ? "🏥 " : x.car ? "🚗 " : "") + (x.memo || "")));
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

// ---- タブ ----

function setupTabs() {
  const names = { events: "予定", money: "お金", settings: "設定" };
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
