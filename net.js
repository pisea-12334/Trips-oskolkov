// Свой сервер игры (server/worker.js)
window.SERVER = window.SERVER ?? 'https://tropa.alexkor4a.workers.dev';
// Связь телефонов. Пути работают вместе, свой сервер всегда первый:
//  1) напрямую (WebRTC, поиск через бесплатный PeerJS): самый быстрый;
//  2) через бесплатные публичные ретрансляторы MQTT: работает в любых сетях.
// Кто с кем не соединился напрямую, автоматически общается через ретранслятор.
(() => {
  const PRE = 'tropa-oskolkov-1-', TOPIC = 'tropa-oskolkov/2/', MAX = 6, OPT = window.PEER_OPTS || {};
  const RELAYS = window.RELAYS || ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt'];
  const rand = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => (b % 36).toString(36)).join('');
  const TOK = rand(), opts = () => ({ ...OPT, token: TOK });
  let me = 't' + rand() + 'x', peer = null, pUp = false, mine = {}, code = null, anchor = null, claiming = false, tries = 0, hunt = 0, beat = Date.now(), hid = 0, sent = 0, wasUp = false, onFull = null;
  const cons = new Map(), peers = new Map(), ticks = new Map(), rel = new Map(), hears = [], conns = [];
  const self = () => ({ peer: me, sameTab: true, isMe: true, kind: 'viewer', presence: mine });
  const tell = (joined, left) => { const all = [self(), ...peers.values()]; for (const f of hears) f({ peers: all, joined, left, updated: [] }); };
  const isUp = () => pUp || relays.some(r => r.up);
  const state = () => { const v = isUp(); if (v !== wasUp) { wasUp = v; conns.forEach(f => f(v)); } };

  // ---------- приём состояния игрока любым путём ----------
  function recv(id, g) {
    if (id === me) return;
    if (g && typeof g.t === 'number') { if (g.t <= (ticks.get(id) || 0)) return; ticks.set(id, g.t); }
    const w = { peer: id, sameTab: false, isMe: false, kind: 'viewer', presence: { g: g || null } };
    peers.set(id, w); tell([w], []);
  }
  const live = c => !!(c && c.open && Date.now() - (c.seen || 0) < 2500);
  function lost(id) { if (cons.has(id) || rel.has(id)) return; ticks.delete(id); const w = peers.get(id); if (peers.delete(id)) tell([], [w]); }

  // ---------- маленький клиент MQTT 3.1.1 ----------
  class Relay {
    constructor(url) { this.url = url; this.up = false; this.wait = 1500; this.sub = null; this.open(); }
    open() {
      let ws; clearTimeout(this.tm); try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch { return; }
      ws.binaryType = 'arraybuffer'; let buf = new Uint8Array(0);
      ws.onopen = () => this.pkt(0x10, [...this.str('MQTT'), 4, 2, 0, 40, ...this.str('trp' + rand())]);
      ws.onmessage = e => {
        const a = new Uint8Array(e.data), b = new Uint8Array(buf.length + a.length); b.set(buf); b.set(a, buf.length); buf = b;
        while (buf.length > 1) {
          let n = 0, k = 1, m = 1, x; do { if (k >= buf.length) return; x = buf[k++]; n += (x & 127) * m; m *= 128; } while (x & 128);
          if (buf.length < k + n) return; const p = buf.slice(k, k + n), t = buf[0] >> 4; buf = buf.slice(k + n);
          if (t === 2 && p[1] === 0) { this.up = true; this.wait = 1500; if (code) this.join(code); state(); }
          if (t === 3) { const l = p[0] * 256 + p[1]; try { hear(this, new TextDecoder().decode(p.slice(2, 2 + l)), JSON.parse(new TextDecoder().decode(p.slice(2 + l)))); } catch {} }
        }
      };
      ws.onclose = e => { if (this.ws !== ws) return; this.why = e.code; this.up = false; this.sub = null; state(); this.tm = setTimeout(() => this.open(), this.wait); this.wait = Math.min(20000, this.wait * 1.7); };
    }
    str(s) { const b = new TextEncoder().encode(s); return [b.length >> 8, b.length & 255, ...b]; }
    pkt(h, body) { const l = []; let n = body.length; do { let x = n % 128; n = n / 128 | 0; if (n) x |= 128; l.push(x); } while (n); const a = new Uint8Array(1 + l.length + body.length); a[0] = h; a.set(l, 1); a.set(body, 1 + l.length); try { if (this.ws.readyState === 1) this.ws.send(a); } catch {} }
    join(c) { if (!this.up || this.sub === c) return; this.quit(); this.sub = c; this.pkt(0x82, [0, 1, ...this.str(TOPIC + c), 0]); }
    quit() { if (this.sub && this.up) this.pkt(0xa2, [0, 2, ...this.str(TOPIC + this.sub)]); this.sub = null; }
    pub(m) { if (!this.up || !code || this.ws.bufferedAmount > 40000) return; const t = this.str(TOPIC + code), b = new TextEncoder().encode(JSON.stringify(m)), a = new Uint8Array(t.length + b.length); a.set(t); a.set(b, t.length); this.pkt(0x30, a); }
    ping() { if (this.up) this.pkt(0xc0, []); }
    again() { const w = this.ws; this.ws = null; this.up = false; this.sub = null; this.wait = 1500; try { w && w.close(); } catch {} this.open(); }
  }
  // ---------- свой сервер ----------
  const uidOf = () => { let u; try { u = JSON.parse(localStorage.getItem('tropa.uid')); } catch {} if (!/^[a-z0-9]{10,16}$/.test(u || '')) { u = rand(); try { localStorage.setItem('tropa.uid', JSON.stringify(u)); } catch {} } return u; };
  class Own {
    constructor() { this.up = false; this.url = SERVER; this.wait = 800; this.sub = null; }
    open() {
      clearTimeout(this.tm); const c = this.sub; if (!c) return; let ws; try { ws = this.ws = new WebSocket(SERVER.replace(/^http/, 'ws') + '/ws?room=' + c + '&u=' + uidOf()); } catch { return; }
      ws.onopen = () => { if (this.ws !== ws) return; this.up = true; this.wait = 800; state(); if (mine.g) this.pub({ k: 'g', g: mine.g }); };
      ws.onmessage = e => { if (e.data === 'pong') return; try { hear(this, TOPIC + c, JSON.parse(e.data)); } catch {} };
      ws.onclose = e => { if (this.ws !== ws) return; this.up = false; this.why = e.code; state(); if (e.code === 4403) { window.dispatchEvent(new Event('tropa-ban')); return; } if (this.sub) this.tm = setTimeout(() => this.open(), this.wait); this.wait = Math.min(15000, this.wait * 1.7); };
    }
    join(c) { if (this.sub === c) return; this.quit(); this.sub = c; this.open(); }
    quit() { clearTimeout(this.tm); this.sub = null; const w = this.ws; this.ws = null; this.up = false; try { w && w.close(1000); } catch {} }
    pub(m) { if (!this.up || this.ws.readyState !== 1 || this.ws.bufferedAmount > 40000) return; this.ws.send(JSON.stringify({ f: me, ...m })); }
    ping() { if (this.up) try { this.ws.send('ping'); } catch {} }
    again() { const c = this.sub; if (c) { this.quit(); this.wait = 800; this.join(c); } }
  }
  const relays = [...(SERVER ? [new Own()] : []), ...RELAYS.map(u => new Relay(u))];
  // один ретранслятор, если через него слышно всех; иначе шлю во все
  function cast(m, all) { const need = [...rel.keys()].filter(i => !live(cons.get(i))), t = Date.now(); const one = !all && need.length && relays.find(r => r.up && need.every(i => t - ((rel.get(i).by || new Map()).get(r) || 0) < 6000)); (one ? [one] : relays).forEach(r => r.pub({ f: me, ...m })); }
  function hear(r, topic, m) {
    if (!code || topic !== TOPIC + code || !m || typeof m.f !== 'string' || m.f.length > 40 || m.f === me) return;
    if (m.k === 'bye') { rel.delete(m.f); const c = cons.get(m.f); if (c) gone(c); else lost(m.f); return; }
    if (m.k === 'full') { if (m.to === me && onFull) onFull(); return; }
    let e = rel.get(m.f);
    if (!e) {
      if (new Set([...rel.keys(), ...cons.keys()]).size >= MAX - 1 && !cons.has(m.f)) { if (m.k === 'find' && mine.g) r.pub({ f: me, k: 'full', to: m.f }); return; }
      rel.set(m.f, e = { by: new Map() });
    }
    e.seen = Date.now(); e.by.set(r, e.seen);
    if (m.k === 'find' && mine.g) { r.pub({ f: me, k: 'g', g: mine.g }); }
    if (mine.g && me < m.f) link(m.f);
    if (m.k === 'g' && m.g && typeof m.g === 'object') recv(m.f, m.g);
  }

  // ---------- прямая связь ----------
  function start() {
    peer = new Peer(me, opts());
    peer.on('open', () => { tries = 0; pUp = true; state(); });
    peer.on('connection', c => { const k = c.metadata && c.metadata.code; if (!code || k !== code || cons.size >= MAX) { c.on('open', () => c.close()); return; } wire(c); });
    peer.on('disconnected', () => { pUp = false; state(); if (!peer.destroyed) setTimeout(back, Math.min(15000, 1000 * 2 ** tries++)); });
    peer.on('close', () => { pUp = false; state(); setTimeout(start, 3000); });
    peer.on('error', e => { if (e.type === 'peer-unavailable') { const c = cons.get(String(e.message).split(' ').pop()); if (c && !c.open) gone(c); } });
  }
  const back = () => { try { if (peer.disconnected && !peer.destroyed) peer.reconnect(); } catch {} };
  // Телефон спал или игру сворачивали: старая связь мертва, хотя браузер этого не замечает
  function wake() {
    beat = Date.now(); tries = 0; relays.forEach(r => r.again());
    try { if (!peer.destroyed && !peer.disconnected) peer.disconnect(); } catch {}
    back();
    if (anchor) { const a = anchor; anchor = null; a.destroy(); setTimeout(claim, 1200); }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) hid = Date.now(); else if (hid && Date.now() - hid > 1500) { hid = 0; wake(); } });
  window.addEventListener('online', wake);
  function wire(c) {
    const old = cons.get(c.peer); if (old && old !== c) { if (old.open) { c.on('open', () => c.close()); return; } old.dead = 1; old.close(); }
    c.born = c.born || Date.now(); cons.set(c.peer, c);
    c.on('open', () => { try { c.send({ g: mine.g || null }); } catch {} });
    c.on('data', m => {
      if (!m || typeof m !== 'object' || c.dead) return; c.seen = Date.now();
      if (Array.isArray(m.know)) { for (const i of m.know.slice(0, MAX)) if (typeof i === 'string' && i.length < 60 && me < i) link(i); return; }
      if (m.g || !rel.has(c.peer)) recv(c.peer, m.g);
    });
    c.on('close', () => gone(c)); c.on('error', () => gone(c));
  }
  const failed = new Map();
  function gone(c) { if (cons.get(c.peer) !== c) return; if (!c.open) failed.set(c.peer, Date.now()); c.dead = 1; cons.delete(c.peer); lost(c.peer); }
  const link = id => { if (id === me || cons.has(id) || cons.size >= MAX || !pUp || Date.now() - (failed.get(id) || 0) < 20000) return; const c = peer.connect(id, { reliable: false, serialization: 'json', metadata: { code } }); if (c) wire(c); };

  // «Маяк» с кодом отряда для поиска через PeerJS
  function claim() {
    if (anchor || claiming || !code || !pUp) return; claiming = true;
    const my = code, a = new Peer(PRE + my, opts()), end = () => { claiming = false; };
    a.on('open', () => { end(); if (code !== my) { a.destroy(); return; } anchor = a; });
    a.on('connection', c => c.on('open', () => { c.send(cons.size >= MAX - 1 ? { full: 1 } : { ids: [me, ...cons.keys()] }); setTimeout(() => c.close(), 3000); }));
    a.on('disconnected', () => { if (!a.destroyed) a.destroy(); });
    a.on('close', () => { end(); if (anchor === a) anchor = null; });
    a.on('error', e => { end(); a.destroy(); if (e.type === 'unavailable-id' && code === my) ask(my).then(l => l.forEach(link), () => {}); });
  }
  function ask(k) {
    return new Promise((ok, no) => {
      if (!pUp) return no('net');
      const c = peer.connect(PRE + k, { reliable: true, serialization: 'json' }); if (!c) return no('net'); let done = 0;
      const end = (f, v) => { if (done) return; done = 1; clearTimeout(t); peer.off('error', bad); f(v); setTimeout(() => c.close(), 200); };
      const bad = e => { if (e.type === 'peer-unavailable' && String(e.message).includes(PRE + k)) end(no, 'none'); };
      const t = setTimeout(() => end(no, 'link'), 7000);
      peer.on('error', bad);
      c.on('data', m => { if (m && m.full) end(no, 'full'); else if (m && Array.isArray(m.ids)) end(ok, m.ids.filter(i => typeof i === 'string' && i.length < 60).slice(0, MAX)); });
    });
  }
  function leave() {
    if (code) cast({ k: 'bye' }, 1); code = null; relays.forEach(r => r.quit()); rel.clear(); failed.clear();
    if (anchor) { const a = anchor; anchor = null; a.destroy(); }
    for (const c of [...cons.values()]) { gone(c); setTimeout(() => c.close(), 300); } for (const id of [...peers.keys()]) lost(id);
  }
  function enter(k) { leave(); code = k; relays.forEach(r => r.join(k)); }

  setInterval(() => {
    const t = Date.now(); if (t - beat > 9000) wake(); beat = t; relays.forEach(r => r.ping());
    for (const c of [...cons.values()]) if (c.open ? t - (c.seen || (c.seen = t)) > 7000 : t - c.born > 12000) { gone(c); c.close(); }
    for (const [id, e] of [...rel]) if (t - e.seen > 10000) { rel.delete(id); lost(id); }
    if (!code) return;
    for (const c of cons.values()) if (c.open) try { c.send({ know: [...cons.keys()] }); } catch {}
    if (!mine.g) return; cast({ k: 'here' }, 1);
    if (!anchor && window.game && window.game.Net.isHost()) claim();
  }, 3000);

  const room = {
    onPeers: f => { hears.push(f); tell([...peers.values()], []); }, onConnection: f => { conns.push(f); f(isUp()); }, connected: isUp,
    presence: async p => {
      mine = { ...mine, ...p }; const g = mine.g || null; if (g) hunt++;
      if (g && g.pc !== code) { enter(g.pc); claim(); }
      for (const c of cons.values()) if (c.open && !(c.dataChannel && c.dataChannel.bufferedAmount > 60000)) try { c.send({ g }); } catch {}
      if (!g) { if (code) leave(); return; }
      const t = performance.now(); if (t - sent > 90 && [...rel.keys()].some(i => !live(cons.get(i)))) { sent = t; cast({ k: 'g', g }); }
    }
  };
  window.SRV = {
    p2p: true, connected: isUp, relays, ready: () => relays.some(r => r.up) || !!anchor,
    how: id => live(cons.get(id)) ? 'напрямую' : SERVER && relays[0].up && Date.now() - (((rel.get(id) || {}).by || new Map()).get(relays[0]) || 0) < 6000 ? 'через сервер' : 'через ретранслятор',
    async find(k, say) {
      const my = ++hunt, end = Date.now() + 120000, sleep = t => new Promise(f => setTimeout(f, t)); let full = 0, n = 0; enter(k); onFull = () => { full = 1; };
      while (hunt === my && Date.now() < end) {
        cast({ k: 'find' }, 1);
        if (n % 8 === 0) ask(k).then(l => { if (hunt === my) l.forEach(link); }, e => { if (e === 'full') full = 1; });
        await sleep(1200); n++; if (hunt !== my) return;
        if (full) throw 'Отряд заполнен';
        if (n % 5 === 0) say(isUp() ? 'Отряд ' + k + ' пока не отвечает. Друг должен вернуться в игру и не сворачивать её. Жду…' : 'Нет интернета или связь заблокирована (проверь VPN). Пробую ещё…');
      }
      if (hunt === my) throw isUp() ? 'Отряд ' + k + ' не найден. Проверь код и попроси друга открыть игру' : 'Не получилось: нет связи с сервисами поиска. Проверь интернет и VPN';
    },
    cancel() { hunt++; if (!mine.g) leave(); }
  };
  // ---------- облачные сохранения и жалобы ----------
  let db = null, user = null;
  if (SERVER) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', ok = k => /^[A-Z0-9]{20,40}$/.test(k || ''); let key = null; try { key = localStorage.getItem('tropa.key'); } catch {}
    if (!ok(key)) { key = [...crypto.getRandomValues(new Uint8Array(24))].map(b => A[b % 32]).join(''); try { localStorage.setItem('tropa.key', key); } catch {} }
    const api = async (method, path, o) => { let r; try { r = await fetch(SERVER + path, { method, headers: { authorization: 'Bearer ' + key }, body: o === undefined ? undefined : JSON.stringify(o) }); } catch { throw { code: 'unavailable' }; } if (!r.ok) throw { code: r.status === 400 ? 'invalid' : 'unavailable' }; return r.json(); };
    const subs = []; let at = 0;
    const load = async () => { at = Date.now(); try { const d = await api('GET', '/save'); const s = { docs: Object.entries(d.heroes).map(([id, h]) => ({ id, exists: true, data: () => h })), deleted: d.deleted, metadata: { fromCache: false } }; subs.forEach(f => f(s)); return 1; } catch { setTimeout(load, 20000); } };
    const last = p => p.split('/').pop();
    db = { collection: () => ({ onSnapshot: f => { subs.push(f); load(); } }), doc: p => ({ set: h => api('PUT', '/save/' + last(p), h), delete: () => api('DELETE', '/save/' + last(p)) }) };
    user = { id: async () => 'me' };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && subs.length && Date.now() - at > 60000) load(); });
    Object.assign(window.SRV, { key, wipe: () => api('DELETE', '/save'), report: r => api('POST', '/report', r),
      useKey(k) { k = String(k).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!ok(k)) return false; localStorage.setItem('tropa.key', k); location.reload(); return true; } });
  }
  window.claude = { use: async n => ({ room, db, user })[n] || null };
  if (!window.APP) start(); // в приложении только свой сервер, без сторонних служб
})();
