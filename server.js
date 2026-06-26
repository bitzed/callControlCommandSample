#!/usr/bin/env node
'use strict';

/*
 * Zoom Call Control API — User-managed OAuth tester
 * Zero dependencies (Node built-ins only).
 *
 * Flow:
 *   1. Open http://localhost:PORT/  (through ngrok)  -> click "Authorize"
 *   2. /authorize  -> redirect to Zoom consent screen
 *   3. Zoom redirects back to ZOOM_REDIRECT_URI ( /oauth ) with ?code
 *   4. We exchange code -> access_token, persist to .token.json
 *   5. Use the buttons/forms to call the Call Control APIs as user "me"
 */

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL, URLSearchParams } = require('url');

// ---------- tiny .env loader (no dependency) ----------
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}
loadEnv();

const CLIENT_ID = process.env.ZOOM_CLIENT_ID;
const CLIENT_SECRET = process.env.ZOOM_CLIENT_SECRET;
const REDIRECT_URI = process.env.ZOOM_REDIRECT_URI || 'https://dogfish-prime-nicely.ngrok-free.app/oauth';
const PORT = parseInt(process.env.PORT || '3000', 10);
const SCOPES = process.env.ZOOM_SCOPES || '';
const TOKEN_FILE = path.join(__dirname, '.token.json');
const API_BASE = 'https://api.zoom.us/v2';

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('\n[!] ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET missing. Copy .env.example to .env and fill them in.\n');
  process.exit(1);
}

// ---------- token persistence ----------
function loadToken() {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); } catch { return null; }
}
function saveToken(tok) {
  tok.obtained_at = Math.floor(Date.now() / 1000);
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(tok, null, 2));
}

let pendingState = null;

// ---------- generic HTTPS request helper ----------
function httpsRequest(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method, headers },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// ---------- OAuth token exchange / refresh ----------
function basicAuthHeader() {
  return 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
}

async function exchangeCode(code) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
  }).toString();
  const r = await httpsRequest('https://zoom.us/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(form),
    },
    body: form,
  });
  return r;
}

async function refreshToken(refresh_token) {
  const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token }).toString();
  return httpsRequest('https://zoom.us/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: basicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(form),
    },
    body: form,
  });
}

// ---------- authenticated Zoom API call ----------
async function zoomApi(method, apiPath, jsonBody) {
  const tok = loadToken();
  if (!tok || !tok.access_token) return { status: 401, body: JSON.stringify({ error: 'No access token. Authorize first.' }) };
  const headers = { Authorization: `Bearer ${tok.access_token}` };
  let body = null;
  if (jsonBody !== undefined && jsonBody !== null) {
    body = typeof jsonBody === 'string' ? jsonBody : JSON.stringify(jsonBody);
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return httpsRequest(API_BASE + apiPath, { method, headers, body });
}

// ---------- request body reader ----------
function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => resolve(d));
  });
}

function json(res, status, obj) {
  const s = JSON.stringify(obj, null, 2);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(s);
}

function passthrough(res, apiResp) {
  let parsed;
  try { parsed = apiResp.body ? JSON.parse(apiResp.body) : null; } catch { parsed = apiResp.body; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ http_status: apiResp.status, data: parsed }, null, 2));
}

// ---------- HTML page ----------
function indexHtml() {
  const tok = loadToken();
  const authorized = !!(tok && tok.access_token);
  const tokenInfo = authorized
    ? `<pre class="ok">access_token: ${tok.access_token.slice(0, 12)}…  (scope: ${tok.scope || 'n/a'})\nobtained_at: ${new Date((tok.obtained_at || 0) * 1000).toISOString()}  expires_in: ${tok.expires_in}s</pre>`
    : `<pre class="warn">Not authorized yet.</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Zoom Call Control OAuth Tester</title>
<style>
 body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#1a1a1a}
 h1{font-size:20px} h2{font-size:15px;margin-top:28px;border-bottom:1px solid #ddd;padding-bottom:4px}
 button{background:#2D8CFF;color:#fff;border:0;border-radius:6px;padding:8px 14px;cursor:pointer;font-size:13px;margin:3px}
 button.sec{background:#555} a.btn{display:inline-block;background:#2D8CFF;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none}
 input,select,textarea{font-size:13px;padding:5px;border:1px solid #ccc;border-radius:4px;font-family:ui-monospace,monospace}
 label{display:inline-block;min-width:120px;font-size:12px;color:#444}
 .row{margin:6px 0} pre{background:#f6f8fa;padding:10px;border-radius:6px;overflow:auto;font-size:12px;white-space:pre-wrap}
 .ok{background:#e6ffed} .warn{background:#fff5b1} #out{min-height:40px}
 .note{background:#fff5b1;padding:8px 10px;border-radius:6px;font-size:12px;line-height:1.5}
 fieldset{border:1px solid #ddd;border-radius:6px;margin:10px 0}
</style></head><body>
<h1>📞 Zoom Call Control — User OAuth Tester</h1>
${tokenInfo}
<div class="row">
  <a class="btn" href="/authorize">${authorized ? 'Re-authorize' : 'Authorize with Zoom'}</a>
  <button class="sec" onclick="call('POST','/refresh')">Refresh token</button>
</div>

<h2>1. Identity — user:read:user</h2>
<button onclick="call('GET','/api/me')">GET /users/me</button>

<h2>2. Online clients (get device_id)</h2>
<button onclick="call('GET','/api/clients')">GET /phone/users/me/clients</button>

<h2>3. Call commands — POST /phone/users/me/call_commands</h2>
<p class="note">⚠️ <b>First-time approval required.</b> The first time you send a call command,
your Zoom desktop client shows a permission prompt. Choose <b>"Always"</b> to grant this app
permission to control your calls. Until you approve on the client, commands are rejected
(e.g. error <code>10017</code>).</p>
<fieldset>
 <div class="row"><label>command</label>
  <select id="cmd">
   ${['make_call','answer_call','reject_call','end_call','hold_call','unhold_call','recording_start','recording_stop','mute_call','unmute_call','blind_transfer','warm_transfer','complete_warm_transfer','cancel_warm_transfer','park_call','leave_call','merge_call','keypad','transfer_call_to_voicemail','meeting_start','meeting_accept','meeting_decline'].map(c=>`<option>${c}</option>`).join('')}
  </select>
 </div>
 <div class="row"><label>device_id</label><input id="device_id" size="40" placeholder="from /clients (make_call/answer_call/reject_call)"></div>
 <div class="row"><label>phone_number</label><input id="phone_number" size="24" placeholder="+14085551234 or ext (make_call/transfer)"></div>
 <div class="row"><label>call_id</label><input id="call_id" size="30" placeholder="from webhook (all except make_call)"></div>
 <div class="row"><label>caller_id</label><input id="caller_id" size="24" placeholder="optional outbound caller id"></div>
 <div class="row"><label>merge_call_id</label><input id="merge_call_id" size="24" placeholder="merge_call only"></div>
 <div class="row"><label>keypad digit</label><input id="keypad" size="6" placeholder="keypad cmd → params.key"></div>
 <div class="row"><button onclick="sendCommand()">Send call command</button></div>
</fieldset>

<h2>Response</h2>
<pre id="out">—</pre>

<script>
async function call(method, url, body){
  document.getElementById('out').textContent = method+' '+url+' …';
  const opt = { method, headers: {} };
  if (body){ opt.headers['Content-Type']='application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(url, opt);
  const t = await r.text();
  document.getElementById('out').textContent = t;
}
function sendCommand(){
  const command = document.getElementById('cmd').value;
  const params = {};
  const fields = ['device_id','phone_number','call_id','caller_id','merge_call_id'];
  for (const f of fields){ const v = document.getElementById(f).value.trim(); if (v) params[f]=v; }
  const k = document.getElementById('keypad').value.trim(); if (k) params.key = k;
  const payload = { command };
  if (Object.keys(params).length) payload.params = params;
  call('POST','/api/command', payload);
}
</script>
</body></html>`;
}

// ---------- router ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const p = u.pathname;

  try {
    if (p === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(indexHtml());
    }

    if (p === '/authorize' && req.method === 'GET') {
      pendingState = crypto.randomBytes(12).toString('hex');
      const authUrl = new URL('https://zoom.us/oauth/authorize');
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
      authUrl.searchParams.set('state', pendingState);
      if (SCOPES.trim()) authUrl.searchParams.set('scope', SCOPES.trim());
      res.writeHead(302, { Location: authUrl.toString() });
      return res.end();
    }

    // OAuth redirect target ( /oauth )
    if (p === '/oauth' && req.method === 'GET') {
      const code = u.searchParams.get('code');
      const state = u.searchParams.get('state');
      const err = u.searchParams.get('error');
      if (err) { res.writeHead(400, { 'Content-Type': 'text/html' }); return res.end(`<h3>OAuth error: ${err}</h3><a href="/">back</a>`); }
      if (!code) { res.writeHead(400, { 'Content-Type': 'text/html' }); return res.end('<h3>Missing ?code</h3><a href="/">back</a>'); }
      if (pendingState && state !== pendingState) {
        res.writeHead(400, { 'Content-Type': 'text/html' }); return res.end('<h3>State mismatch (CSRF guard)</h3><a href="/">back</a>');
      }
      const r = await exchangeCode(code);
      let tok;
      try { tok = JSON.parse(r.body); } catch { tok = null; }
      if (r.status !== 200 || !tok || !tok.access_token) {
        res.writeHead(r.status || 500, { 'Content-Type': 'text/html' });
        return res.end(`<h3>Token exchange failed (${r.status})</h3><pre>${r.body}</pre><a href="/">back</a>`);
      }
      saveToken(tok);
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    if (p === '/refresh' && req.method === 'POST') {
      const tok = loadToken();
      if (!tok || !tok.refresh_token) return json(res, 400, { error: 'No refresh_token. Authorize first.' });
      const r = await refreshToken(tok.refresh_token);
      let nt; try { nt = JSON.parse(r.body); } catch { nt = null; }
      if (r.status === 200 && nt && nt.access_token) { saveToken(nt); return json(res, 200, { refreshed: true, scope: nt.scope, expires_in: nt.expires_in }); }
      return json(res, r.status || 500, { error: 'refresh failed', body: r.body });
    }

    // ---- API proxies (always operate on "me") ----
    if (p === '/api/me' && req.method === 'GET') return passthrough(res, await zoomApi('GET', '/users/me'));
    if (p === '/api/clients' && req.method === 'GET') return passthrough(res, await zoomApi('GET', '/phone/users/me/clients'));
    if (p === '/api/command' && req.method === 'POST') {
      const body = await readBody(req);
      return passthrough(res, await zoomApi('POST', '/phone/users/me/call_commands', body || '{}'));
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (e) {
    json(res, 500, { error: String(e && e.stack || e) });
  }
});

server.listen(PORT, () => {
  console.log(`\n  Zoom Call Control OAuth tester`);
  console.log(`  local:    http://localhost:${PORT}/`);
  console.log(`  redirect: ${REDIRECT_URI}`);
  console.log(`  scopes:   ${SCOPES || '(app default)'}\n`);
  console.log(`  Next: start ngrok ->  ngrok http --url=https://dogfish-prime-nicely.ngrok-free.app ${PORT}`);
  console.log(`  Then open the ngrok URL (or http://localhost:${PORT}) and click Authorize.\n`);
});
