#!/usr/bin/env node
"use strict";

/**
 * AM Finder Preset Scraper
 * Creator: DhilzzKZ - t.me/DhilzzKZ
 * Base: https://amfinder.web.id
 * Saluran: https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y
 * Note: Boleh dimodifikasi & di-share lagi, tapi jangan ilangin header creator sama ch-nya.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const BASE = "https://amfinder.web.id";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const CREDIT = {
  creator: "DhilzzKZ - t.me/DhilzzKZ",
  saluran: "https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y"
};

// Challenge endpoint yang pernah terlihat (seed) + auto-discovery kalau salah
const KNOWN_CHALLENGES = ["/api/v/2b51359f", "/api/v/9c72e41f", "/api/v/29936b7f"];
const HANDSHAKE_TIMEOUT = 15000;
const SSE_MAX_MS = 150000;
const HTTP_RETRY_MAX = 3;
const TOP_DEFAULT = 5;
const DELAY_DEFAULT = 1500;

let QUIET = false;
let challengeCache = [];

/* ---------------------------------------------------------------- utils */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clampN = (v) => Math.max(1, Math.min(10000, Math.floor(Number(v) || 1)));

function log() {
  const s = Array.prototype.join.call(arguments, " ");
  if (!QUIET) process.stderr.write(s + "\n");
}
function prog(s) {
  if (!QUIET) process.stderr.write("\r" + s);
}
function fail(msg) {
  process.stderr.write("[X] " + msg + "\n");
  process.exitCode = 1;
}

class ApiError extends Error {
  constructor(msg, { status, retryable } = {}) {
    super(msg);
    this.name = "ApiError";
    this.status = status;
    this.retryable = Boolean(retryable);
  }
}

const RETRY_RE = /coba lagi|try again|429|terlalu banyak|too many|timed out|timeout|server|sebentar/i;
function retryableMsg(msg) {
  return RETRY_RE.test(String(msg || ""));
}

/* ---------------------------------------------------------- device id */

function deviceFile() {
  // coba __dirname dulu, fallback ke tmpdir kalau gak writable
  try {
    return path.join(__dirname, ".amfinder-device");
  } catch (_) {
    return path.join(require("os").tmpdir(), ".amfinder-device");
  }
}
function readDevice() {
  try {
    const v = fs.readFileSync(deviceFile(), "utf8").trim();
    if (v.length >= 8) return v;
  } catch (_) {}
  return null;
}
function saveDevice(v) {
  try {
    fs.writeFileSync(deviceFile(), v, "utf8");
  } catch (_) {}
}
function newDevice() {
  const v = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
  saveDevice(v);
  return v;
}

/* ------------------------------------------------------------ handshake */

async function postJson(challengePath, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HANDSHAKE_TIMEOUT);
  try {
    const res = await fetch(BASE + challengePath, {
      method: "POST",
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Origin": BASE,
        "Referer": BASE + "/"
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store"
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { json = { ok: false, error: "respons bukan JSON" }; }
    json._status = res.status;
    return json;
  } catch (e) {
    throw new ApiError("handshake HTTP error: " + (e.code || e.message), {
      status: 0,
      retryable: true
    });
  } finally {
    clearTimeout(timer);
  }
}

// PoW: rantai HMAC-SHA256. msg0 = "cid|did|ts"; tiap round msg = HMAC(saltHex, msg)
function makeProof(saltHex, cid, did, ts, rounds) {
  const n = clampN(rounds);
  const key = Buffer.from(String(saltHex).match(/.{2}/g).map((b) => parseInt(b, 16)));
  let msg = Buffer.from(cid + "|" + did + "|" + ts);
  for (let i = 0; i < n; i++) msg = crypto.createHmac("sha256", key).update(msg).digest();
  return msg.toString("hex");
}

async function handshakeOnce(challengePath) {
  const did = readDevice() || newDevice();
  const j1 = await postJson(challengePath, { did });
  if (j1._status !== 200 || j1.ok !== true || !j1.cid) {
    throw new ApiError(j1.error || "handshake gagal (HTTP " + j1._status + ")", {
      status: j1._status,
      retryable: j1._status === 403 || j1._status === 429 || j1._status >= 500
    });
  }
  const proof = makeProof(j1.salt, j1.cid, did, j1.ts, j1.rounds);
  const j2 = await postJson(challengePath, {
    cid: j1.cid,
    did,
    ts: j1.ts,
    proof,
    score: 0,
    reasons: []
  });
  if (j2._status !== 200 || j2.ok !== true || !j2.token) {
    throw new ApiError(j2.error || "handshake gagal (HTTP " + j2._status + ")", {
      status: j2._status,
      retryable: j2._status === 403 || j2._status === 429 || j2._status >= 500
    });
  }
  return j2.token;
}

// Auto-discovery challenge endpoint dari chunk JS halaman (kalau seed basi)
async function discoverChallenges() {
  const found = new Set(KNOWN_CHALLENGES);
  try {
    const res = await fetch(BASE + "/", {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(12000)
    });
    const html = await res.text();
    const chunks = (html.match(/\/_next\/static\/chunks\/[^"']+\.js/g) || []).slice(0, 12);
    await Promise.all(
      chunks.map(async (c) => {
        try {
          const r = await fetch(BASE + c, {
            headers: { "User-Agent": UA },
            signal: AbortSignal.timeout(12000)
          });
          const src = await r.text();
          (src.match(/\/api\/v\/[0-9a-f]{8}/g) || []).forEach((x) => found.add(x));
        } catch (_) {}
      })
    );
  } catch (_) {}
  return Array.from(found);
}

async function getHandshakeToken() {
  // Strategi BOUNDED: tiap challenge dicoba sekali dengan backoff pendek,
  // lalu discovery sekali. Tidak ada nesting 4-pass yang bikin "bot-check berulang-ulang".
  let list = challengeCache.length ? challengeCache.slice() : KNOWN_CHALLENGES.slice();
  let lastErr = null;
  const tried = new Set();

  const tryOne = async (cpath) => {
    if (tried.has(cpath)) return false;
    tried.add(cpath);
    try {
      log("[-] bot-check (" + cpath + ")...");
      const token = await handshakeOnce(cpath);
      challengeCache = [cpath]; // ingat endpoint yang works buat nanti
      return token;
    } catch (e) {
      lastErr = e;
      const st = e && e.status;
      log("    ↳ gagal: " + (e.message || st));
      if (st === 403) { newDevice(); await sleep(1500); }       // device baru, jeda singkat
      else if (st === 429) { await sleep(3000); }               // rate limit, jeda稍
      else if (st >= 500 || st === 0) { await sleep(1500); }    // server/network
      else { await sleep(800); }
      return false;
    }
  };

  // Pass 1: coba tiap seed challenge sekali
  for (const cpath of list) {
    const r = await tryOne(cpath);
    if (r) return r;
  }

  // Pass 2: discovery sekali kalau semua seed gagal
  log("[i] seed gagal — discovery challenge endpoint dari chunk JS...");
  try {
    const discovered = await discoverChallenges();
    for (const cpath of discovered) {
      const r = await tryOne(cpath);
      if (r) return r;
    }
  } catch (_) {}

  throw lastErr || new ApiError("handshake gagal (semua endpoint dicoba)", {});
}

/* --------------------------------------------------- streaming SSE read */

function parseSseBlock(block) {
  let ev = "message";
  const datas = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) ev = line.slice(6).trim() || "message";
    else if (line.startsWith("data:")) datas.push(line.slice(5).trim());
  }
  return datas.length ? { event: ev, data: datas.join("\n") } : null;
}

async function sseRun(ssePath) {
  const acc = { logs: [], candidates: null, result: null, error: null };
  const controller = new AbortController();
  const killer = setTimeout(() => controller.abort(), SSE_MAX_MS + 5000);
  try {
    const res = await fetch(BASE + ssePath, {
      headers: {
        "User-Agent": UA,
        "Accept": "text/event-stream",
        "Cache-Control": "no-cache",
        "Origin": BASE,
        "Referer": BASE + "/"
      },
      signal: controller.signal,
      cache: "no-store"
    });

    if (res.status !== 200) {
      const txt = await res.text();
      let msg = "HTTP " + res.status;
      try { const j = JSON.parse(txt); msg = j.error || msg; } catch (_) {}
      acc.error = { message: msg };
      return acc;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const started = Date.now();

    while (Date.now() - started < SSE_MAX_MS) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const e = parseSseBlock(block);
        if (!e) continue;
        if (e.event === "log") {
          acc.logs.push(e.data);
          prog("   · " + String(e.data).slice(0, 160));
        } else if (e.event === "candidates") {
          try { acc.candidates = JSON.parse(e.data); } catch (_) { acc.candidates = null; }
        } else if (e.event === "result") {
          try { acc.result = JSON.parse(e.data); } catch (_) { acc.result = null; }
          try { reader.cancel(); } catch (_) {}
          return acc;
        } else if (e.event === "error") {
          let msg = "terjadi kesalahan dari server";
          try { msg = JSON.parse(e.data).message || msg; } catch (_) { msg = e.data || msg; }
          acc.error = { message: msg };
          try { reader.cancel(); } catch (_) {}
          return acc;
        }
      }
    }
    if (!acc.result && !acc.error) {
      acc.error = { message: "timeout: server tidak selesai dalam " + SSE_MAX_MS / 1000 + " detik" };
    }
    return acc;
  } catch (e) {
    if (e.name === "AbortError") {
      if (!acc.result && !acc.error) acc.error = { message: "timeout koneksi SSE" };
      return acc;
    }
    throw new ApiError("gagal membuka koneksi SSE: " + (e.code || e.message), { retryable: true });
  } finally {
    clearTimeout(killer);
  }
}

/* --------------------------------------------------- endpoint publik */

async function explore(limit = 36, shuffle = true) {
  const start = Date.now();
  try {
    const params = new URLSearchParams({ limit: String(limit) });
    if (shuffle) params.set("shuffle", "1");
    const res = await fetch(BASE + "/api/explore?" + params, {
      headers: { "User-Agent": UA, "Accept": "application/json", "Referer": BASE + "/" },
      cache: "no-store"
    });
    const json = await res.json().catch(() => null);
    return {
      ...CREDIT,
      time: Date.now() - start + "ms",
      status: Boolean(json && json.ok),
      http: res.status,
      total: Array.isArray(json && json.items) ? json.items.length : 0,
      items: (json && json.items) || []
    };
  } catch (err) {
    return { ...CREDIT, time: Date.now() - start + "ms", status: false, error: err.message };
  }
}

async function suggest(query) {
  const start = Date.now();
  try {
    const q = String(query || "").trim();
    if (!q) throw new Error("Keyword wajib diisi");
    const res = await fetch(BASE + "/api/suggest?q=" + encodeURIComponent(q), {
      headers: { "User-Agent": UA, "Accept": "application/json", "Referer": BASE + "/" },
      cache: "no-store"
    });
    const json = await res.json().catch(() => null);
    return {
      ...CREDIT,
      time: Date.now() - start + "ms",
      status: Boolean(json && json.ok),
      http: res.status,
      query: q,
      items: (json && json.items) || []
    };
  } catch (err) {
    return { ...CREDIT, time: Date.now() - start + "ms", status: false, error: err.message };
  }
}

/* --------------------------------------------------- endpoint berbayar */

function isVideoUrl(text) {
  return /(?:https?:\/\/)?(?:[\w-]*\.)*(?:tiktok\.com|youtu\.be|youtube\.com)/i.test(text || "");
}

async function apiFind(inputUrl) {
  let lastErr = null;
  for (let attempt = 1; attempt <= HTTP_RETRY_MAX; attempt++) {
    const token = await getHandshakeToken();
    const p = "/api/find?url=" + encodeURIComponent(inputUrl) + "&t=" + encodeURIComponent(token);
    log("[-] memindai video (percobaan " + attempt + "): " + inputUrl);
    const got = await sseRun(p);
    if (got.error) {
      const msg = got.error.message;
      if (retryableMsg(msg) && attempt < HTTP_RETRY_MAX) {
        log("[!] pesan server: " + msg + " — retry...");
        lastErr = new ApiError(msg, { retryable: true });
        await sleep(4000 + attempt * 1500);
        continue;
      }
      throw new ApiError(msg);
    }
    if (got.result) {
      if (got.result.ok === false) {
        const msg = got.result.error || "target tidak dapat memproses link ini";
        if (retryableMsg(msg) && attempt < HTTP_RETRY_MAX) {
          log("[!] " + msg + " — retry...");
          lastErr = new ApiError(msg, { retryable: true });
          await sleep(4000 + attempt * 1500);
          continue;
        }
        throw new ApiError(msg);
      }
      got.result.logs = got.logs || [];
      return got.result;
    }
    lastErr = new ApiError("tidak ada data yang diterima dari server", { retryable: true });
    await sleep(3000);
  }
  throw lastErr || new ApiError("pemindaian gagal");
}

async function apiSearch(keyword) {
  let lastErr = null;
  for (let attempt = 1; attempt <= HTTP_RETRY_MAX; attempt++) {
    const token = await getHandshakeToken();
    const p = "/api/search?mode=pick&q=" + encodeURIComponent(keyword) + "&t=" + encodeURIComponent(token);
    log('[-] mencari kata kunci "' + keyword + '" (percobaan ' + attempt + "): ");
    const got = await sseRun(p);
    if (got.error) {
      const msg = got.error.message;
      if (retryableMsg(msg) && attempt < HTTP_RETRY_MAX) {
        log("[!] pesan server: " + msg + " — retry...");
        lastErr = new ApiError(msg, { retryable: true });
        await sleep(4000 + attempt * 1500);
        continue;
      }
      throw new ApiError(msg);
    }
    if (got.result || got.candidates) {
      return {
        items: (got.candidates && got.candidates.items) || [],
        fromCache: got.candidates ? got.candidates.fromCache : null,
        meta: got.result || null
      };
    }
    lastErr = new ApiError("tidak ada data yang diterima dari server", { retryable: true });
    await sleep(3000);
  }
  throw lastErr || new ApiError("pencarian gagal");
}

async function jelajah(cursor, limit = 24) {
  const start = Date.now();
  try {
    const token = await getHandshakeToken();
    const params = new URLSearchParams({ limit: String(limit), t: token });
    if (cursor) params.set("cursor", cursor);
    const res = await fetch(BASE + "/api/jelajah?" + params, {
      headers: { "User-Agent": UA, "Accept": "application/json", "Origin": BASE, "Referer": BASE + "/" },
      cache: "no-store"
    });
    const json = await res.json().catch(() => null);
    return {
      ...CREDIT,
      time: Date.now() - start + "ms",
      status: Boolean(json && json.ok),
      http: res.status,
      nextCursor: (json && json.nextCursor) || null,
      total: Array.isArray(json && json.items) ? json.items.length : 0,
      items: (json && json.items) || []
    };
  } catch (err) {
    return { ...CREDIT, time: Date.now() - start + "ms", status: false, error: err.message };
  }
}

/* ------------------------------------------------------------ mapping */

function detectSource(videoUrl) {
  return /youtu\.be|youtube\.com/i.test(videoUrl || "") ? "youtube" : "tiktok";
}

function hashtagsOf(text) {
  const set = [];
  const re = /#[\p{L}\p{N}_]+/gu;
  let m;
  while ((m = re.exec(String(text || "")))) set.push(m[0]);
  return [...new Set(set)];
}

function isoTime(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e12 ? n * 1000 : n;
  return new Date(ms).toISOString();
}

function fmtPresetLink(l, idx) {
  return {
    no: idx + 1,
    tipe: l.type || null,
    judul: l.title || null,
    url: l.url,
    ukuran_file: l.size || null,
    rasio: l.ratio || null,
    thumbnail: l.thumb || null,
    diperoleh_dari: l.source || null,
    komentar: l.detail || null,
    dari_creator_video: l.byAuthor === true,
    terverifikasi: l.verified === true
  };
}

function mapFindResult(r) {
  const v = r.video || {};
  const st = v.stats || {};
  const ad = r.authorDetail || {};
  const src = detectSource(r.videoUrl || v.url || "");
  const links = Array.isArray(r.presetLinks) ? r.presetLinks : [];
  const videoId = r.videoId || v.id || null;
  const noDataMsg =
    r.checked && r.checked.commentsDisabled
      ? "Komentar video dinonaktifkan kreator. Link preset tidak dapat diperiksa."
      : "Video ini tidak mengandung preset!";

  return {
    ...CREDIT,
    success: r.found !== false && links.length > 0,
    mode: "link_video",
    input: r.input || "",
    sumber: src,
    nama_creator: ad.nickname || r.author || null,
    handle_creator: ad.uniqueId ? "@" + ad.uniqueId : r.author || null,
    bio_creator: ad.bio || null,
    bio_link_creator: ad.bioLink || null,
    avatar_creator: ad.avatar || null,
    like: st.likes != null ? st.likes : null,
    comment: st.comments != null ? st.comments : null,
    views: st.views != null ? st.views : null,
    favorite_video: st.favorite != null ? st.favorite : null,
    jumlah_share: st.shares != null ? st.shares : null,
    tautan_share: videoId ? BASE + "/preset/" + src + "/" + videoId : null,
    tautan_video: r.videoUrl || v.url || null,
    video_id: videoId,
    judul_video: v.title || null,
    caption: v.description || null,
    hastag: hashtagsOf(v.description || ""),
    thumbnail: v.cover || null,
    diupload_at: isoTime(v.createTime),
    musik: v.music
      ? {
          judul: v.music.title || null,
          author: v.music.author || null,
          audio_url: v.music.playUrl || null
        }
      : null,
    link_preset: links.map((l) => l.url).filter(Boolean),
    preset: links.map(fmtPresetLink),
    tautan_lain: Array.isArray(r.otherLinks) ? r.otherLinks : [],
    cakupan_pemindaian: {
      deskripsi: r.scanned ? Boolean(r.scanned.description) : null,
      bio: r.scanned ? Boolean(r.scanned.bio) : null,
      halaman_biolink: r.scanned ? Boolean(r.scanned.bioLinkPage) : null,
      komentar_dipindai: r.scanned && r.scanned.comments != null ? r.scanned.comments : null,
      balasan_komentar: r.scanned && r.scanned.replies != null ? r.scanned.replies : null,
      komentar_dinonaktifkan: (r.checked && r.checked.commentsDisabled) === true
    },
    kata_kunci_konteks: Array.isArray((r.context || {}).matched) ? r.context.matched : [],
    pesan: links.length === 0 ? noDataMsg : null,
    log_proses: r.logs || []
  };
}

function mapSearchItem(it) {
  const src = it.url && /youtube|youtu\.be/i.test(it.url) ? "youtube" : "tiktok";
  const idMatch = /\/video\/(\d+)|[?&]v=([A-Za-z0-9_-]{6,})|youtu\.be\/([A-Za-z0-9_-]{6,})/.exec(it.url || "");
  const vid = idMatch ? idMatch[1] || idMatch[2] || idMatch[3] : null;
  return {
    url_video: it.url,
    handle: it.handle || null,
    snippet_caption: it.snippet || null,
    hastag: hashtagsOf(it.snippet || ""),
    thumbnail: it.thumb || null,
    durasi_detik: it.duration != null ? it.duration : null,
    views: (it.stats && it.stats.playCount) || null,
    like: (it.stats && it.stats.likeCount) || null,
    tautan_share: vid ? BASE + "/preset/" + src + "/" + vid : null
  };
}

/* --------------------------------------------------------------- CLI */

function usage() {
  process.stderr.write(
    "amfinder v3 — KazamaDev AM Preset Finder scraper (amfinder.web.id)\n" +
    "\n" +
    "Pemakaian:\n" +
    "  node amfinde
