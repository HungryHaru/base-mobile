// スマホ版 秘密基地：データの暗号化（スマホのアプリと橋渡し役で同じものを使う）
// 合言葉から鍵を作り（PBKDF2-SHA256）、AES-GCM で鍵をかける。
// Google 側に置くのは { v, salt, iv, ct } だけ。合言葉と鍵は外に出さない。
(function (root) {
  "use strict";

  const VERSION = 1;
  // 合言葉から鍵を作る回数。多いほど総当たりに強い（OWASP 2023 の目安 60 万回）
  const PBKDF2_ROUNDS = 600000;
  const subtle = root.crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  // 同じ salt の鍵は作り直さない（鍵づくりは 1 回 0.5 秒ほどかかるため）
  const keyCache = new Map();

  function toB64(bytes) {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function fromB64(text) {
    const s = atob(text);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }

  function newSalt() {
    return toB64(root.crypto.getRandomValues(new Uint8Array(16)));
  }

  async function deriveKey(passphrase, saltB64) {
    const cacheKey = saltB64 + "\n" + passphrase;
    if (keyCache.has(cacheKey)) return keyCache.get(cacheKey);
    const base = await subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    const key = await subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: fromB64(saltB64), iterations: PBKDF2_ROUNDS },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    keyCache.set(cacheKey, key);
    return key;
  }

  // data（JSON にできるもの）に鍵をかける。salt を渡すと同じ鍵を使い回せる
  async function seal(data, passphrase, saltB64) {
    const salt = saltB64 || newSalt();
    const key = await deriveKey(passphrase, salt);
    const iv = root.crypto.getRandomValues(new Uint8Array(12)); // 毎回ちがう iv（同じ iv を使い回さない）
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(data)));
    return { v: VERSION, salt, iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
  }

  // 鍵を開ける。合言葉ちがい・中身の書きかえは、ここでエラーになる
  async function open(box, passphrase) {
    if (!box || box.v !== VERSION) throw new Error("暗号の形が違います");
    const key = await deriveKey(passphrase, box.salt);
    let plain;
    try {
      plain = await subtle.decrypt({ name: "AES-GCM", iv: fromB64(box.iv) }, key, fromB64(box.ct));
    } catch (e) {
      throw new Error("開けません（合言葉が違うか、中身が書きかえられています）");
    }
    return JSON.parse(dec.decode(plain));
  }

  const api = { seal, open, newSalt };
  root.BaseCrypto = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
