// Прямая связь телефонов. Поиск друг друга по коду идёт через бесплатный сервис PeerJS,
// а состояние игры телефоны передают напрямую. Своего сервера нет.
(() => {
  const PRE = 'tropa-oskolkov-1-', MAX = 6, OPT = window.PEER_OPTS || {};
  let me = 'me', peer = null, up = false, mine = {}, code = null, anchor = null, claiming = false, tries = 0;
  const cons = new Map(), peers = new Map(), hears = [], conns = [];
  const self = () => ({ peer: me, sameTab: true, isMe: true, kind: 'viewer', presence: mine });
  const tell = (joined, left) => { const all = [self(), ...peers.values()]; for (const f of hears) f({ peers: all, joined, left, updated: [] }); };
  const state = v => { up = v; conns.forEach(f => f(v)); };

  function start() {
    peer = new Peer(OPT);
    peer.on('open', id => { me = id; tries = 0; tell([], []); state(true); });
    peer.on('connection', c => { const k = c.metadata && c.metadata.code; if (!code || k !== code || cons.size >= MAX) { c.on('open', () => c.close()); return; } wire(c); });
    peer.on('disconnected', () => { state(false); if (!peer.destroyed) setTimeout(() => { try { if (peer.disconnected && !peer.destroyed) peer.reconnect(); } catch {} }, Math.min(15000, 1000 * 2 ** tries++)); });
    peer.on('close', () => { state(false); setTimeout(start, 3000); });
    peer.on('error', e => { if (e.type === 'peer-unavailable') { const id = String(e.message).split(' ').pop(); const c = cons.get(id); if (c && !c.open) gone(c); } });
  }
  // соединение с одним игроком
  function wire(c) {
    const old = cons.get(c.peer); if (old && old !== c) { if (old.open) { c.on('open', () => c.close()); return; } old.dead = 1; old.close(); }
    cons.set(c.peer, c); let tick = 0;
    c.on('open', () => { try { c.send({ g: mine.g || null }); } catch {} });
    c.on('data', m => {
      if (!m || typeof m !== 'object' || c.dead) return; c.seen = Date.now();
      if (Array.isArray(m.know)) { for (const i of m.know.slice(0, MAX)) if (typeof i === 'string' && i.length < 60 && me < i) link(i); return; }
      if (m.g && typeof m.g.t === 'number') { if (m.g.t < tick) return; tick = m.g.t; } else tick = 0;
      const w = { peer: c.peer, sameTab: false, isMe: false, kind: 'viewer', presence: { g: m.g || null } };
      peers.set(c.peer, w); tell([w], []);
    });
    c.on('close', () => gone(c)); c.on('error', () => gone(c));
  }
  function gone(c) { if (cons.get(c.peer) !== c) return; c.dead = 1; cons.delete(c.peer); const w = peers.get(c.peer); peers.delete(c.peer); if (w) tell([], [w]); }
  const link = id => { if (id === me || cons.has(id) || cons.size >= MAX || !up) return; const c = peer.connect(id, { reliable: false, serialization: 'json', metadata: { code } }); if (c) { c.born = Date.now(); wire(c); } };

  // «Маяк» с кодом отряда: по нему новый игрок узнаёт, к кому подключаться. Держит его ведущий.
  function claim() {
    if (anchor || claiming || !code || !up) return; claiming = true;
    const my = code, a = new Peer(PRE + my, OPT), end = () => { claiming = false; };
    a.on('open', () => { end(); if (code !== my) { a.destroy(); return; } anchor = a; conns.forEach(f => f(up)); });
    a.on('connection', c => c.on('open', () => { const full = cons.size >= MAX - 1; c.send(full ? { full: 1 } : { ids: [me, ...cons.keys()] }); setTimeout(() => c.close(), 3000); }));
    a.on('disconnected', () => { if (!a.destroyed) a.destroy(); });
    a.on('close', () => { end(); if (anchor === a) { anchor = null; conns.forEach(f => f(up)); } });
    a.on('error', e => { end(); a.destroy(); if (e.type === 'unavailable-id' && code === my) ask(my).then(l => l.forEach(link), () => {}); });
  }
  // спросить у маяка список игроков
  function ask(k) {
    return new Promise((ok, no) => {
      if (!up) return no('Нет интернета или сервис поиска не отвечает. Попробуй ещё раз');
      const c = peer.connect(PRE + k, { reliable: true, serialization: 'json' }); let done = 0;
      const end = (f, v) => { if (done) return; done = 1; clearTimeout(t); peer.off('error', bad); f(v); setTimeout(() => c.close(), 200); };
      const bad = e => { if (e.type === 'peer-unavailable' && String(e.message).includes(PRE + k)) end(no, 'Отряд ' + k + ' не найден. Проверь код и что у друга открыта игра'); };
      const t = setTimeout(() => end(no, 'Телефоны не смогли соединиться. Подключитесь к одному Wi-Fi или раздайте интернет с телефона'), 15000);
      peer.on('error', bad);
      c.on('data', m => { if (m && m.full) end(no, 'Отряд заполнен'); else if (m && Array.isArray(m.ids)) end(ok, m.ids.filter(i => typeof i === 'string' && i.length < 60).slice(0, MAX)); });
    });
  }
  function leave() { code = null; if (anchor) { const a = anchor; anchor = null; a.destroy(); } for (const c of [...cons.values()]) { gone(c); setTimeout(() => c.close(), 300); } }

  setInterval(() => {
    const t = Date.now();
    for (const c of [...cons.values()]) if (c.open ? t - (c.seen || (c.seen = t)) > 9000 : t - (c.born || (c.born = t)) > 15000) { gone(c); c.close(); }
    if (code) for (const c of cons.values()) if (c.open) try { c.send({ know: [...cons.keys()] }); } catch {} // достроить связи между всеми
    if (!code || !mine.g || anchor) return;
    if (window.game && window.game.Net.isHost()) claim(); // ведущий ушёл: код отряда подхватывает следующий
  }, 3000);

  const room = {
    onPeers: f => { hears.push(f); tell([...peers.values()], []); }, onConnection: f => { conns.push(f); f(up); }, connected: () => up,
    presence: async p => {
      mine = { ...mine, ...p }; const g = mine.g || null;
      for (const c of cons.values()) if (c.open && !(c.dataChannel && c.dataChannel.bufferedAmount > 60000)) try { c.send({ g }); } catch {}
      if (!g) { if (code) leave(); } else if (g.pc !== code) { leave(); code = g.pc; claim(); }
    }
  };
  window.SRV = {
    p2p: true, connected: () => up, ready: () => !!anchor || cons.size > 0,
    async find(k) { leave(); const ids = await ask(k); code = k; ids.forEach(link); },
    cancel() { if (!mine.g) leave(); }
  };
  window.claude = { use: async n => n === 'room' ? room : null };
  start();
})();
