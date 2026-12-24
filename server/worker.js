// Сервер игры «Тропа осколков» для Cloudflare Workers.
//  /ws      отряд: пересылает сообщения между игроками одной комнаты и ничего не хранит
//  /save    облачные сохранения по ключу игрока
//  /report  жалобы, /admin страница модерации (нужен секрет ADMIN_KEY)
import { DurableObject } from 'cloudflare:workers';
import { KEY_HASH } from './key.js';

const MAX_PLAYERS = 8, MAX_MSG = 24000, MAX_HERO = 100000, MAX_HEROES = 24;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,PUT,POST,DELETE', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '86400' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
const hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const UID = /^[a-z0-9]{10,16}$/, HID = /^[a-z0-9]{3,40}$/i;
const okOrigin = o => !o || o === 'null' || /^(https:\/\/pisea-12334\.github\.io|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)$/.test(o);

async function body(req, max) { const t = await req.text(); if (t.length > max) return null; try { return JSON.parse(t); } catch { return null; } }

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname, ip = req.headers.get('cf-connecting-ip') || '0';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const mod = env.MOD.get(env.MOD.idFromName('main'));
    if (p === '/') return json({ ok: true, game: 'Тропа осколков' });
    if (p === '/ws') {
      const code = url.searchParams.get('room') || '', u = url.searchParams.get('u') || '';
      if (req.headers.get('upgrade') !== 'websocket') return json({ err: 'websocket' }, 426);
      if (!/^[A-Z0-9]{4}$/.test(code) || !UID.test(u) || !okOrigin(req.headers.get('origin'))) return json({ err: 'bad' }, 400);
      const banned = await mod.banned(u);
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(new Request('https://room/?ban=' + (banned ? 1 : 0), req));
    }
    if (p === '/save' || p.startsWith('/save/')) {
      const key = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (!/^[A-Z0-9]{20,40}$/.test(key)) return json({ err: 'key' }, 401);
      const s = env.SAVE.get(env.SAVE.idFromName(await hex('tropa:' + key))), id = p.slice(6);
      if (req.method === 'GET' && !id) return json(await s.all());
      if (req.method === 'DELETE' && !id) { await s.wipe(); return json({ ok: 1 }); }
      if (!HID.test(id)) return json({ err: 'id' }, 400);
      if (req.method === 'DELETE') { await s.del(id); return json({ ok: 1 }); }
      if (req.method === 'PUT') { const h = await body(req, MAX_HERO); if (!h || typeof h !== 'object' || Array.isArray(h)) return json({ err: 'invalid_argument' }, 400); const r = await s.put(id, JSON.stringify(h)); return json(r, r.err ? 409 : 200); }
    }
    if (p === '/report' && req.method === 'POST') {
      const r = await body(req, 8000); if (!r || typeof r.u !== 'string') return json({ err: 'bad' }, 400);
      const s = (v, n) => String(v ?? '').slice(0, n);
      return json(await mod.report({ u: s(r.u, 60), n: s(r.n, 20), why: Math.max(0, Math.min(9, r.why | 0)), log: (Array.isArray(r.log) ? r.log : []).slice(-10).map(x => s(x, 120)), by: s(r.by, 16) }, await hex('ip' + ip)));
    }
    if (p === '/admin' && req.method === 'GET') return new Response(ADMIN, { headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } });
    if (p === '/admin/api' && req.method === 'POST') {
      const want = env.ADMIN_KEY ? await hex(encodeURIComponent(env.ADMIN_KEY.trim())) : KEY_HASH; if (!want) return json({ err: 'nokey' }, 503);
      const who = await hex('ip' + ip); if (await mod.locked(who)) return json({ err: 'locked' }, 429);
      const pass = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (await hex(pass) !== want) { await mod.miss(who); return json({ err: 'pass' }, 401); }
      const m = await body(req, 2000) || {}; return json(await mod.admin(m));
    }
    return json({ err: 'none' }, 404);
  }
};

// ---------- отряд ----------
export class Room extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.rate = new Map(); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async fetch(req) {
    const [a, b] = Object.values(new WebSocketPair());
    if (new URL(req.url).searchParams.get('ban') === '1') { b.accept(); b.close(4403, 'ban'); return new Response(null, { status: 101, webSocket: a }); }
    if (this.ctx.getWebSockets().length >= MAX_PLAYERS + 2) { b.accept(); b.close(4408, 'full'); return new Response(null, { status: 101, webSocket: a }); }
    this.ctx.acceptWebSocket(b); return new Response(null, { status: 101, webSocket: a });
  }
  webSocketMessage(ws, m) {
    if (typeof m !== 'string' || m.length > MAX_MSG) return;
    const t = Date.now(), r = this.rate.get(ws) || { t, n: 0 }; if (t - r.t > 5000) { r.t = t; r.n = 0; } r.n++; this.rate.set(ws, r);
    if (r.n > 200) { if (r.n > 1000) ws.close(4429, 'rate'); return; }
    for (const o of this.ctx.getWebSockets()) if (o !== ws) try { o.send(m); } catch {}
  }
  webSocketClose(ws, code) { this.rate.delete(ws); try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
  webSocketError(ws) { this.rate.delete(ws); }
}

// ---------- сохранения одного игрока ----------
export class Save extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.sql = ctx.storage.sql; this.sql.exec('CREATE TABLE IF NOT EXISTS h(id TEXT PRIMARY KEY, d TEXT, t INTEGER, gone INTEGER DEFAULT 0)'); }
  all() { const heroes = {}, deleted = []; for (const r of this.sql.exec('SELECT * FROM h')) r.gone ? deleted.push(r.id) : heroes[r.id] = JSON.parse(r.d); return { heroes, deleted }; }
  put(id, d) {
    const old = [...this.sql.exec('SELECT * FROM h WHERE id=?', id)][0], h = JSON.parse(d), t = +h.t || 0;
    if (old && old.gone) return { ok: 1, gone: 1 };
    if (old && old.t > t) return { ok: 1, old: 1 }; // на другом устройстве сохранились позже
    if (!old && [...this.sql.exec('SELECT COUNT(*) n FROM h WHERE gone=0')][0].n >= MAX_HEROES) return { err: 'limit' };
    this.sql.exec('INSERT INTO h(id,d,t,gone) VALUES(?,?,?,0) ON CONFLICT(id) DO UPDATE SET d=excluded.d,t=excluded.t', id, d, t); return { ok: 1 };
  }
  del(id) { this.sql.exec("INSERT INTO h(id,d,t,gone) VALUES(?,'',?,1) ON CONFLICT(id) DO UPDATE SET d='',gone=1", id, Date.now()); this.sql.exec('DELETE FROM h WHERE gone=1 AND id NOT IN (SELECT id FROM h WHERE gone=1 ORDER BY t DESC LIMIT 100)'); }
  async wipe() { this.sql.exec('DELETE FROM h'); }
}

// ---------- жалобы и блокировки ----------
export class Mod extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS rep(i INTEGER PRIMARY KEY AUTOINCREMENT, u TEXT, n TEXT, why INTEGER, log TEXT, by TEXT, t INTEGER, done INTEGER DEFAULT 0)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ban(u TEXT PRIMARY KEY, n TEXT, t INTEGER)'); this.sql.exec('CREATE TABLE IF NOT EXISTS lim(k TEXT PRIMARY KEY, n INTEGER, t INTEGER)'); }
  hit(k, span) { const t = Date.now(), r = [...this.sql.exec('SELECT * FROM lim WHERE k=?', k)][0], n = r && t - r.t < span ? r.n + 1 : 1; this.sql.exec('INSERT INTO lim(k,n,t) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n,t=excluded.t', k, n, n === 1 ? t : r.t); return n; }
  banned(u) { return [...this.sql.exec('SELECT 1 FROM ban WHERE u=?', u)].length > 0; }
  report(r, ip) {
    this.sql.exec('DELETE FROM lim WHERE t<?', Date.now() - 172800000); if (this.hit('r' + ip, 86400000) > 20) return { ok: 1, skip: 1 };
    this.sql.exec('INSERT INTO rep(u,n,why,log,by,t) VALUES(?,?,?,?,?,?)', r.u, r.n, r.why, JSON.stringify(r.log), r.by, Date.now());
    this.sql.exec('DELETE FROM rep WHERE t<? OR i<=(SELECT MAX(i) FROM rep)-2000', Date.now() - 90 * 86400000); return { ok: 1 }; // жалобы живут 90 дней
  }
  locked(ip) { const r = [...this.sql.exec('SELECT * FROM lim WHERE k=?', 'a' + ip)][0]; return !!r && r.n >= 10 && Date.now() - r.t < 3600000; }
  miss(ip) { this.hit('a' + ip, 3600000); }
  admin(m) {
    const u = String(m.u || '').slice(0, 60);
    if (m.do === 'ban' && UID.test(u)) { this.sql.exec('INSERT OR REPLACE INTO ban(u,n,t) VALUES(?,?,?)', u, String(m.n || '').slice(0, 20), Date.now()); this.sql.exec('UPDATE rep SET done=1 WHERE u=?', u); }
    if (m.do === 'unban') this.sql.exec('DELETE FROM ban WHERE u=?', u);
    if (m.do === 'done') this.sql.exec('UPDATE rep SET done=1 WHERE i=?', m.i | 0);
    return { rep: [...this.sql.exec('SELECT * FROM rep WHERE done=0 ORDER BY i DESC LIMIT 100')], ban: [...this.sql.exec('SELECT * FROM ban ORDER BY t DESC LIMIT 200')] };
  }
}

const ADMIN = `<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Модерация</title>
<style>body{font:16px system-ui;margin:0 auto;padding:16px;max-width:640px;background:#0d3a42;color:#f3fbf8}input,button{font:inherit;padding:11px 16px;border-radius:12px;border:0}input{width:100%;box-sizing:border-box;margin:8px 0}button{background:#1c5a64;color:inherit;margin:8px 8px 0 0}.r{background:#ff7a55;color:#2a0f08}.c{background:#0b2f36;border-radius:14px;padding:14px;margin:12px 0}small{color:#9cc4c0}p{margin:6px 0;overflow-wrap:anywhere}</style>
<h1>Модерация</h1><form id="f"><label>Пароль модератора<input id="p" type="password" autocomplete="current-password"></label><button class="r">Войти</button></form><p id="e" role="alert"></p><div id="o"></div>
<script>const $=q=>document.querySelector(q),W=['Оскорбления','Угрозы или травля','Спам или ссылки','Плохое имя','Нечестная игра'],E={pass:'Пароль не подошёл',locked:'Слишком много попыток, подожди час',nokey:'На сервере не задан секрет ADMIN_KEY'};let key='';
async function go(m){$('#e').textContent='';let r;try{r=await(await fetch('/admin/api',{method:'POST',headers:{authorization:'Bearer '+encodeURIComponent(key)},body:JSON.stringify(m||{})})).json()}catch{$('#e').textContent='Нет связи с сервером';return}if(r.err){$('#e').textContent=E[r.err]||r.err;return}$('#f').hidden=true;draw(r)}
const el=(t,s,c)=>{const e=document.createElement(t);e.textContent=s;if(c)e.className=c;return e},bt=(s,m,c)=>{const b=el('button',s,c);b.onclick=()=>go(m);return b};
function draw(r){const o=$('#o');o.textContent='';o.append(el('h2','Новые жалобы: '+r.rep.length));for(const x of r.rep){const d=el('div','','c');d.append(el('b',x.n+' — '+(W[x.why]||'?')),el('p',''));for(const l of JSON.parse(x.log))d.append(el('p','«'+l+'»'));d.append(el('small',new Date(x.t).toLocaleString('ru')),document.createElement('br'));if(/^[a-z0-9]{10,16}$/.test(x.u))d.append(bt('Забанить',{do:'ban',u:x.u,n:x.n},'r'));d.append(bt('Закрыть жалобу',{do:'done',i:x.i}));o.append(d)}o.append(el('h2','Забанены: '+r.ban.length));for(const x of r.ban){const d=el('div','','c');d.append(el('b',x.n),document.createElement('br'),bt('Снять бан',{do:'unban',u:x.u}));o.append(d)}}
$('#f').onsubmit=e=>{e.preventDefault();key=$('#p').value.trim();go()}</script></html>`;
