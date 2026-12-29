#!/usr/bin/env node
"use strict";

/**
 * Instagram User Stalker
 * Creator : DhilzzKZ - t.me/DhilzzKZ
 * Base URL : https://www.instagram.com/
 * Saluran  : https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y
 * Note     : Boleh dimodifikasi & di-share lagi, tapi jangan ilangin header creator sama ch-nya.
 */

const CREATOR = "DhilzzKZ - t.me/DhilzzKZ";
const SOURCE = "https://www.instagram.com/";
const CHANNEL = "https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y";
const API_URL = "https://www.instagram.com/api/v1/users/web_profile_info/";
const APP_ID = "936619743392459";

// UA Googlebot -> Instagram saji HTML lengkap (data embedded) buat SEO
const GOOGLEBOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const RESERVED_PATHS = new Set([
  "p", "reel", "reels", "stories", "explore", "accounts", "direct", "tv", "tags", "locations"
]);

/* ------------------------------------------------- parsing helpers */

function decodeHtml(text) {
  if (!text) return "";
  return String(text)
    .replace(/&#(\d+);/g, (_, dec) => { const c = Number(dec); return Number.isFinite(c) ? String.fromCodePoint(c) : _; })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => { const c = parseInt(hex, 16); return Number.isFinite(c) ? String.fromCodePoint(c) : _; })
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
}

function decodeJsonString(raw) {
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(`"${raw}"`); } catch { return raw; }
}

function getMetaContent(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta\\b[^>]*property=["']${escaped}["'][^>]*content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta\\b[^>]*content=["']([^"']*)["'][^>]*property=["']${escaped}["'][^>]*>`, "i")
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match && match[1]) return decodeHtml(match[1]);
  }
  return "";
}

function extractBalancedJson(text, startIdx, openChar, closeChar) {
  if (startIdx < 0 || text[startIdx] !== openChar) return null;
  let depth = 0, inString = false, escape = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === "\\" && inString) { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) { depth -= 1; if (depth === 0) return text.slice(startIdx, i + 1); }
  }
  return null;
}

function extractJsonKey(text, key, openChar, closeChar) {
  const marker = `"${key}":`;
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const afterMarker = idx + marker.length;
  const start = text.indexOf(openChar, afterMarker);
  if (start === -1 || !/^\s*$/.test(text.slice(afterMarker, start))) return null;
  const raw = extractBalancedJson(text, start, openChar, closeChar);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function parseUsername(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("Username atau URL profil Instagram wajib diisi");
  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    let url;
    try { url = new URL(raw); } catch { throw new Error("URL profil Instagram tidak valid"); }
    if (!/(^|\.)instagram\.com$/i.test(url.hostname)) throw new Error("URL harus berasal dari instagram.com");
    const parts = url.pathname.split("/").filter(Boolean);
    if (!parts.length || RESERVED_PATHS.has(parts[0].toLowerCase())) throw new Error("URL harus berupa halaman profil Instagram");
    candidate = parts[0];
  } else {
    candidate = raw.replace(/^@+/, "").trim();
  }
  if (!/^[A-Za-z0-9._]{1,30}$/.test(candidate)) throw new Error("Format username Instagram tidak valid");
  return candidate;
}

function extractUserScope(html, username) {
  const xigMarker = '"xig_user_by_username":';
  const xigIdx = html.indexOf(xigMarker);
  if (xigIdx !== -1) {
    const afterMarker = xigIdx + xigMarker.length;
    const objStart = html.indexOf("{", afterMarker);
    if (objStart !== -1 && /^\s*$/.test(html.slice(afterMarker, objStart))) {
      const rawObj = extractBalancedJson(html, objStart, "{", "}");
      if (rawObj) {
        try { return { xigUser: JSON.parse(rawObj), scope: rawObj }; } catch { return { xigUser: null, scope: rawObj }; }
      }
    }
  }
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`"username":"${escaped}"`, "i"));
  if (match && typeof match.index === "number") {
    const start = Math.max(0, match.index - 2500);
    const end = Math.min(html.length, match.index + 4500);
    return { xigUser: null, scope: html.slice(start, end) };
  }
  return { xigUser: null, scope: html };
}

function parseBioLinks(rawLinks) {
  if (!Array.isArray(rawLinks)) return [];
  const links = [];
  for (const link of rawLinks) {
    if (!link || typeof link !== "object") continue;
    let url = link.url || null;
    if (!url && link.lynx_url) {
      try { url = new URL(link.lynx_url).searchParams.get("u"); } catch { url = null; }
    }
    if (url) links.push({ title: link.title || null, url });
  }
  return links;
}

function pick(text, pattern) {
  const found = text.match(pattern);
  return found ? found[1] : null;
}

// Parse angka dari string og/desimal: "8,693"->8693, "12.5K"->12500, "1.2M"->1200000
function parseCount(s) {
  if (s === null || s === undefined) return null;
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  const str = String(s).trim().replace(/,/g, "");
  const m = str.match(/^([\d.]+)\s*([KMB])?$/i);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const suffix = (m[2] || "").toUpperCase();
  if (suffix === "K") n *= 1e3;
  else if (suffix === "M") n *= 1e6;
  else if (suffix === "B") n *= 1e9;
  return Math.round(n);
}

/* ------------------------------------------------- strategi 1: HTML (Googlebot UA) */

async function stalkViaHtml(username) {
  const profileUrl = SOURCE + encodeURIComponent(username) + "/";
  const response = await fetch(profileUrl, {
    headers: {
      "User-Agent": GOOGLEBOT_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (response.url && /\/(?:accounts\/login|challenge)\b/i.test(response.url)) {
    throw new Error("Akses diarahkan ke halaman login/challenge (IP mungkin diblok)");
  }
  if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);

  const html = await response.text();
  const description = getMetaContent(html, "og:description");
  const title = getMetaContent(html, "og:title");
  const image = getMetaContent(html, "og:image") || null;
  const stats = description.match(
    /^([\d.,]+\s*[KMB]?)\s+Followers?,\s+([\d.,]+\s*[KMB]?)\s+Following,\s+([\d.,]+\s*[KMB]?)\s+Posts?/i
  );

  const { xigUser, scope } = extractUserScope(html, username);
  const searchIn = scope || html;
  const hasXig = xigUser && typeof xigUser === "object";
  const xg = (fn) => (hasXig ? fn(xigUser) : null);

  const id = xg((u) => u.pk || u.id) || pick(searchIn, /"pk":"(\d+)"/) || pick(html, /"pk":"(\d+)"/) || pick(searchIn, /"id":"(\d+)"/) || null;

  const name =
    xg((u) => u.full_name) ||
    decodeJsonString(pick(searchIn, /"full_name":"((?:[^"\\]|\\.)*)"/)) ||
    (title ? title.replace(/\s*\(@[^)]+\).*$/, "").trim() : null) ||
    null;

  const bio =
    xg((u) => u.biography) ||
    decodeJsonString(pick(searchIn, /"biography":"((?:[^"\\]|\\.)*)"/)) ||
    null;

  const verified = hasXig && typeof xigUser.is_verified === "boolean"
    ? xigUser.is_verified
    : /"is_verified":true/.test(searchIn);
  const isPrivate = hasXig && typeof xigUser.is_private === "boolean"
    ? xigUser.is_private
    : /"is_private":true/.test(searchIn);
  const isBusiness = hasXig && (xigUser.is_business_account || xigUser.is_professional_account)
    ? true
    : /"is_business_account":true|"is_professional_account":true/.test(searchIn);

  const category =
    xg((u) => u.business_category_name || u.category_name) ||
    pick(searchIn, /"business_category_name":"([^"]+)"/) ||
    null;

  const followers =
    xg((u) => u.follower_count) ??
    parseCount(pick(searchIn, /"follower_count":(\d+)/)) ??
    parseCount(pick(html, /"follower_count":(\d+)/)) ??
    (stats ? parseCount(stats[1]) : null);
  const following =
    xg((u) => u.following_count) ??
    parseCount(pick(searchIn, /"following_count":(\d+)/)) ??
    parseCount(pick(html, /"following_count":(\d+)/)) ??
    (stats ? parseCount(stats[2]) : null);
  const posts =
    xg((u) => u.media_count) ??
    parseCount(pick(searchIn, /"media_count":(\d+)/)) ??
    parseCount(pick(html, /"media_count":(\d+)/)) ??
    (stats ? parseCount(stats[3]) : null);

  const reels =
    xg((u) => u.edge_felix_video_timeline && u.edge_felix_video_timeline.count) ??
    parseCount(pick(html, /"edge_felix_video_timeline":\{"count":(\d+)/)) ??
    null;
  const highlights = hasXig && Array.isArray(xigUser.highlight_reels) ? xigUser.highlight_reels.length : null;
  const externalUrl = xg((u) => u.external_url) || pick(searchIn, /"external_url":"([^"]+)"/) || null;

  const links = parseBioLinks(
    xg((u) => u.bio_links) || extractJsonKey(searchIn, "bio_links", "[", "]") || extractJsonKey(html, "bio_links", "[", "]") || []
  );
  const profilePicture =
    xg((u) => (u.hd_profile_pic_url_info && u.hd_profile_pic_url_info.url) || u.profile_pic_url_hd || u.profile_pic_url) ||
    image ||
    null;

  if (!stats && !hasXig && followers === null && posts === null) {
    throw new Error("Profil tidak ditemukan / tidak publik / IP diblok (data profil tidak ada di HTML)");
  }

  return {
    source: "html:googlebot",
    id: id ? String(id) : null,
    username: xg((u) => u.username) || username,
    name: name || null,
    bio: bio || null,
    verified: Boolean(verified),
    isPrivate: Boolean(isPrivate),
    isBusiness: Boolean(isBusiness),
    category: category || null,
    followers,
    following,
    posts,
    reels,
    highlights,
    links,
    profilePicture,
    externalUrl,
    url: profileUrl
  };
}

/* ------------------------------------------------- strategi 2: API web_profile_info (paling lengkap) */

async function stalkViaApi(username) {
  const url = API_URL + "?username=" + encodeURIComponent(username);
  const response = await fetch(url, {
    headers: {
      "User-Agent": GOOGLEBOT_UA,
      Accept: "application/json",
      "x-ig-app-id": APP_ID,
      "x-requested-with": "XMLHttpRequest"
    },
    signal: AbortSignal.timeout(20000)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* bukan JSON */ }
  const user = json && json.data && json.data.user;
  if (!user) {
    throw new Error(
      response.status === 404
        ? "API 404 (IP diblok / username tidak ada)"
        : `API bukan JSON profil (HTTP ${response.status})`
    );
  }
  const links = parseBioLinks(user.bio_links || (user.biography_edges || []).map((b) => b.entities || b));
  return {
    source: "api:web_profile_info",
    id: user.pk ? String(user.pk) : user.id ? String(user.id) : null,
    username: user.username || username,
    name: user.full_name || null,
    bio: user.biography || null,
    verified: Boolean(user.is_verified),
    isPrivate: Boolean(user.is_private),
    isBusiness: Boolean(user.is_business_account || user.is_professional_account),
    category: user.business_category_name || user.category_name || null,
    followers: user.edge_followed_by ? user.edge_followed_by.count : null,
    following: user.edge_follow ? user.edge_follow.count : null,
    posts: user.edge_owner_to_timeline_media ? user.edge_owner_to_timeline_media.count : null,
    reels: user.edge_felix_video_timeline ? user.edge_felix_video_timeline.count : null,
    highlights: Array.isArray(user.highlight_reels) ? user.highlight_reels.length : null,
    links,
    profilePicture:
      (user.hd_profile_pic_url_info && user.hd_profile_pic_url_info.url) ||
      user.profile_pic_url_hd ||
      user.profile_pic_url ||
      null,
    externalUrl: user.external_url || null,
    url: SOURCE + encodeURIComponent(user.username || username) + "/"
  };
}

/* ------------------------------------------------- orkestrasi (HTML dulu, fallback API) */

async function stalkUser(input) {
  const username = parseUsername(input);
  const strategies = [
    ["html(Googlebot)", () => stalkViaHtml(username)],
    ["api(web_profile_info)", () => stalkViaApi(username)]
  ];

  const errors = [];
  for (const [name, fn] of strategies) {
    try {
      const result = await fn();
      result.creator = CREATOR;
      result.channel = CHANNEL;
      return result;
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error("Semua strategi gagal:\n  - " + errors.join("\n  - "));
}

/* ------------------------------------------------- CLI (JSON only, tanpa flags/log berwarna) */

async function main() {
  const args = process.argv.slice(2);
  let input = args.join(" ");

  // Kalau gak ada argumen, prompt interaktif sederhana (tanpa warna)
  if (!input) {
    const readline = require("readline");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    input = await new Promise((resolve) =>
      rl.question("Username atau URL profil Instagram: ", (a) => resolve(a.trim()))
    );
    rl.close();
  }

  try {
    const result = await stalkUser(input);
    process.stdout.write(
      JSON.stringify(
        { creator: CREATOR, channel: CHANNEL, status: true, source: SOURCE, result },
        null,
        2
      ) + "\n"
    );
  } catch (error) {
    process.stdout.write(
      JSON.stringify(
        { creator: CREATOR, channel: CHANNEL, status: false, source: SOURCE, message: error.message || "Terjadi kesalahan" },
        null,
        2
      ) + "\n"
    );
    process.exitCode = 1;
  }
}

module.exports = { stalkUser, parseUsername, parseCount };

if (require.main === module) main();
