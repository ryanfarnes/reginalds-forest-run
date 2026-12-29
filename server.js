// Reginald's Forest Run: serves the game and passes notes between the players of each race.
// The server keeps nothing: a race exists only while somebody is in it. The game itself runs in the players' browsers.
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const SITE = /^https:\/\/[a-z0-9.-]+$/i.test(process.env.RENDER_EXTERNAL_URL || '') ? process.env.RENDER_EXTERNAL_URL : '';
const PORT = Number(process.env.PORT) || 3000;
const SEATS = 14;                 // twelve racers, and two more who then hear from the game that it is full
const RACES = 400;                // at the same time
const NOTE = 6 * 1024;            // the most one player's note may hold
const GRACE = 5000;               // how long somebody whose connection dropped keeps their place
const BEAT = 50;                  // news is gathered and sent out this often, in milliseconds
const PER_SECOND = 60;            // messages from one player

// ---------- the files
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url)), files = new Map();
for (const name of readdirSync(PUBLIC)) {
  const type = TYPES[extname(name)]; if (!type) continue;
  let plain = readFileSync(PUBLIC + name); if (name === 'index.html' && SITE) plain = Buffer.from(plain.toString().replace('content="/preview.jpg"', `content="${SITE}/preview.jpg"`));      // link previews want the whole address of the picture
  const text = !type.startsWith('image/') || type.includes('svg');
  files.set('/' + name, { type, plain, br: text ? brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : null, gzip: text ? gzipSync(plain) : null, etag: `"${createHash('sha256').update(plain).digest('hex').slice(0, 20)}"` });
}
if (!files.has('/index.html')) { console.error('public/index.html is missing. Upload the whole public folder to the repository.'); process.exit(1); }

const server = createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (path === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  const f = files.get(path === '/' ? '/index.html' : path);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('There is nothing here. The game is at the front page.'); }
  const head = { 'Content-Type': f.type, 'Cache-Control': 'no-cache', ETag: f.etag, Vary: 'Accept-Encoding' };
  if (req.headers['if-none-match']?.includes(f.etag)) { res.writeHead(304, head); return res.end(); }
  const takes = String(req.headers['accept-encoding'] || ''), how = f.br && /\bbr\b/.test(takes) ? 'br' : f.gzip && /\bgzip\b/.test(takes) ? 'gzip' : 'plain', body = f[how];
  if (how !== 'plain') head['Content-Encoding'] = how;
  res.writeHead(200, { ...head, 'Content-Length': body.length }); res.end(req.method === 'HEAD' ? undefined : body);
});

// ---------- the races
const races = new Map();          // race code -> Map of player id -> player
const send = (ws, m) => { if (ws?.readyState === 1 && ws.bufferedAmount < 512 * 1024) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const plainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
function patched(was, patch) {    // null when the note would grow too large
  const o = { ...was }; for (const k of Object.keys(patch)) { if (k !== 'm' && k !== 'h') continue; if (patch[k] === null) delete o[k]; else o[k] = patch[k]; }
  return JSON.stringify(o).length > NOTE ? null : o;
}
function gone(code, id) { const race = races.get(code), p = race?.get(id); if (!p) return; clearTimeout(p.late); race.delete(id); for (const o of race.values()) send(o.ws, { t: 'left', id }); if (!race.size) races.delete(code); }

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  let same = false; try { same = !req.headers.origin || new URL(req.headers.origin).host === req.headers.host; } catch {}
  if ((req.url || '').split('?')[0] !== '/live' || !same) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
});
wss.on('connection', ws => {
  let code = '', me = null, count = 0, since = Date.now(); ws.alive = true;
  const early = setTimeout(() => { if (!me) ws.close(); }, 10000);
  ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
  ws.on('message', (data, binary) => {
    const now = Date.now(); if (now - since > 1000) { since = now; count = 0; } if (++count > PER_SECOND * 3) return ws.close(1008, 'too many messages'); if (count > PER_SECOND || binary) return;
    let m; try { m = JSON.parse(data); } catch { return; } if (!plainObject(m)) return;
    if (m.t === 'hi' && !me) {
      if (typeof m.race !== 'string' || !/^[a-z0-9]{4,16}$/.test(m.race)) return ws.close(1008, 'no race');
      const note = patched({}, plainObject(m.p) ? m.p : {}) || {}; code = m.race; let race = races.get(code);
      const back = typeof m.id === 'string' && typeof m.key === 'string' ? race?.get(m.id) : null;
      if (back && back.key === m.key) { clearTimeout(back.late); const old = back.ws; back.ws = ws; me = back; if (old && old !== ws) old.close(); }
      else {
        if (!race && races.size >= RACES) { send(ws, { t: 'no', why: 'busy' }); return ws.close(); } if (race && race.size >= SEATS) { send(ws, { t: 'no', why: 'full' }); return ws.close(); }
        if (!race) races.set(code, race = new Map()); const known = !back && /^[0-9a-f]{12}$/.test(m.id) && /^[0-9a-f]{32}$/.test(m.key) && !race.has(m.id);      // somebody who was here before a restart keeps their name tag
        me = { id: known ? m.id : randomBytes(6).toString('hex'), key: known ? m.key : randomBytes(16).toString('hex'), ws, note: {}, news: null, late: 0 }; race.set(me.id, me);
      }
      clearTimeout(early); me.note = note; me.news = { m: null, h: null, ...note }; send(ws, { t: 'me', id: me.id, key: me.key, peers: [...race.values()].filter(p => p !== me).map(p => [p.id, p.note]) });
    } else if (m.t === 'p' && me && me.ws === ws && plainObject(m.p)) {
      const next = patched(me.note, m.p); if (!next) return; me.note = next; me.news ??= {}; for (const k of ['m', 'h']) if (k in m.p) me.news[k] = m.p[k];
    }
  });
  ws.on('close', status => { clearTimeout(early); if (!me || me.ws !== ws) return; me.ws = null; if (status === 1000 || status === 1001) return gone(code, me.id); const id = me.id; me.late = setTimeout(() => gone(code, id), GRACE); });
});
setInterval(() => {               // each player hears in one message what changed about the others
  for (const race of races.values()) {
    const news = []; for (const p of race.values()) if (p.news) { news.push([p.id, JSON.stringify([p.id, p.news])]); p.news = null; } if (!news.length) continue;
    const all = `{"t":"u","u":[${news.map(n => n[1]).join()}]}`, changed = new Set(news.map(n => n[0]));
    for (const p of race.values()) if (!changed.has(p.id)) send(p.ws, all); else if (news.length > 1) send(p.ws, `{"t":"u","u":[${news.filter(n => n[0] !== p.id).map(n => n[1]).join()}]}`);
  }
}, BEAT);
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 20000);

server.listen(PORT, '0.0.0.0', () => console.log(`Reginald's Forest Run is on port ${PORT}`));
process.on('SIGTERM', () => { for (const ws of wss.clients) ws.close(1012, 'restarting'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
