#!/usr/bin/env node
"use strict";

/**
 * YouTube Profile Stalker
 * Creator: DhilzzKZ - t.me/DhilzzKZ
 * Base URL : https://www.youtube.com
 * Saluran: https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y
 * Note: Boleh dimodifikasi & di-share lagi, tapi jangan ilangin header creator sama ch-nya.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const INNERTUBE_BROWSE = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false";
const CLIENT = { clientName: "WEB", clientVersion: "2.20250701.00.00", hl: "en", gl: "US" };
// params tab "Videos" (base64-ish "videos")
const VIDEOS_TAB_PARAMS = "EgZ2aWRlb3PyBgQKAjoA";
const REQ_TIMEOUT = 20000;
const MAX_VIDEOS_DEFAULT = 100;

const CREDIT = {
  creator: "DhilzzKZ - t.me/DhilzzKZ",
  channel: "https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y"
};

/* ---------------------------------------------------------------- utils */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || lo)));

// cari key apa pun di objek/array rekursif (array-aware)
function findKey(obj, key, depth = 0) {
  if (depth > 14 || obj == null) return null;
  if (Array.isArray(obj)) {
    for (const it of obj) {
      const r = findKey(it, key, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (typeof obj !== "object") return null;
  if (obj[key]) return obj[key];
  for (const k of Object.keys(obj)) {
    const r = findKey(obj[k], key, depth + 1);
    if (r) return r;
  }
  return null;
}

function parseCount(s) {
  if (s == null) return null;
  const t = String(s).replace(/[, ]/g, "");
  const m = t.match(/([\d.]+)\s*([KM]?)/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const suf = (m[2] || "").toUpperCase();
  if (suf === "K") n *= 1e3;
  else if (suf === "M") n *= 1e6;
  else if (suf === "B") n *= 1e9;
  return Math.round(n);
}

async function fetchText(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQ_TIMEOUT);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", ...headers },
      signal: controller.signal
    });
    const text = await res.text();
    return { status: res.status, text, finalUrl: res.url || url };
  } finally {
    clearTimeout(timer);
  }
}

async function innertubeBrowse(body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQ_TIMEOUT);
  try {
    const res = await fetch(INNERTUBE_BROWSE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": UA,
        "Origin": "https://www.youtube.com",
        "Referer": "https://www.youtube.com/"
      },
      body: JSON.stringify({ context: { client: CLIENT }, ...body }),
      signal: controller.signal
    });
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------- resolve input */

function resolveInput(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("Input channel kosong (URL/handle/channel ID)");

  // URL YouTube?
  if (/^https?:\/\//i.test(raw) || raw.includes("youtube.com") || raw.includes("youtu.be")) {
    let m = raw.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i);
    if (m) return { channelId: m[1] };
    m = raw.match(/youtube\.com\/@([A-Za-z0-9._-]+)/i);
    if (m) return { handle: m[1] };
    m = raw.match(/youtube\.com\/(?:c|user)\/([A-Za-z0-9._-]+)/i);
    if (m) return { handle: m[1] };
    m = raw.match(/@([A-Za-z0-9._-]+)/);
    if (m) return { handle: m[1] };
  }
  // channel ID telanjang (UC... 24 char)
  if (/^UC[A-Za-z0-9_-]{22}$/.test(raw)) return { channelId: raw };
  // handle telanjang (boleh dengan/atau tanpa @ di depan)
  if (/^@?[A-Za-z0-9._-]{2,}$/.test(raw)) return { handle: raw.replace(/^@/, "") };
  throw new Error("Format input tidak dikenali (pakai URL/handle/channel ID YouTube)");
}

/* ------------------------------------------------------- fetch channel */

async function fetchChannelData(target) {
  const url = target.channelId
    ? "https://www.youtube.com/channel/" + target.channelId
    : "https://www.youtube.com/@" + target.handle;

  const { status, text, finalUrl } = await fetchText(url);
  if (status !== 200) throw new Error(`HTTP ${status} saat ambil halaman channel`);

  const m = text.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
  if (!m) throw new Error("ytInitialData tidak ditemukan (halaman berubah / butuh consent)");
  const data = JSON.parse(m[1]);

  const meta = findKey(data, "channelMetadataRenderer") || {};
  const header = findKey(data, "pageHeaderRenderer");
  const headerStr = header ? JSON.stringify(header) : "";

  // subscriber count — robust: (a) cari "N subscribers" di header, (b) fallback
  // ke part metadata numerik pertama (channel yang render number doang, mis. "533M1K")
  let subscribers = null;
  const subM = headerStr.match(/([\d.,]+\s*[KM]?\s+subscribers?)/i);
  if (subM) subscribers = parseCount(subM[1]);
  if (subscribers == null) {
    const phv = findKey(header || data, "pageHeaderViewModel");
    const rows = phv && phv.metadata ? (findKey(phv.metadata, "metadataRows") || []) : [];
    outer: for (const row of rows) {
      for (const p of row.metadataParts || []) {
        const c = p.text && p.text.content ? String(p.text.content).trim() : "";
        if (/^[\d.,]/.test(c)) {
          const nm = c.match(/^([\d.,]+\s*[KM]?)/);
          if (nm) { subscribers = parseCount(nm[1]); break outer; }
        }
      }
    }
  }

  // avatar: pilih resolusi terbesar
  let avatar = null;
  const avs = (meta.avatar && meta.avatar.thumbnails) || [];
  if (avs.length) {
    const best = avs.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a), avs[0]);
    avatar = best.url;
  }

  // banner (coba dari header)
  let banner = null;
  const banM = headerStr.match(/"banner[^"]*"[^{}]*?"url":"(https:[^"]+)"/);
  if (banM) banner = banM[1];

  // video count (kalau ada di header)
  let videoCount = null;
  const vcM = headerStr.match(/"content":"([\d.,KM]+)\s+videos?"/i);
  if (vcM) videoCount = parseCount(vcM[1]);

  const channelId = meta.externalId || target.channelId || null;
  const handle = (meta.vanityChannelUrl || "").match(/@([A-Za-z0-9._-]+)/);

  return {
    channelId,
    handle: handle ? handle[1] : target.handle || null,
    name: (meta.title || "").trim(),
    description: (meta.description || "").trim() || null,
    url: "https://www.youtube.com/" + (handle ? "@" + handle[1] : "channel/" + channelId),
    avatar,
    banner,
    subscribers,
    videoCount,
    _finalUrl: finalUrl
  };
}

/* --------------------------------------------------------- map videos */

function mapVideo(lv) {
  if (!lv || typeof lv !== "object") return null;
  const id = lv.contentId || null;
  const contentType = lv.contentType || "";

  let title = null;
  let views = null;
  let published = null;
  try {
    const lm = lv.metadata.lockupMetadataViewModel;
    title = lm.title && lm.title.content;
    const rows = lm.metadata.contentMetadataViewModel.metadataRows || [];
    const parts = [];
    for (const row of rows) {
      for (const p of row.metadataParts || []) {
        if (p.text && p.text.content) parts.push(p.text.content);
      }
    }
    if (parts.length >= 1) views = parts[0];
    if (parts.length >= 2) published = parts[1];
  } catch (_) {}

  let thumbnail = null;
  try {
    const sources = lv.contentImage.thumbnailViewModel.image.sources;
    const best = sources.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a), sources[0]);
    thumbnail = best.url;
  } catch (_) {}

  // duration dari badge overlay
  let duration = null;
  try {
    const overlays = lv.contentImage.thumbnailViewModel.overlays || [];
    outer: for (const o of overlays) {
      const bo = o.thumbnailBottomOverlayViewModel;
      if (bo && bo.badges) {
        for (const b of bo.badges) {
          const bv = b.thumbnailBadgeViewModel;
          if (bv && bv.text && /^\d{1,2}:\d{2}/.test(bv.text)) {
            duration = bv.text;
            break outer;
          }
        }
      }
    }
  } catch (_) {}

  return {
    id,
    type: contentType.includes("SHORT") ? "short" : "video",
    title,
    url: id ? "https://www.youtube.com/watch?v=" + id : null,
    thumbnail,
    duration,
    views,
    published
  };
}

function extractLockups(json) {
  // semua lockupViewModel di respons (array-aware)
  const out = [];
  function walk(obj, depth = 0) {
    if (depth > 16 || obj == null) return;
    if (Array.isArray(obj)) {
      for (const it of obj) walk(it, depth + 1);
      return;
    }
    if (typeof obj !== "object") return;
    if (obj.lockupViewModel) out.push(obj.lockupViewModel);
    for (const k of Object.keys(obj)) walk(obj[k], depth + 1);
  }
  walk(json);
  return out.map(mapVideo).filter((v) => v && v.id);
}

function extractContinuation(json) {
  const cont = findKey(json, "continuationItemRenderer");
  if (!cont) return null;
  const tok =
    cont.continuationEndpoint &&
    cont.continuationEndpoint.continuationCommand &&
    cont.continuationEndpoint.continuationCommand.token;
  return tok || null;
}

/* --------------------------------------------------------- fetch videos */

async function fetchVideos(channelId, limit = MAX_VIDEOS_DEFAULT) {
  const max = clampN(limit, 1, 500);
  const videos = [];
  let continuation = null;
  let page = 0;

  // halaman pertama: browse dengan params tab Videos
  let resp = await innertubeBrowse({ browseId: channelId, params: VIDEOS_TAB_PARAMS });
  while (resp) {
    page++;
    const lockups = extractLockups(resp);
    for (const v of lockups) {
      if (videos.length >= max) break;
      if (!videos.some((x) => x.id === v.id)) videos.push(v);
    }
    if (videos.length >= max) break;

    continuation = extractContinuation(resp);
    if (!continuation) break;

    // halaman berikutnya: browse dengan continuation token
    resp = await innertubeBrowse({ continuation });
    await sleep(400);
    if (page > 40) break; // guard
  }

  return videos;
}

/* ------------------------------------------------------------- public */

async function getProfile(target) {
  return fetchChannelData(target);
}

async function getVideos(channelId, limit) {
  return fetchVideos(channelId, limit);
}

async function stalk(input, opts = {}) {
  const start = Date.now();
  try {
    const target = resolveInput(input);
    const profile = await fetchChannelData(target);
    if (!profile.channelId) throw new Error("Channel ID tidak ditemukan dari halaman");

    const limit = clampN(opts.limit || MAX_VIDEOS_DEFAULT, 1, 500);
    const videos = await fetchVideos(profile.channelId, limit);

    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      source: profile._finalUrl || profile.url,
      profile: {
        name: profile.name,
        handle: profile.handle ? "@" + profile.handle : null,
        channel_id: profile.channelId,
        description: profile.description,
        url: profile.url,
        avatar: profile.avatar,
        banner: profile.banner,
        subscribers: profile.subscribers,
        video_count_reported: profile.videoCount
      },
      total_videos: videos.length,
      videos
    };
  } catch (err) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: err.message };
  }
}

/* ---------------------------------------------------------------- CLI */

function printUsage() {
  process.stderr.write(
    "YouTube Profile Stalker — KazamaDev\n\n" +
    "Pemakaian:\n" +
    "  node youtube.js <url|handle|channel_id> [limit-video]\n\n" +
    "Contoh:\n" +
    '  node youtube.js "https://www.youtube.com/@kazamapedia"\n' +
    '  node youtube.js "https://www.youtube.com/@kazamapedia?si=PID5l1Ky_E83yOgW" 50\n' +
    "  node youtube.js kazamapedia\n" +
    "  node youtube.js UCSD30HnKUnb68ZnvsN5JYPw\n\n" +
    "Output: JSON murni — profile + videos (yang diunggah kreator).\n"
  );
}

async function main() {
  const args = process.argv.slice(2);
  let limit = null;
  if (args.length > 1 && /^\d+$/.test(args[args.length - 1])) {
    limit = parseInt(args.pop(), 10);
  }
  const input = args.join(" ").trim();
  if (!input || input === "help" || input === "--help" || input === "-h") {
    printUsage();
    process.exit(input ? 0 : 1);
  }
  const res = await stalk(input, limit ? { limit } : {});
  console.log(JSON.stringify(res, null, 2));
}

if (require.main === module) {
  main().catch((e) => {
    console.error("Error:", e.message);
    process.exit(1);
  });
}

module.exports = { stalk, getProfile, getVideos, resolveInput };
