/**
 * dsh-fleet-switch host entry (DSH 0.4).
 * Endpoints under /dsh-fleet-switch/api:
 *   GET  state                      - remotes + online probe + gateway status
 *   POST add-remote                 - { name, origin, token?, insecure? }
 *   POST remove-remote              - { id }
 *   POST set-insecure               - { id, insecure }
 *   GET  remote-live?id=            - proxy remote fresh status
 *   POST remote-restart             - { id }
 *   POST set-serve-token            - { token }
 *   POST set-gateway                - { enabled, port?, host? }
 *   GET  local-live / local-sessions / local-session-content
 *   GET  local-fresh                - local newest session mtime
 *   GET  fresh/sessions/session-content (token-gated, Bearer or ?token=)
 *   POST restart-remote             - token-gated self restart
 * Security: every route is protected by DSH web authentication (login cookie);
 * management POST routes additionally require same-origin. Works when dsh web
 * binds to a LAN address. Remote tokens stay host-side and are sent as
 * Authorization Bearer; no shell execution by default; gateway is opt-in and
 * binds 127.0.0.1 by default.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, readdirSync, cpSync, rmSync, mkdtempSync, createWriteStream, appendFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect } from 'node:net';
import { zstdDecompressSync } from 'node:zlib';

export const name = 'dsh-fleet-switch';
const VERSION = '0.4.3';
let pluginCtx = null;
const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));
const UPDATE_REPO = 'wbingfu/dsh-fleet-switch';
const SESSION_ID_RE = /^(?:session-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GATEWAY_DEFAULT_PORT = 33181;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function homeDir() { const v = process.env.DSH_HOME; return v && v.trim() ? v : join(homedir(), '.dsh'); }
function configFile() { return join(homeDir(), 'dsh-fleet-switch.json'); }
function defaultConfig() { return { remotes: [], serveToken: '', autoUpdate: false, gateway: { enabled: false, host: '127.0.0.1', port: GATEWAY_DEFAULT_PORT } }; }
let config = null;
let gatewayServer = null;
let activeWebServer = null;
const upgradeDisposers = new Map();
function ensureProxyUpgrade(webServer, id) { if (!webServer || upgradeDisposers.has(id)) return; const dispose = webServer.registerUpgrade({ kind: 'exact', path: PROXY_PREFIX + '/' + id + '/api/remote.mux', handler: (req, socket, head) => { const remote = findRemote(id); if (remote) proxyUpgrade(req, socket, head, remote); else { try { socket.destroy(); } catch {} } } }); upgradeDisposers.set(id, dispose); }
let gatewayInfo = { running: false, host: null, port: null, error: null };
function loadConfig() {
  if (config) return config;
  try {
    const raw = JSON.parse(readFileSync(configFile(), 'utf8'));
    config = { ...defaultConfig(), ...raw, remotes: Array.isArray(raw?.remotes) ? raw.remotes : [],
      gateway: { ...defaultConfig().gateway, ...(raw?.gateway && typeof raw.gateway === 'object' ? raw.gateway : {}) },
      serveToken: typeof raw?.serveToken === 'string' ? raw.serveToken : '',
      autoUpdate: raw?.autoUpdate === true };
  } catch { config = defaultConfig(); }
  return config;
}
function saveConfig() {
  const file = configFile(), tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
}
function sendJson(res, status, payload) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(payload)); }
function sameOrigin(req) { const origin = req.headers.origin, host = req.headers.host; if (!origin || !host) return false; try { return new URL(origin).host === host; } catch { return false; } }
function guardPost(req, res) {
  if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); res.end(); return false; }
  if (!sameOrigin(req)) { sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' }); return false; }
  return true;
}
function guardLocalGet(req, res) {
  if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return false; }
  return true;
}
function queryParam(req, name) { try { return new URL(req.url ?? '/', 'http://localhost').searchParams.get(name) ?? ''; } catch { return ''; } }
async function readJsonBody(req, maxBytes = 16384) {
  const chunks = []; let size = 0;
  for await (const c of req) { const b = Buffer.isBuffer(c) ? c : Buffer.from(c); size += b.length; if (size > maxBytes) throw new Error('request body too large'); chunks.push(b); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function constantTimeEquals(a, b) { const x = createHash('sha256').update(String(a)).digest(); const y = createHash('sha256').update(String(b)).digest(); return timingSafeEqual(x, y); }
function normalizeOrigin(input) {
  const value = String(input ?? '').trim();
  if (!/^https?:\/\//i.test(value)) throw new Error('origin must start with http:// or https://');
  const url = new URL(value); if (!url.hostname) throw new Error('origin needs a host');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http(s) origins are supported');
  url.hash = ''; url.search = ''; return url.toString().replace(/\/+$/, '');
}
function findRemote(id) { return loadConfig().remotes.find((r) => r.id === id); }
function remoteTokenFromReq(req) {
  const auth = req.headers.authorization; if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return queryParam(req, 'token');
}
async function remoteFetch(remote, path, params) {
  const url = new URL(`${remote.origin}/dsh-fleet-switch/api/${path}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { 'user-agent': 'dsh-fleet-switch/' + VERSION, accept: 'application/json' };
    if (remote.token) headers.authorization = 'Bearer ' + remote.token;
    const res = await fetch(url.href, { headers, signal: controller.signal });
    const text = await res.text(); let payload = null; try { payload = JSON.parse(text); } catch {}
    if (!res.ok || !payload) throw new Error(payload?.error ?? ('remote HTTP ' + res.status));
    return payload;
  } finally { clearTimeout(timer); }
}
function tokenOk(provided) {
  const cfg = loadConfig();
  if (!cfg.serveToken) return { ok: false, code: 403, error: 'session serving is disabled' };
  if (!provided) return { ok: false, code: 403, error: 'missing session token' };
  return constantTimeEquals(provided, cfg.serveToken) ? { ok: true } : { ok: false, code: 403, error: 'invalid session token' };
}
function enumerateSessionFiles() {
  const root = join(homeDir(), 'sessions'); if (!existsSync(root)) return [];
  const found = [];
  for (const ws of readdirSync(root, { withFileTypes: true })) {
    if (!ws.isDirectory()) continue;
    const wsDir = join(root, ws.name); let entries; try { entries = readdirSync(wsDir, { withFileTypes: true }); } catch { continue; }
    for (const s of entries) {
      if (!s.isDirectory()) continue;
      const dir = join(wsDir, s.name), zstd = join(dir, 'session.jsonl.zstd'), plain = join(dir, 'session.jsonl');
      const ext = existsSync(zstd) ? '.zstd' : existsSync(plain) ? '' : null;
      if (ext === null) continue;
      found.push({ id: s.name, dir, file: ext === '.zstd' ? zstd : plain, ext });
    }
  }
  return found;
}
function frameStarts(buf) { const starts = []; for (let i = 0; i + 4 <= buf.length; i += 1) if (buf[i] === ZSTD_MAGIC[0] && buf[i+1] === ZSTD_MAGIC[1] && buf[i+2] === ZSTD_MAGIC[2] && buf[i+3] === ZSTD_MAGIC[3]) starts.push(i); return starts; }
function decompressLogFile(buf, ext) {
  if (ext !== '.zstd') return buf.toString('utf8');
  const starts = frameStarts(buf);
  if (starts.length === 0) { try { return zstdDecompressSync(buf).toString('utf8'); } catch { return ''; } }
  const chunks = [];
  for (let i = 0; i < starts.length; i += 1) { try { chunks.push(zstdDecompressSync(buf.subarray(starts[i], i + 1 < starts.length ? starts[i+1] : buf.length))); } catch {} }
  return Buffer.concat(chunks).toString('utf8');
}
function parseLog(text) { const rows = []; let header; for (const line of text.split(/\r?\n/)) { if (!line) continue; let rec; try { rec = JSON.parse(line); } catch { continue; } if (rec && rec.type === 'session') { if (header === undefined) header = rec; continue; } if (rec && typeof rec === 'object') rows.push(rec); } return { header, rows }; }
function readSessionFile(session) { return parseLog(decompressLogFile(readFileSync(session.file), session.ext)); }
function contentBlocksText(content, wanted) { if (!Array.isArray(content)) return ''; return content.filter((b) => b && b.type === wanted && typeof b.text === 'string').map((b) => b.text).join('\n'); }
function buildTranscript(rows) {
  const items = []; let title;
  for (const row of rows) {
    const type = row.type, data = row.data ?? {}, time = row.time !== undefined ? Number(row.time) : null, seq = row.seq !== undefined ? Number(row.seq) : null;
    if (type === 'session/title' && data?.title) title = data.title;
    else if (type === 'user/message') { const text = contentBlocksText(data?.content, 'text'); if (text) items.push({ kind: 'user', seq, time, text: text.slice(0, 40000) }); }
    else if (type === 'assistant/message') { const message = data?.message ?? {}, content = message?.content; items.push({ kind: 'assistant', seq, time, text: contentBlocksText(content, 'text').slice(0, 200000), reasoning: contentBlocksText(content, 'reasoning').slice(0, 12000) }); }
    else if (type === 'tool/call') items.push({ kind: 'tool', seq, time, name: String(data?.name ?? '').slice(0, 120), args: typeof data?.arguments === 'string' ? data.arguments.slice(0, 4000) : '' });
    else if (type === 'tool/result') items.push({ kind: 'tool-result', seq, time, preview: String(data?.message?.content?.[0]?.text ?? '').slice(0, 6000) });
  }
  return { title: title ?? null, items, truncated: false };
}
function headerSummary(header, session) { let stat; try { stat = statSync(session.file); } catch { return null; } return { id: session.id, createdAt: typeof header?.createdAt === 'number' ? header.createdAt : null, cwd: header?.cwd ?? undefined, fileModifiedMs: stat.mtimeMs, bytes: stat.size }; }
function sessionsIndexPayload(includeTitles) {
  const sessions = [];
  for (const s of enumerateSessionFiles()) {
    try { const parsed = readSessionFile(s); const row = headerSummary(parsed.header, s); if (!row) continue; if (includeTitles) { const t = (parsed.rows || []).reduce((last, r) => (r?.type === 'session/title' && r?.data?.title ? r.data.title : last), null); row.title = t || undefined; } sessions.push(row); } catch {}
  }
  sessions.sort((a, b) => b.fileModifiedMs - a.fileModifiedMs);
  return { ok: true, sessions };
}
function sessionContentPayload(id) {
  if (!SESSION_ID_RE.test(id)) return { ok: false, error: 'invalid session id' };
  const s = enumerateSessionFiles().find((e) => e.id === id); if (!s) return { ok: false, error: 'session not found' };
  try { const parsed = readSessionFile(s); return { ok: true, ...buildTranscript(parsed.rows) }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}

const probeCache = new Map();
async function probeOrigin(origin) {
  const key = String(origin || '');
  const hit = probeCache.get(key);
  if (hit && Date.now() - hit.at < 15000) return hit.value;
  const start = Date.now();
  let value;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(new URL(key + '/').href, { method: 'GET', redirect: 'manual', signal: controller.signal });
      try { await res.text(); } catch (e) {}
      value = { online: res.status < 500, status: res.status, ms: Date.now() - start };
    } finally { clearTimeout(timer); }
  } catch (e) { value = { online: false, ms: Date.now() - start, error: String(e?.message ?? e) }; }
  probeCache.set(key, { at: Date.now(), value: value });
  if (probeCache.size > 200) { const first = probeCache.keys().next().value; if (first !== undefined) probeCache.delete(first); }
  return value;
}
function relaunchScriptContent(webPort) {
  const nodeExe = process.execPath, binJs = process.argv[1] ?? '';
  const args = JSON.stringify(process.argv.length > 2 ? process.argv.slice(2) : ['web']);
  const cwd = process.cwd(), pid = process.pid;
  const log = join(homeDir(), 'dsh-fleet-switch-restart-' + pid + '.log');
  const probeUrl = 'http://127.0.0.1:' + (Number(webPort) || 3080) + '/';
  return [
    "import { spawn } from 'node:child_process';",
    "import { appendFileSync } from 'node:fs';",
    'const log = ' + JSON.stringify(log) + ';',
    'const parentPid = ' + pid + ';',
    'const nodeExe = ' + JSON.stringify(nodeExe) + ';',
    'const binJs = ' + JSON.stringify(binJs) + ';',
    'const args = ' + args + ';',
    'const cwd = ' + JSON.stringify(cwd) + ';',
    'const probeUrl = ' + JSON.stringify(probeUrl) + ';',
    "const L = (m) => { try { appendFileSync(log, new Date().toISOString() + ' ' + m + '\\n'); } catch {} };",
    'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
    "await sleep(2500); try { process.kill(parentPid, 'SIGTERM'); } catch {} await sleep(1500); try { process.kill(parentPid, 'SIGKILL'); } catch {} await sleep(800);",
    'const child = spawn(nodeExe, [binJs, ...args], { cwd, detached: true, stdio: "ignore" }); child.unref();',
    'L("restart scheduled"); process.exit(0);',
  ].join('\n');
}
async function restartProcess(webPort) {
  const scriptPath = join(homeDir(), 'dsh-fleet-switch-restart-' + process.pid + '.mjs');
  writeFileSync(scriptPath, relaunchScriptContent(webPort), { encoding: 'utf8', mode: 0o600 });
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [scriptPath], { detached: true, stdio: 'ignore' });
  child.unref(); return { scheduled: true, pid: process.pid };
}


const PROXY_PREFIX = '/dsh-fleet-switch/proxy';
const proxyJars = new Map(); // remoteId -> Map(cookieName -> value)

function remoteBaseUrl(remote) { return remote.origin.replace(/\/+$/, ''); }
function storeJarCookies(remoteId, setCookies) {
  const list = Array.isArray(setCookies) ? setCookies : (setCookies ? [setCookies] : []);
  if (list.length === 0) return;
  let jar = proxyJars.get(remoteId);
  if (!jar) { jar = new Map(); proxyJars.set(remoteId, jar); }
  for (const c of list) {
    const pair = String(c).split(';', 1)[0];
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
function jarCookieHeader(remoteId) {
  const jar = proxyJars.get(remoteId);
  if (!jar || jar.size === 0) return '';
  return [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
}
function exchangeRemoteToken(remote) {
  return new Promise((resolve) => {
    if (!remote.token) { resolve(false); return; }
    try {
      const url = new URL(remoteBaseUrl(remote) + '/');
      url.searchParams.set('token', remote.token);
      const mod = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = mod({
        protocol: url.protocol, hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search, method: 'GET',
        headers: { host: url.host, accept: 'text/html', 'user-agent': 'dsh-fleet-switch/' + VERSION },
        rejectUnauthorized: remote.insecure !== true,
      }, (res) => {
        storeJarCookies(remote.id, res.headers['set-cookie']);
        res.resume();
        resolve((res.headers['set-cookie'] || []).length > 0);
      });
      req.on('error', () => resolve(false));
      req.end();
    } catch { resolve(false); }
  });
}
async function ensureRemoteSession(remote) {
  if (jarCookieHeader(remote.id)) return;
  await exchangeRemoteToken(remote);
}
function upstreamHeaders(remote, req, extra) {
  const base = new URL(remoteBaseUrl(remote));
  const headers = { ...req.headers };
  for (const k of ['host', 'cookie', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'origin', 'referer', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-user', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto']) delete headers[k];
  if (extra) Object.assign(headers, extra);
  headers.host = base.host;
  headers.origin = base.origin;
  headers.referer = base.href;
  const jar = jarCookieHeader(remote.id);
  if (jar) headers.cookie = jar;
  return headers;
}
function rewriteLocation(loc, remote) {
  if (!loc) return loc;
  try {
    const base = new URL(remoteBaseUrl(remote) + '/');
    const abs = new URL(loc, base);
    if (abs.origin === base.origin) return PROXY_PREFIX + '/' + remote.id + '/' + abs.pathname.replace(/^\/+/, '') + abs.search + abs.hash;
    return loc;
  } catch { return loc; }
}

function proxyRemoteRequest(remote, req, res, restPath) {
  const send = (attempt) => {
    const target = new URL(restPath + (req.url && req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''), remoteBaseUrl(remote) + '/');
    const mod = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const headers = upstreamHeaders(remote, req, null);
    const upstreamReq = mod({
      protocol: target.protocol, hostname: target.hostname, port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search, method: req.method, headers,
      rejectUnauthorized: remote.insecure !== true,
    }, (upstreamRes) => {
      if (upstreamRes.statusCode === 401 && attempt === 0 && remote.token) {
        upstreamRes.resume();
        proxyJars.delete(remote.id);
        exchangeRemoteToken(remote).then(() => send(1));
        return;
      }
      storeJarCookies(remote.id, upstreamRes.headers['set-cookie']);
      const out = { ...upstreamRes.headers };
      delete out['x-frame-options'];
      delete out['content-security-policy'];
      delete out['content-security-policy-report-only'];
      delete out['cross-origin-opener-policy'];
      delete out['cross-origin-embedder-policy'];
      delete out['content-length'];
      delete out['transfer-encoding'];
      delete out['connection'];
      delete out['set-cookie'];
      if (out['location'] && typeof out['location'] === 'string') out['location'] = rewriteLocation(out['location'], remote);
      upstreamRes.on('error', () => { try { res.destroy(); } catch {} });
      res.writeHead(upstreamRes.statusCode || 502, out);
      upstreamRes.pipe(res);
    });
    upstreamReq.on('error', (e) => { try { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('upstream error: ' + String(e?.message ?? e)); } catch {} });
    req.pipe(upstreamReq);
    req.on('aborted', () => { try { upstreamReq.destroy(); } catch {} });
  };
  ensureRemoteSession(remote).then(() => send(0)).catch(() => send(0));
}

async function proxyHandler(req, res) {
  try {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const prefix = PROXY_PREFIX + '/';
    if (!u.pathname.startsWith(prefix)) { res.writeHead(404); res.end('not found'); return; }
    const rest = u.pathname.slice(prefix.length);
    const idx = rest.indexOf('/');
    if (idx === -1) { res.writeHead(302, { location: prefix + rest + '/' + (u.search || '') }); res.end(); return; }
    const id = decodeURIComponent(rest.slice(0, idx));
    const remote = findRemote(id);
    if (!remote) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('remote not found'); return; }
    const restPath = '/' + rest.slice(idx + 1);
    proxyRemoteRequest(remote, req, res, restPath);
  } catch (e) { try { res.writeHead(500); res.end(String(e?.message ?? e)); } catch {} }
}

async function proxyUpgrade(req, socket, head, remote) {
  try {
    await ensureRemoteSession(remote);
    const u = new URL(req.url ?? '/', 'http://localhost');
    const prefix = PROXY_PREFIX + '/' + remote.id + '/';
    const restPath = u.pathname.startsWith(prefix) ? '/' + u.pathname.slice(prefix.length) : '/';
    const base = new URL(remoteBaseUrl(remote));
    const target = new URL(restPath + u.search, base);
    const mod = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const headers = upstreamHeaders(remote, req, { connection: 'Upgrade', upgrade: req.headers.upgrade || 'websocket' });
    const upstreamReq = mod({
      protocol: target.protocol, hostname: target.hostname, port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search, method: 'GET', headers,
      rejectUnauthorized: remote.insecure !== true,
    });
    upstreamReq.on('upgrade', (upRes, upSocket, upHead) => {
      const lines = ['HTTP/1.1 ' + (upRes.statusCode || 101) + ' ' + (upRes.statusMessage || 'Switching Protocols')];
      for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(upRes.rawHeaders[i] + ': ' + upRes.rawHeaders[i + 1]);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      if (upHead && upHead.length) socket.write(upHead);
      upSocket.pipe(socket); socket.pipe(upSocket);
      socket.on('error', () => { try { upSocket.destroy(); } catch {} });
      upSocket.on('error', () => { try { socket.destroy(); } catch {} });
    });
    upstreamReq.on('response', (upRes) => {
      const lines = ['HTTP/1.1 ' + upRes.statusCode + ' ' + (upRes.statusMessage || '')];
      for (let i = 0; i < upRes.rawHeaders.length; i += 2) lines.push(upRes.rawHeaders[i] + ': ' + upRes.rawHeaders[i + 1]);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      upRes.pipe(socket);
    });
    upstreamReq.on('error', () => { try { socket.destroy(); } catch {} });
    upstreamReq.end();
  } catch { try { socket.destroy(); } catch {} }
}

function normalizeGatewayHost(input) {
  const h = String(input ?? '').trim() || '127.0.0.1';
  const loopbackOnly = h === '127.0.0.1' || h === '::1' || h === 'localhost' || h === '::ffff:127.0.0.1';
  if (!loopbackOnly) throw new Error('gateway host must be a loopback address (127.0.0.1 / ::1 / localhost)');
  return h === 'localhost' ? '127.0.0.1' : h;
}
function normalizeGatewayPort(input, prev) {
  const n = Number(input);
  if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
  return prev || GATEWAY_DEFAULT_PORT;
}
function stopGateway() {
  if (gatewayServer) { try { gatewayServer.close(); } catch {} gatewayServer = null; }
  gatewayInfo = { running: false, host: null, port: null, error: null };
}
function startGateway(host, port) {
  stopGateway();
  try {
    const server = createServer(async (req, res) => {
      try {
        const u = new URL(req.url ?? '/', 'http://localhost');
        if (req.method === 'GET' && u.pathname === '/dsh-fleet-switch/api/fresh') {
          const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
          let newest = 0; for (const s of enumerateSessionFiles()) { try { const m = statSync(s.file).mtimeMs; if (m > newest) newest = m; } catch {} }
          sendJson(res, 200, { ok: true, newestLocal: newest }); return;
        }
        if (req.method === 'GET' && u.pathname === '/dsh-fleet-switch/api/sessions') {
          const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
          sendJson(res, 200, sessionsIndexPayload(u.searchParams.get('includeTitles') === '1')); return;
        }
        if (req.method === 'GET' && u.pathname === '/dsh-fleet-switch/api/session-content') {
          const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
          const p = sessionContentPayload(u.searchParams.get('id') ?? ''); sendJson(res, p.ok ? 200 : 404, p); return;
        }
        sendJson(res, 404, { ok: false, error: 'not found' });
      } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    server.on('error', (e) => { gatewayInfo = { running: false, host, port, error: String(e?.message ?? e) }; });
    server.listen(port, host, () => { gatewayInfo = { running: true, host, port, error: null }; });
    gatewayServer = server;
  } catch (e) { gatewayInfo = { running: false, host, port, error: String(e?.message ?? e) }; }
}

// ---- plugin update (GitHub release check + optional auto / manual apply) ----
let updateState = { checkedAt: 0, latest: null, releaseUrl: null, hasUpdate: false, error: null, updating: false, lastUpdate: null };

function parseVersion(v) { return String(v || '').replace(/^v/i, '').split(/[.\-+]/).slice(0, 3).map(function (n) { return parseInt(n, 10) || 0; }); }
function compareVersion(a, b) { const x = parseVersion(a), y = parseVersion(b); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d !== 0) return d > 0 ? 1 : -1; } return 0; }
function readPluginVersion() { try { return String(JSON.parse(readFileSync(join(PLUGIN_ROOT, 'package.json'), 'utf8')).version || '').replace(/^v/i, ''); } catch { return VERSION; } }

async function httpsGetText(url, timeoutMs = 8000, redirects = 3) {
  if (typeof fetch === 'function') {
    try {
      const ac = new AbortController();
      const timer = setTimeout(function () { ac.abort(); }, Math.min(timeoutMs, 7000));
      try {
        const res = await fetch(url, { method: 'GET', headers: { 'user-agent': 'dsh-fleet-switch/' + VERSION, accept: 'application/json,text/plain,*/*' }, redirect: 'follow', signal: ac.signal });
        const text = await res.text();
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return text;
      } finally { clearTimeout(timer); }
    } catch (e) { /* fall back to direct httpsRequest below */ }
  }
  return new Promise(function (resolve, reject) {
    let done = false;
    const fail = function (e) { if (!done) { done = true; reject(e); } };
    try {
      const req = httpsRequest(url, { method: 'GET', headers: { 'user-agent': 'dsh-fleet-switch/' + VERSION, accept: 'application/json,text/plain,*/*' }, timeout: timeoutMs }, function (res) {
        const code = res.statusCode || 0;
        if ((code === 301 || code === 302 || code === 303 || code === 307 || code === 308) && res.headers.location && redirects > 0) { res.resume(); httpsGetText(new URL(res.headers.location, url).href, timeoutMs, redirects - 1).then(resolve, reject); return; }
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () { if (done) return; done = true; const text = Buffer.concat(chunks).toString('utf8'); if (code >= 400) reject(new Error('HTTP ' + code)); else resolve(text); });
        res.on('error', fail);
      });
      req.on('timeout', function () { req.destroy(new Error('request timeout')); });
      req.on('error', fail);
      req.end();
    } catch (e) { fail(e); }
  });
}

async function httpsDownload(url, dest, timeoutMs = 90000, redirects = 3) {
  if (typeof fetch === 'function') {
    try {
      const ac = new AbortController();
      const timer = setTimeout(function () { ac.abort(); }, Math.min(timeoutMs, 90000));
      try {
        const res = await fetch(url, { method: 'GET', headers: { 'user-agent': 'dsh-fleet-switch/' + VERSION, accept: '*/*' }, redirect: 'follow', signal: ac.signal });
        if (!res.ok) throw new Error('download HTTP ' + res.status);
        const buf = Buffer.from(await res.arrayBuffer());
        writeFileSync(dest, buf);
        return dest;
      } finally { clearTimeout(timer); }
    } catch (e) { /* fall back to direct httpsRequest below */ }
  }
  return new Promise(function (resolve, reject) {
    let done = false;
    const fail = function (e) { if (!done) { done = true; reject(e); } };
    try {
      const req = httpsRequest(url, { method: 'GET', headers: { 'user-agent': 'dsh-fleet-switch/' + VERSION, accept: '*/*' }, timeout: timeoutMs }, function (res) {
        const code = res.statusCode || 0;
        if ((code === 301 || code === 302 || code === 303 || code === 307 || code === 308) && res.headers.location && redirects > 0) { res.resume(); httpsDownload(new URL(res.headers.location, url).href, dest, timeoutMs, redirects - 1).then(resolve, reject); return; }
        if (code >= 400) { res.resume(); fail(new Error('download HTTP ' + code)); return; }
        const out = createWriteStream(dest);
        out.on('error', fail);
        out.on('finish', function () { if (!done) { done = true; resolve(dest); } });
        res.on('error', fail);
        res.pipe(out);
      });
      req.on('timeout', function () { req.destroy(new Error('download timeout')); });
      req.on('error', fail);
      req.end();
    } catch (e) { fail(e); }
  });
}

async function fetchLatestVersion() {
  try {
    const data = JSON.parse(await httpsGetText('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', 8000));
    const tag = String(data.tag_name || '').trim();
    if (tag) return { latest: tag.replace(/^v/i, ''), releaseUrl: data.html_url || ('https://github.com/' + UPDATE_REPO + '/releases/tag/' + tag) };
  } catch (e) { /* fall through to raw package.json */ }
  const pkg = JSON.parse(await httpsGetText('https://raw.githubusercontent.com/' + UPDATE_REPO + '/main/package.json', 8000));
  const ver = String(pkg.version || '').trim();
  if (!ver) throw new Error('no version found');
  return { latest: ver.replace(/^v/i, ''), releaseUrl: 'https://github.com/' + UPDATE_REPO + '/releases' };
}

async function refreshUpdateInfo() {
  try {
    const info = await fetchLatestVersion();
    updateState.checkedAt = Date.now();
    updateState.latest = info.latest;
    updateState.releaseUrl = info.releaseUrl;
    updateState.hasUpdate = compareVersion(info.latest, VERSION) > 0;
    updateState.error = null;
  } catch (e) {
    updateState.checkedAt = Date.now();
    updateState.error = String(e && e.message ? e.message : e);
  }
  return updateState;
}

async function performPluginUpdate() {
  if (updateState.updating) throw new Error('update already in progress');
  updateState.updating = true;
  try {
    const info = await refreshUpdateInfo();
    if (!info.latest) throw new Error(info.error || 'version check failed');
    if (!info.hasUpdate) return updateState;
    const target = info.latest;
    let method = '';
    let gitErr = null;
    if (existsSync(join(PLUGIN_ROOT, '.git'))) {
      const r = spawnSync('git', ['-C', PLUGIN_ROOT, 'pull', '--ff-only', '--quiet'], { timeout: 60000, encoding: 'utf8' });
      if (r.status === 0) {
        const after = readPluginVersion();
        if (compareVersion(after, VERSION) > 0) method = 'git';
        else gitErr = 'git pull finished but version did not change';
      } else {
        gitErr = String(r.stderr || r.stdout || ('git exit ' + r.status)).slice(0, 200);
      }
    }
    if (!method) {
      const dir = mkdtempSync(join(tmpdir(), 'dsh-fleet-switch-'));
      try {
        const tgz = join(dir, 'update.tgz');
        await httpsDownload('https://codeload.github.com/' + UPDATE_REPO + '/tar.gz/refs/tags/v' + target, tgz, 90000);
        const extr = spawnSync('tar', ['-xzf', tgz, '-C', dir], { timeout: 60000, encoding: 'utf8' });
        if (extr.status !== 0) throw new Error('tar extract failed: ' + String(extr.stderr || '').slice(0, 200));
        const extracted = readdirSync(dir).find(function (n) { try { return n.startsWith('dsh-fleet-switch-') && statSync(join(dir, n)).isDirectory(); } catch { return false; } });
        if (!extracted) throw new Error('extracted source dir not found');
        const src = join(dir, extracted);
        for (const item of ['package.json', 'lib', 'client', 'locale', 'README.md', 'LICENSE', 'cordis.patch.yml', 'icon.svg']) {
          const from = join(src, item);
          if (existsSync(from)) cpSync(from, join(PLUGIN_ROOT, item), { recursive: true, force: true });
        }
        method = 'tarball';
      } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
    }
    const after = readPluginVersion();
    updateState.lastUpdate = { ok: true, version: after, method: method, from: VERSION, at: Date.now() };
    updateState.hasUpdate = compareVersion(target, after) > 0;
    updateState.latest = after;
    updateState.error = null;
    return updateState;
  } catch (e) {
    updateState.lastUpdate = { ok: false, error: String(e && e.message ? e.message : e), at: Date.now() };
    throw e;
  } finally {
    updateState.updating = false;
  }
}


async function autoUpdateTick() {
  try {
    const cfg = loadConfig();
    const info = await refreshUpdateInfo();
    if (cfg.autoUpdate === true && info.hasUpdate && !updateState.updating) {
      try {
        const up = await performPluginUpdate();
        if (up && up.lastUpdate && up.lastUpdate.ok) { try { await prepareSelfReload(); } catch {} }
      } catch {}
    }
  } catch {}
}

// Hot-reload this plugin's host module in-process without restarting DSH.
// Clears the loader ESM cache, imports the new file, then disposes and recreates this plugin's fiber.
function hotReloadLog(msg) { try { appendFileSync(join(homeDir(), 'dsh-fleet-switch-hot-reload.log'), new Date().toISOString() + ' ' + String(msg) + '\n'); } catch {} }
async function prepareSelfReload() {
  try {
    const ctx = pluginCtx;
    if (!ctx) return { ok: false, error: 'plugin context unavailable' };
    const loader = ctx.loader ?? (typeof ctx.get === 'function' ? ctx.get('loader') : null);
    const registry = ctx.registry ?? (typeof ctx.get === 'function' ? ctx.get('registry') : null);
    if (!loader || typeof loader.entries !== 'function') return { ok: false, error: 'loader unavailable' };
    if (!registry || typeof registry.plugin !== 'function') return { ok: false, error: 'registry unavailable' };
    let entry = null;
    for (const en of loader.entries()) {
      const o = en && en.options;
      if (o && !o.group && String(o.name || '') === 'dsh-fleet-switch' && en.fiber) { entry = en; break; }
    }
    if (!entry) return { ok: false, error: 'plugin loader entry not found' };
    if (!entry.parent || !entry.parent.tree || typeof entry.parent.tree.import !== 'function') return { ok: false, error: 'entry tree import unavailable' };
    const internal = loader.internal;
    const loadCache = internal && internal.loadCache;
    const backup = [];
    if (loadCache && typeof loadCache.keys === 'function') {
      for (const u of Map.prototype.keys.call(loadCache)) {
        if (typeof u !== 'string') continue;
        let dec = u;
        try { dec = decodeURIComponent(u); } catch {}
        const norm = dec.replace(/\\/g, '/');
        if (norm.includes('dsh-fleet-switch') && norm.endsWith('/lib/index.js')) {
          backup.push([u, loadCache.get(u)]);
          try { Map.prototype.delete.call(loadCache, u); } catch {}
        }
      }
    }
    const restoreCache = function () {
      for (const pair of backup) {
        try { if (pair[1] === undefined) Map.prototype.delete.call(loadCache, pair[0]); else Map.prototype.set.call(loadCache, pair[0], pair[1]); } catch {}
      }
    };
    let freshNs = null;
    let fresh = null;
    try {
      freshNs = await entry.parent.tree.import(entry.options.name, function () { return []; });
      fresh = loader.unwrapExports(freshNs);
    } catch (e) { restoreCache(); return { ok: false, error: 'import failed: ' + String(e && e.message ? e.message : e) }; }
    if (!fresh || (typeof fresh !== 'function' && typeof fresh.apply !== 'function')) { restoreCache(); return { ok: false, error: 'new module has no apply export' }; }
    const pm = typeof ctx.get === 'function' ? ctx.get('pluginManager') : null;
    const hmr = typeof ctx.get === 'function' ? ctx.get('hmr') : null;
    if (!pm && !hmr) return { ok: false, error: 'plugin manager / hmr unavailable' };
    globalThis.setTimeout(function () {
      (async function () {
        try {
          const prevFiber = entry.fiber;
          try { if (prevFiber && typeof prevFiber.dispose === 'function') await prevFiber.dispose(); } catch (e) { hotReloadLog('dispose error: ' + String(e && e.stack ? e.stack : e)); }
          let row = null;
          try { if (pm && typeof pm.listPlugins === 'function') { const list = await pm.listPlugins(); row = Array.isArray(list) ? list.find(function (x) { return x && x.moduleName === 'dsh-fleet-switch'; }) || null : null; } } catch (e) { hotReloadLog('listPlugins error: ' + String(e && e.message ? e.message : e)); }
          let done = false;
          if (pm && typeof pm.setPluginEnabled === 'function') {
            try {
              const entryId = row && row.entryId ? row.entryId : entry.id;
              const res = await pm.setPluginEnabled(entryId, true);
              hotReloadLog('pluginManager enable: ' + JSON.stringify(res));
              done = true;
            } catch (e) { hotReloadLog('pluginManager enable error: ' + String(e && e.stack ? e.stack : e)); }
          }
          if (!done && hmr && typeof hmr.runReload === 'function' && typeof hmr.reconcileProfile === 'function') {
            try {
              const patchId = (row && row.patchId) || 'fleet-switch';
              const res = await hmr.runReload(function () { return hmr.reconcileProfile([patchId]); });
              hotReloadLog('hmr reconcile: ' + JSON.stringify(res));
              done = true;
            } catch (e) { hotReloadLog('hmr reconcile error: ' + String(e && e.stack ? e.stack : e)); }
          }
          if (!done && pm && typeof pm.reload === 'function') {
            try {
              const patchId = (row && row.patchId) || 'fleet-switch';
              const res = await pm.reload([patchId]);
              hotReloadLog('pluginManager reload: ' + JSON.stringify(res));
              done = true;
            } catch (e) { hotReloadLog('pluginManager reload error: ' + String(e && e.stack ? e.stack : e)); }
          }
          if (!done) hotReloadLog('no reload path succeeded');
          try { const cm = typeof ctx.get === 'function' ? ctx.get('clientModules') : null; if (cm && typeof cm.rebuilt === 'function') cm.rebuilt('dsh-fleet-switch'); } catch (e) {}
        } catch (e) { hotReloadLog('outer error: ' + String(e && e.stack ? e.stack : e)); }
      })();
    }, 250);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

export function apply(ctx) {
  pluginCtx = ctx;
  try { if (!existsSync(homeDir())) mkdirSync(homeDir(), { recursive: true }); } catch {}
  ctx.inject(['webServer'], (hostCtx) => {
    const webServer = hostCtx.webServer;
    activeWebServer = webServer;
    const disposers = [];
    const route = (path, handler) => disposers.push(webServer.register({ kind: 'exact', path, handler }));
    const routePrefix = (path, handler) => disposers.push(webServer.register({ kind: 'prefix', path, handler }));
    route('/dsh-fleet-switch/api/state', async (req, res) => {
      if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return; }
      try {
        const cfg = loadConfig();
        const remotes = await Promise.all(cfg.remotes.map(async (r) => { const p = await probeOrigin(r.origin); return { id: r.id, name: r.name, origin: r.origin, hasToken: !!r.token, insecure: r.insecure === true, online: p.online, ms: p.ms, error: p.error }; }));
        sendJson(res, 200, { ok: true, version: VERSION, role: 'controller', proxyBase: PROXY_PREFIX, remotes, gateway: { enabled: cfg.gateway.enabled, port: cfg.gateway.port, host: cfg.gateway.host, running: gatewayInfo.running, error: gatewayInfo.error }, serveSessions: !!cfg.serveToken, update: { current: VERSION, latest: updateState.latest, hasUpdate: updateState.hasUpdate, autoUpdate: cfg.autoUpdate === true, updating: updateState.updating } });
      } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/add-remote', async (req, res) => {
      if (!guardPost(req, res)) return;
      try {
        const body = await readJsonBody(req); const origin = normalizeOrigin(body?.origin); const cfg = loadConfig();
        if (cfg.remotes.some((r) => r.origin.toLowerCase() === origin.toLowerCase())) throw new Error('this origin is already registered');
        if (cfg.remotes.length >= 100) throw new Error('too many remotes');
        const id = 'r_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        const name = String(body?.name ?? '').trim().slice(0, 60) || origin;
        const token = body?.token ? String(body.token).slice(0, 200) : undefined;
        cfg.remotes.push({ id, name, origin, token, insecure: body?.insecure === true }); saveConfig(); try { ensureProxyUpgrade(activeWebServer, id); } catch {}
        if (token) { try { exchangeRemoteToken(cfg.remotes[cfg.remotes.length - 1]).catch(() => {}); } catch {} }
        sendJson(res, 200, { ok: true, id, origin, name });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/remove-remote', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const body = await readJsonBody(req); const cfg = loadConfig(); const before = cfg.remotes.length; cfg.remotes = cfg.remotes.filter((r) => r.id !== body?.id); if (cfg.remotes.length === before) throw new Error('remote not found'); saveConfig(); sendJson(res, 200, { ok: true }); } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/set-insecure', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const body = await readJsonBody(req); const remote = findRemote(body?.id); if (!remote) throw new Error('remote not found'); remote.insecure = body?.insecure === true; saveConfig(); sendJson(res, 200, { ok: true }); } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/set-serve-token', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const body = await readJsonBody(req); const cfg = loadConfig(); cfg.serveToken = body?.token ? String(body.token).slice(0, 200) : ''; saveConfig(); sendJson(res, 200, { ok: true }); } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/local-live', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { const agents = ctx.get('agents'); let running = 0; if (agents && typeof agents.list === 'function') for (const a of agents.list()) if (a && a.status === 'running') running += 1; sendJson(res, 200, { ok: true, busy: running > 0, runningAgents: running }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/local-fresh', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { let newest = 0; for (const s of enumerateSessionFiles()) { try { const m = statSync(s.file).mtimeMs; if (m > newest) newest = m; } catch {} } sendJson(res, 200, { ok: true, newestLocal: newest }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/local-sessions', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { sendJson(res, 200, sessionsIndexPayload(queryParam(req, 'includeTitles') === '1')); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/local-session-content', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { const p = sessionContentPayload(queryParam(req, 'id')); sendJson(res, p.ok ? 200 : 404, p); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/remote-live', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { const remote = findRemote(queryParam(req, 'id')); if (!remote) { sendJson(res, 404, { ok: false, error: 'remote not found' }); return; } sendJson(res, 200, await remoteFetch(remote, 'fresh')); } catch (e) { sendJson(res, 502, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/remote-sessions', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { const remote = findRemote(queryParam(req, 'id')); if (!remote) { sendJson(res, 404, { ok: false, error: 'remote not found' }); return; } sendJson(res, 200, await remoteFetch(remote, 'sessions', { includeTitles: queryParam(req, 'includeTitles') })); } catch (e) { sendJson(res, 502, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/remote-session-content', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { const remote = findRemote(queryParam(req, 'id')); if (!remote) { sendJson(res, 404, { ok: false, error: 'remote not found' }); return; } sendJson(res, 200, await remoteFetch(remote, 'session-content', { id: queryParam(req, 'session') })); } catch (e) { sendJson(res, 502, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/remote-restart', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const body = await readJsonBody(req); const remote = findRemote(body?.id); if (!remote) throw new Error('remote not found'); if (!remote.token) throw new Error('no session token configured for this remote'); await remoteFetch(remote, 'restart-remote'); sendJson(res, 200, { ok: true }); } catch (e) { sendJson(res, 502, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/set-gateway', async (req, res) => {
      if (!guardPost(req, res)) return;
      try {
        const body = await readJsonBody(req); const cfg = loadConfig();
        const enabled = body?.enabled === true;
        const host = normalizeGatewayHost(body?.host);
        const port = normalizeGatewayPort(body?.port, cfg.gateway.port);
        cfg.gateway = { enabled, host, port }; saveConfig();
        if (enabled) startGateway(host, port); else stopGateway();
        sendJson(res, 200, { ok: true, gateway: { enabled, host, port, running: gatewayInfo.running, error: gatewayInfo.error } });
      } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });

    route('/dsh-fleet-switch/api/update-check', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { await refreshUpdateInfo(); sendJson(res, 200, { ok: true, current: VERSION, latest: updateState.latest, hasUpdate: updateState.hasUpdate, releaseUrl: updateState.releaseUrl, error: updateState.error, autoUpdate: loadConfig().autoUpdate === true, updating: updateState.updating, lastUpdate: updateState.lastUpdate }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) }); }
    });
    route('/dsh-fleet-switch/api/hot-reload', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const r = await prepareSelfReload(); sendJson(res, 200, { ok: true, scheduled: r.ok === true, error: r.ok ? null : r.error }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) }); }
    });
    route('/dsh-fleet-switch/api/update-apply', async (req, res) => {
      if (!guardPost(req, res)) return;
      try {
        const info = await performPluginUpdate(); const lu = info.lastUpdate || {}; const changed = lu.ok === true && lu.version && lu.version !== VERSION;
        let reload = { ok: false, error: 'not needed' };
        if (changed) { try { reload = await prepareSelfReload(); } catch (e) { reload = { ok: false, error: String(e && e.message ? e.message : e) }; } }
        const message = changed ? ('已更新到 v' + lu.version + (reload.ok ? '，已热重载生效，无需重启 DSH（若页面未刷新请按 F5）' : '，请重启 dsh web（或重载插件）后生效')) : '已是最新版本';
        sendJson(res, 200, { ok: true, updated: changed, current: VERSION, updatedTo: lu.version || VERSION, method: lu.method || '', hotReloaded: reload.ok === true, hotReloadError: (changed && !reload.ok) ? reload.error : null, message: message });
      } catch (e) { sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) }); }
    });
    route('/dsh-fleet-switch/api/set-auto-update', async (req, res) => {
      if (!guardPost(req, res)) return;
      try { const body = await readJsonBody(req); const cfg = loadConfig(); cfg.autoUpdate = body?.enabled === true; saveConfig(); sendJson(res, 200, { ok: true, autoUpdate: cfg.autoUpdate }); } catch (e) { sendJson(res, 400, { ok: false, error: String(e && e.message ? e.message : e) }); }
    });
    route('/dsh-fleet-switch/api/remotes', async (req, res) => {
      if (!guardLocalGet(req, res)) return;
      try { sendJson(res, 200, { ok: true, remotes: loadConfig().remotes.map((r) => ({ id: r.id, name: r.name, origin: r.origin, online: r.online !== false, hasToken: !!r.token, insecure: r.insecure === true })) }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/proxy', async (req, res) => {
      if (req.method !== 'GET') { res.writeHead(405, { allow: 'GET' }); res.end(); return; }
      try { const id = queryParam(req, 'id'); const remote = findRemote(id); if (!remote) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('remote not found'); return; } res.writeHead(302, { location: PROXY_PREFIX + '/' + encodeURIComponent(id) + '/' }); res.end(); } catch (e) { res.writeHead(500); res.end(String(e?.message ?? e)); }
    });
    try { routePrefix(PROXY_PREFIX, async (req, res) => { await proxyHandler(req, res); }); } catch (e) { try { ctx.logger?.warn?.('fleet-switch prefix route failed', e); } catch {} }
    // token-gated external read endpoints
    route('/dsh-fleet-switch/api/fresh', async (req, res) => {
      const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
      try { let newest = 0; for (const s of enumerateSessionFiles()) { try { const m = statSync(s.file).mtimeMs; if (m > newest) newest = m; } catch {} } sendJson(res, 200, { ok: true, newestLocal: newest }); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/sessions', async (req, res) => {
      const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
      try { sendJson(res, 200, sessionsIndexPayload(queryParam(req, 'includeTitles') === '1')); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/session-content', async (req, res) => {
      const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
      try { const p = sessionContentPayload(queryParam(req, 'id')); sendJson(res, p.ok ? 200 : 404, p); } catch (e) { sendJson(res, 500, { ok: false, error: String(e?.message ?? e) }); }
    });
    route('/dsh-fleet-switch/api/restart-remote', async (req, res) => {
      const auth = tokenOk(remoteTokenFromReq(req)); if (!auth.ok) { sendJson(res, auth.code, { ok: false, error: auth.error }); return; }
      try { sendJson(res, 200, { ok: true, ...(await restartProcess(req.socket?.localPort ?? 3080)) }); } catch (e) { sendJson(res, 400, { ok: false, error: String(e?.message ?? e) }); }
    });
    try { const cfg = loadConfig(); if (cfg.gateway.enabled) startGateway(cfg.gateway.host, cfg.gateway.port); } catch {}
    try { for (const r of loadConfig().remotes) ensureProxyUpgrade(webServer, r.id); } catch {}
    try { for (const r of loadConfig().remotes) { if (r.token) exchangeRemoteToken(r).catch(() => {}); } } catch {}
    let updateCheckTimer = null; let updateCheckInterval = null;
    try {
      updateCheckTimer = setTimeout(function () { autoUpdateTick(); }, 15000);
      updateCheckInterval = setInterval(function () { autoUpdateTick(); }, 6 * 3600 * 1000);
      if (typeof updateCheckTimer.unref === 'function') updateCheckTimer.unref();
      if (typeof updateCheckInterval.unref === 'function') updateCheckInterval.unref();
    } catch {}
    hostCtx.effect(() => () => { try { clearTimeout(updateCheckTimer); } catch {} try { clearInterval(updateCheckInterval); } catch {} try { stopGateway(); } catch {} for (const d of upgradeDisposers.values()) { try { d(); } catch {} } upgradeDisposers.clear(); for (const d of disposers) { try { d(); } catch {} } });
  });
}
