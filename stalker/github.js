#!/usr/bin/env node
"use strict";

/*
 * GitHub Profile Stalker
 * Creator : DhilzzKZ - t.me/DhilzzKZ
 * Saluran : https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y
 * Base    : https://github.com
 * Note: Boleh dimodifikasi & di-share lagi, tapi jangan ilangin header creator sama ch-nya
 */

const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";

const CREDIT = {
  creator: "DhilzzKZ - t.me/DhilzzKZ",
  saluran: "https://whatsapp.com/channel/0029Vb8Jtx1DjiOmWgOpxK1y"
};

const API = "https://api.github.com";

async function apiGet(path) {
  const headers = {
    "User-Agent": UA,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  // rate limit 60 request/jam tanpa token; opsi GITHUB_TOKEN untuk 5000/jam Taro di .env

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${API}${path}`, { headers, signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.message || `HTTP ${res.status}`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function mapProfile(u) {
  return {
    login: u.login,
    name: u.name || null,
    type: u.type,
    bio: u.bio || null,
    avatar: u.avatar_url,
    url: u.html_url,
    company: u.company || null,
    blog: u.blog || null,
    location: u.location || null,
    email: u.email || null,
    twitter: u.twitter_username || null,
    hireable: u.hireable,
    publicRepos: u.public_repos,
    publicGists: u.public_gists,
    followers: u.followers,
    following: u.following,
    createdAt: u.created_at,
    updatedAt: u.updated_at
  };
}

function mapRepo(r) {
  return {
    name: r.name,
    full_name: r.full_name,
    url: r.html_url,
    description: r.description || null,
    language: r.language || null,
    stars: r.stargazers_count,
    forks: r.forks_count,
    watchers: r.watchers_count,
    issues: r.open_issues_count,
    fork: r.fork,
    topics: r.topics || [],
    defaultBranch: r.default_branch,
    sizeKB: r.size,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    pushedAt: r.pushed_at
  };
}

function mapUserLite(u) {
  return { login: u.login, name: u.name || null, avatar: u.avatar_url, url: u.html_url, type: u.type };
}

function mapEvent(e) {
  const out = {
    type: e.type,
    repo: (e.repo && e.repo.name) || null,
    createdAt: e.created_at
  };
  if (e.payload) {
    if (e.payload.action) out.action = e.payload.action;
    if (e.payload.size) out.size = e.payload.size;
    if (e.payload.commits && e.payload.commits.length) {
      out.commits = e.payload.commits.slice(0, 5).map((c) => ({
        sha: c.sha.slice(0, 7),
        message: c.message.split("\n")[0]
      }));
    }
    if (e.payload.ref) out.ref = e.payload.ref;
  }
  return out;
}

async function profile(username) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const u = await apiGet(`/users/${encodeURIComponent(username)}`);
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: true, profile: mapProfile(u) };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function repos(username, limit = 100) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const max = Math.min(Math.max(parseInt(limit) || 100, 1), 100);
    const items = await apiGet(`/users/${encodeURIComponent(username)}/repos?per_page=${max}&sort=updated`);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      total: items.length,
      repos: items.map(mapRepo)
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function followers(username, limit = 100) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const max = Math.min(Math.max(parseInt(limit) || 100, 1), 100);
    const items = await apiGet(`/users/${encodeURIComponent(username)}/followers?per_page=${max}`);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      total: items.length,
      followers: items.map(mapUserLite)
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function following(username, limit = 100) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const max = Math.min(Math.max(parseInt(limit) || 100, 1), 100);
    const items = await apiGet(`/users/${encodeURIComponent(username)}/following?per_page=${max}`);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      total: items.length,
      following: items.map(mapUserLite)
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function events(username, limit = 30) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const max = Math.min(Math.max(parseInt(limit) || 30, 1), 100);
    const items = await apiGet(`/users/${encodeURIComponent(username)}/events?per_page=${max}`);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      total: items.length,
      events: items.map(mapEvent)
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

async function full(username, limit = 30) {
  const start = Date.now();
  try {
    if (!username) throw new Error("username GitHub wajib diisi");
    const [u, rp, ev] = await Promise.all([
      apiGet(`/users/${encodeURIComponent(username)}`),
      apiGet(`/users/${encodeURIComponent(username)}/repos?per_page=${Math.min(limit, 100)}&sort=updated`),
      apiGet(`/users/${encodeURIComponent(username)}/events?per_page=${Math.min(limit, 100)}`)
    ]);
    return {
      ...CREDIT,
      time: `${Date.now() - start}ms`,
      status: true,
      profile: mapProfile(u),
      repos: { total: rp.length, items: rp.map(mapRepo) },
      events: { total: ev.length, items: ev.map(mapEvent) }
    };
  } catch (e) {
    return { ...CREDIT, time: `${Date.now() - start}ms`, status: false, error: e.message };
  }
}

function printUsage() {
  process.stderr.write(
    [
      "GitHub Profile Stalker - By DhilzzKZ",
      "",
      "Pemakaian:",
      "  node github-stalker.js <aksi> <username> [limit]",
      "",
      "Aksi:",
      "  profile    profil ringkas + statistik          node github-stalker.js profile kazamaofficial-git",
      "  repos      daftar repo publik (max 100)        node github-stalker.js repos kazamaofficial-git 50",
      "  followers  daftar follower (max 100)           node github-stalker.js followers kazamaofficial-git",
      "  following  daftar following (max 100)          node github-stalker.js following kazamaofficial-git",
      "  events     aktivitas terbaru (max 100)          node github-stalker.js events kazamaofficial-git",
      "  full       profil + repos + events sekaligus   node github-stalker.js full kazamaofficial-git",
      "",
      "Rate limit tanpa token: 60 request/jam. Set GITHUB_TOKEN untuk 5000/jam."
    ].join("\n") + "\n"
  );
}

async function main() {
  const [aksi, username, limit] = process.argv.slice(2);
  if (!aksi || ["help", "-h", "--help"].includes(aksi)) return printUsage();

  const map = { profile, repos, followers, following, events, full };
  const fn = map[aksi];
  if (!fn) {
    printUsage();
    return process.exit(1);
  }
  const res = fn(username, limit);
  console.log(JSON.stringify(await res, null, 2));
}

module.exports = { profile, repos, followers, following, events, full };

if (require.main === module) main();
// Jangan Hapus Credit Ya!!!
