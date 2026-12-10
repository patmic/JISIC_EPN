#!/usr/bin/env node
/**
 * JISIC 2027 · Servidor del sitio + API de votación temática (JavaScript / Node.js).
 *
 * Sin dependencias ni base de datos: usa solo módulos integrados de Node
 * y guarda los votos en un archivo de texto (storage/database/votos.jsonl,
 * una línea JSON por voto). Requiere Node.js >= 18.
 *
 *   node backend/server.js        ->  http://127.0.0.1:8791
 *
 * Variables de entorno (opcionales):
 *   JISIC_HOST         host de escucha             (127.0.0.1)
 *   JISIC_PORT         puerto                      (8791)
 *   JISIC_VOTES        archivo de votos            (storage/database/votos.jsonl)
 *   VOTE_OPENS         apertura ISO-8601           (2026-12-09T00:00:00-05:00)
 *   VOTE_CLOSES        cierre ISO-8601             (2027-01-30T23:59:59-05:00)
 *   VOTE_IP_CAP        votos máx. por red (IP)     (8)
 *   JISIC_TRUST_PROXY  1 = leer IP real de X-Forwarded-For (solo tras proxy propio)
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..");
const FRONTEND = path.join(ROOT, "frontend");
const VOTES_FILE = process.env.JISIC_VOTES || path.join(ROOT, "storage", "database", "votos.jsonl");
const HOST = process.env.JISIC_HOST || "127.0.0.1";
const PORT = parseInt(process.env.JISIC_PORT || "8791", 10);
const OPENS = new Date(process.env.VOTE_OPENS || "2026-12-09T00:00:00-05:00");
const CLOSES = new Date(process.env.VOTE_CLOSES || "2027-01-30T23:59:59-05:00");
const IP_CAP = parseInt(process.env.VOTE_IP_CAP || "8", 10);
const TRUST_PROXY = process.env.JISIC_TRUST_PROXY === "1";

const OPTIONS = [
  { id: "a", label: "El poder de crear con IA" },
  { id: "b", label: "Cuando las ideas cobran vida con IA" },
  { id: "c", label: "IA que construye, tecnologías que transforman" },
  { id: "d", label: "Uniendo talento, IA e Industria" },
];
const OPTION_IDS = new Set(OPTIONS.map((o) => o.id));

// ───────────────────────── almacenamiento en archivo ─────────────────────────
fs.mkdirSync(path.dirname(VOTES_FILE), { recursive: true });
const SALT_FILE = path.join(path.dirname(VOTES_FILE), ".vote_salt");
if (!fs.existsSync(SALT_FILE)) fs.writeFileSync(SALT_FILE, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
const SALT = fs.readFileSync(SALT_FILE, "utf8").trim();
const h = (v) => crypto.createHash("sha256").update(SALT + "|" + v).digest("hex");

/** votos en memoria: { id, opt, ip (hash), ts, tk:[hashes] } — sin ubicación ni datos personales */
const votes = [];
const tokenToVote = new Map();   // hash de token -> voto
const ipCount = new Map();       // hash de IP -> nº de votos

function indexVote(v) {
  votes.push(v);
  v.tk.forEach((t) => tokenToVote.set(t, v));
  ipCount.set(v.ip, (ipCount.get(v.ip) || 0) + 1);
}

if (fs.existsSync(VOTES_FILE)) {
  fs.readFileSync(VOTES_FILE, "utf8").split("\n").forEach((line) => {
    if (!line.trim()) return;
    try { const v = JSON.parse(line); if (OPTION_IDS.has(v.opt)) indexVote(v); } catch (_) { /* línea dañada: se ignora */ }
  });
}
let nextId = votes.reduce((m, v) => Math.max(m, v.id), 0) + 1;

// ───────────────────────── utilidades ─────────────────────────
const windowStatus = () => {
  const t = Date.now();
  return t < OPENS.getTime() ? "upcoming" : t > CLOSES.getTime() ? "closed" : "open";
};

const rate = new Map();
function rateLimited(key, limit = 20, perMs = 60000) {
  const t = Date.now();
  const arr = (rate.get(key) || []).filter((x) => t - x < perMs);
  if (arr.length >= limit) { rate.set(key, arr); return true; }
  arr.push(t); rate.set(key, arr);
  if (rate.size > 5000) rate.clear();
  return false;
}

// ───────────────────────── estado / resultados ─────────────────────────
let cache = { key: "", data: null };

function aggregate() {
  const hour = Math.floor(Date.now() / 3600000);
  const key = votes.length + ":" + hour;
  if (cache.key === key) return cache.data;

  const counts = {}; OPTIONS.forEach((o) => { counts[o.id] = 0; });
  const trend = {}; OPTIONS.forEach((o) => { trend[o.id] = new Array(24).fill(0); });
  const baseMs = (hour - 23) * 3600000;

  votes.forEach((v) => {
    counts[v.opt]++;
    const idx = Math.floor((Date.parse(v.ts) - baseMs) / 3600000);
    if (idx >= 0 && idx < 24) trend[v.opt][idx]++;
  });

  const total = votes.length;
  const data = {
    total,
    options: OPTIONS.map((o) => ({ id: o.id, label: o.label, votes: counts[o.id],
      pct: total ? Math.round((1000 * counts[o.id]) / total) / 10 : 0 })),
    recent: votes.slice(-12).reverse().map((v) => ({ id: v.id, opt: v.opt, ts: v.ts })),
    trend,
  };
  cache = { key, data };
  return data;
}

function buildState(tokenHashes = []) {
  const a = aggregate();
  let my = null;
  for (const t of tokenHashes) { const v = tokenToVote.get(t); if (v) { my = v.opt; break; } }
  return {
    status: windowStatus(),
    opens_at: OPENS.toISOString(), closes_at: CLOSES.toISOString(),
    server_time: new Date().toISOString(),
    ...a, my_vote: my,
  };
}

// ───────────────────────── HTTP ─────────────────────────
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml", ".woff2": "font/woff2", ".woff": "font/woff", ".mp4": "video/mp4",
  ".webm": "video/webm", ".mp3": "audio/mpeg", ".pdf": "application/pdf",
};

function clientIp(req) {
  if (TRUST_PROXY) {
    const x = req.headers["x-forwarded-for"];
    if (x) return String(x).split(",")[0].trim();
  }
  let ip = req.socket.remoteAddress || "";
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

function cookieToken(req) {
  const m = /(?:^|;\s*)jisic_vid=([A-Za-z0-9]{16,64})/.exec(req.headers.cookie || "");
  return m ? m[1] : null;
}

function sendJson(res, code, obj, setCookie) {
  const body = JSON.stringify(obj);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (setCookie) headers["Set-Cookie"] = `jisic_vid=${setCookie}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
  res.writeHead(code, headers);
  res.end(body);
}

function readJson(req, max = 2048) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > max) { reject(new Error("too_large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (_) { res.writeHead(400); return res.end(); }
  if (rel.includes("\0")) { res.writeHead(400); return res.end(); }
  let file = path.normalize(path.join(FRONTEND, rel));
  if (file !== FRONTEND && !file.startsWith(FRONTEND + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, "index.html");
    fs.stat(file, (err2, st2) => {
      if (err2 || !st2.isFile()) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("404 No encontrado"); }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Content-Length": st2.size, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
}

async function handleVote(req, res) {
  const status = windowStatus();
  if (status !== "open") return sendJson(res, 403, { error: status });

  let data, option, bodyTok;
  try {
    data = await readJson(req);
    option = data.option; bodyTok = String(data.token || "");
    if (!OPTION_IDS.has(option) || bodyTok.length < 16 || bodyTok.length > 64) throw new Error("bad");
  } catch (_) { return sendJson(res, 400, { error: "bad_request" }); }

  // anti-bot: campo trampa y tiempo mínimo en la página
  if (data.hp || (parseInt(data.dwell, 10) || 0) < 600) return sendJson(res, 400, { error: "bad_request" });

  const ip = clientIp(req), ipHash = h("ip:" + ip);
  if (rateLimited(ipHash)) return sendJson(res, 429, { error: "rate_limited" });

  const ck = cookieToken(req);
  const newCookie = ck ? null : crypto.randomBytes(16).toString("hex");
  const th = [...new Set([bodyTok, ck || newCookie])].map(h);

  if (th.some((t) => tokenToVote.has(t))) return sendJson(res, 409, { error: "already_voted", state: buildState(th) }, newCookie);
  if ((ipCount.get(ipHash) || 0) >= IP_CAP) return sendJson(res, 429, { error: "ip_limit" });

  // Todo es síncrono (Node es monohilo): la comprobación y el guardado son atómicos.
  if (th.some((t) => tokenToVote.has(t))) return sendJson(res, 409, { error: "already_voted", state: buildState(th) }, newCookie);
  const v = { id: nextId, opt: option, ip: ipHash, ts: new Date().toISOString(), tk: th };
  try {
    fs.appendFileSync(VOTES_FILE, JSON.stringify(v) + "\n");   // primero al disco…
  } catch (e) {
    console.error("no se pudo guardar el voto:", e.message);
    return sendJson(res, 500, { error: "server_error" });
  }
  nextId++; indexVote(v);                                        // …y luego a memoria
  return sendJson(res, 200, { ok: true, state: buildState(th) }, newCookie);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://localhost");
    if (u.pathname === "/api/votacion/estado" && req.method === "GET") {
      const tok = (u.searchParams.get("t") || "").slice(0, 64);
      const ck = cookieToken(req);
      const hashes = [...new Set([tok, ck].filter((x) => x && x.length >= 16))].map(h);
      return sendJson(res, 200, buildState(hashes), ck ? null : crypto.randomBytes(16).toString("hex"));
    }
    if (u.pathname === "/api/votacion/votar" && req.method === "POST") return await handleVote(req, res);
    if (u.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "not_found" });
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, u.pathname === "/" ? "/index.html" : u.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: "server_error" }); else res.end();
  }
});

const fmtDate = (d) => d.toLocaleDateString("es-EC", { timeZone: "America/Guayaquil" });
server.listen(PORT, HOST, () => {
  console.log(`JISIC · http://${HOST}:${PORT}  ·  votación ${windowStatus()}  (${fmtDate(OPENS)} → ${fmtDate(CLOSES)})` +
    `  ·  ${votes.length} votos  ·  archivo: ${VOTES_FILE}`);
});
process.on("SIGINT", () => { server.close(); process.exit(0); });
