#!/usr/bin/env node
"use strict";

/*
 * TikTok Profile Stalker
 * Creator : DhilzzKZ - t.me/DhilzzKZ
 * Saluran : https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y
 * Base    : https://www.tiktok.com/@<username>
 * Note    : Boleh dimodifikasi & di-share lagi, tapi jangan ilangin header creator sama ch-nya.:
 *
 * Pemakaian:
 *   node tiktok-stalker.js profile dhilzzstudio_
 *   node tiktok-stalker.js profile https://www.tiktok.com/@dhilzzstudio_
 *   node tiktok-stalker.js full    dhilzzstudio_
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CREDIT = {
  creator: "DhilzzKZ - t.me/DhilzzKZ",
  saluran: "https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y"
};

const PROXIES = [
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`
];

function parseUsername(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("username TikTok atau URL profil wajib diisi");
  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    if (!/(^|\.)tiktok\.com$/i.test(url.hostname)) throw new Error("URL harus berasal dari tiktok.com");
    const parts = url.pathname.split("/").filter(Boolean);
    if (!parts.length || !parts[0].startsWith("@") || parts.length > 1) {
      throw new Error("URL harus berupa halaman profil TikTok, contoh: https://www.tiktok.com/@username");
    }
    candidate = parts[0].slice(1);
  } else {
    candidate = raw.replace(/^@+/, "").trim();
  }
  if (!candidate || !/^[A-Za-z0-9._]{1,30}$/.test(candidate)) {
    throw new Error("Format username TikTok tidak valid (huruf, angka, titik, underscore; max 30)");
  }
  return candidate;
}

function toCount(primary, secondary) {
  const raw = primary !== undefined && primary !== null && primary !== "" ? primary : secondary;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function extractRehydration(html) {
  const m = html.match(/<script\b[^>]*id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m || !m[1]) {
    if (/captcha|secsdk-captcha|verify_check/i.test(html)) throw new Error("Terkena verifikasi/captcha TikTok");
    return null;
  }
  try {
    return JSON.parse(m[1]);
  } catch {
    throw new Error("Gagal membaca JSON rehydration TikTok");
  }
}

async function fetchHtml(username) {
  const url = `https://www.tiktok.com/@${encodeURIComponent(username)}`;
  const opts = {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    },
    signal: AbortSignal.timeout(20000),
    redirect: "follow"
  };

  // 1) fetch langsung (IP residensial biasanya langsung dapat data)
  try {
    const res = await fetch(url, opts);
    if (res.ok && res.url && !/\/(login|verify|captcha)\b/i.test(res.url)) {
      const html = await res.text();
      const data = extractRehydration(html);
      if (data) return { html, data, via: "direct" };
    }
  } catch (_) {
    /* lanjut ke proxy */
  }

  // 2) fallback proxy publik (untuk IP datacenter yang di-geo-redirect)
  for (const build of PROXIES) {
    try {
      const res = await fetch(build(url), { signal: AbortSignal.timeout(25000) });
      if (!res.ok) continue;
      const html = await res.text();
      const data = extractRehydration(html);
      if (data) return { html, data, via: build === PROXIES[0] ? "allorigins" : "proxy" };
    } catch (_) {
      /* coba proxy berikutnya */
    }
  }
  throw new Error("Gagal mengambil halaman profil TikTok (semua jalur dicoba)");
}

function mapDetail(detail, username) {
  const user = detail.userInfo?.user;
  if (!user) {
    const code = detail.statusCode;
    throw new Error(code && code !== 0 ? `User tidak ditemukan (status ${code}: ${detail.statusMsg || ""})` : "User tidak ditemukan");
  }
  const stats = detail.userInfo?.stats || {};
  const statsV2 = detail.userInfo?.statsV2 || {};
  const uniqueId = user.uniqueId || username;

  return {
    id: user.id || null,
    secUid: user.secUid || null,
    username: uniqueId,
    nickname: user.nickname || "",
    bio: user.signature ?? "",
    verified: Boolean(user.verified),
    privateAccount: Boolean(user.privateAccount),
    region: user.region || null,
    language: user.language || null,
    followers: toCount(statsV2.followerCount, stats.followerCount),
    following: toCount(statsV2.followingCount, stats.followingCount),
    hearts: toCount(statsV2.heartCount ?? statsV2.heart, stats.heartCount ?? stats.heart),
    videos: toCount(statsV2.videoCount, stats.videoCount),
    friends: toCount(statsV2.friendCount, stats.friendCount),
    avatar: user.avatarLarger || user.avatarMedium || user.avatarThumb || null,
    avatarThumb: user.avatarThumb || null,
    bioLink: (user.bioLink && user.bioLink.link) || null,
    profileUrl: `https://www.tiktok.com/@${encodeURIComponent(uniqueId)}`
  };
}

async function profile(input) {
  const start = Date.now();
  try {
    const username = parseUsername(input);
    const { data, via } = await fetchHtml(username);
    const detail = data?.__DEFAULT_SCOPE__?.["webapp.user-detail"];
    if (!detail) throw new Error("Data detail user tidak ditemukan di halaman profil");
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: true, via, profile: mapDetail(detail, username) };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function full(input) {
  const start = Date.now();
  try {
    const username = parseUsername(input);
    const { data, via } = await fetchHtml(username);
    const detail = data?.__DEFAULT_SCOPE__?.["webapp.user-detail"];
    if (!detail) throw new Error("Data detail user tidak ditemukan di halaman profil");
    const mapped = mapDetail(detail, username);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      via,
      profile: mapped,
      extra: {
        shareMeta: detail.shareMeta || null,
        appContext: data?.__DEFAULT_SCOPE__?.["webapp.app-context"] || null
      }
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

function printUsage() {
  process.stderr.write(
    [
      "TikTok Profile Stalker — scrape profil TikTok lengkap (KazamaDev)",
      "",
      "Pemakaian:",
      "  node tiktok-stalker.js <aksi> <username|url>",
      "",
      "Aksi:",
      "  profile  profil publik        node tiktok-stalker.js profile dhilzzstudio_",
      "  full     profil + meta ekstra node tiktok-stalker.js full dhilzzstudio_",
      "",
      "Username boleh dengan/tanpa @, atau link profil TikTok langsung."
    ].join("\n") + "\n"
  );
}

async function main() {
  const [aksi, input] = process.argv.slice(2);
  if (!aksi || ["help", "-h", "--help"].includes(aksi)) return printUsage();
  const map = { profile, stalk: profile, full };
  const fn = map[aksi];
  if (!fn) {
    printUsage();
    return process.exit(1);
  }
  console.log(JSON.stringify(await fn(input), null, 2));
}

module.exports = { profile, stalk: profile, full };

if (require.main === module) main();
