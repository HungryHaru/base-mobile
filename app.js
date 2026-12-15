// スマホ版 秘密基地（段階 1：予定とお金を見るだけ）
// データは Google の入口から「暗号の固まり」で受け取り、この iPhone の中で開く。
// 画面に文字を出すときは textContent だけを使う（HTML として入れない＝悪いコードを動かさない）。
"use strict";

const CFG_KEY = "bm.cfg";
const CACHE_KEY = "bm.boxes";   // 暗号のまま保存（電波がないときに使う）
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

const $ = (id) => document.getElementById(id);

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
  const json = decodeURIComponent(escape(atob(t.slice(6))));
  const c = JSON.parse(json);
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

// ---- 読みこみ ----

async function fetchBoxes(cfg) {
  const res = await fetch(cfg.u, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: cfg.k, action: "get", names: ["events", "money"] }),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(j.error === "locked" ? "合言葉の間違いが多く、1 時間お休み中です" : "入口に断られました（" + j.error + "）");
  return j.boxes;
}

async function openBoxes(boxes, pass) {
  const out = {};
  for (const name of Object.keys(boxes)) {
    out[name] = boxes[name].box ? await BaseCrypto.open(boxes[name].box, pass) : null;
  }
  return out;
}

async function load(cfg) {
  $("status").textContent = "読みこみ中…";
  let boxes;
  let fromCache = false;
  try {
    boxes = await fetchBoxes(cfg);
    localStorage.setItem(CACHE_KEY, JSON.stringify(boxes));
  } catch (e) {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) {
      $("status").textContent = "読みこめませんでした：" + e.message;
      return;
    }
    boxes = JSON.parse(cached);
    fromCache = true;
  }
  try {
    const data = await openBoxes(boxes, cfg.p);
    renderEvents(data.events);
    renderMoney(data.money);
    const pushed = (data.events && data.events.pushedAt) || "";
    $("status").textContent = fromCache ? "電波がないので、前に読んだ物を出しています" : "";
    $("sync-info").textContent =
      "読みこみ：" + formatTime(new Date()) + "\nGoogle に写した時刻：" + (pushed ? formatTime(new Date(pushed)) : "まだ");
  } catch (e) {
    $("status").textContent = e.message;
  }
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

// ---- 画面：予定 ----

function renderEvents(events) {
  const box = $("tab-events");
  box.replaceChildren();
  const items = ((events && events.items) || []).filter((x) => !x.deleted);
  const today = ymd(new Date());
  const limit = new Date();
  limit.setDate(limit.getDate() + 14);
  const soon = items.filter((x) => x.date >= today && x.date <= ymd(limit));
  const later = items.filter((x) => x.date > ymd(limit));
  soon.sort(byDateTime);
  later.sort(byDateTime);

  if (!soon.length) box.append(el("p", "empty", "2 週間のうちの予定はありません"));
  let lastDate = "";
  for (const x of soon) {
    if (x.date !== lastDate) {
      lastDate = x.date;
      box.append(el("h2", x.date === today ? "day today" : "day", (x.date === today ? "今日 " : "") + dayLabel(x.date)));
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
  const box = $("tab-money");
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

  // 今週の一覧（新しい順）
  box.append(el("h2", "day", "今週つかったもの"));
  if (!week.length) box.append(el("p", "empty", "まだありません"));
  for (const x of week.slice().sort((a, b) => b.date.localeCompare(a.date))) {
    const r = el("div", "card item");
    r.append(el("span", "date", dayLabel(x.date)));
    r.append(el("span", "memo", (x.med ? "🏥 " : x.car ? "🚗 " : "") + (x.memo || "")));
    r.append(el("span", "amt", yen(Number(x.amt) || 0)));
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

// 消すは 2 回押す（このページでは確認の窓を使わない）
function setupForget() {
  let armed = false;
  $("forget").onclick = () => {
    if (!armed) {
      armed = true;
      $("forget").textContent = "もう一度押すと消えます";
      setTimeout(() => { armed = false; $("forget").textContent = "この iPhone から合言葉を消す"; }, 4000);
      return;
    }
    localStorage.removeItem(CFG_KEY);
    localStorage.removeItem(CACHE_KEY);
    location.reload();
  };
}

function start(cfg) {
  $("setup").hidden = true;
  $("app").hidden = false;
  $("reload").onclick = () => load(cfg);
  load(cfg);
}

setupTabs();
setupForget();
const cfg = loadCfg();
if (cfg) start(cfg);
else showSetup();
// 画面に戻ってきたら読み直す
document.addEventListener("visibilitychange", () => {
  const c = loadCfg();
  if (c && document.visibilityState === "visible") load(c);
});
