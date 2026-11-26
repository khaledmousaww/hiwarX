// Hiwar X - zero-dependency signaling server (Node 18+). Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000, MAX = 10;
const rooms = new Map(); // code -> {password, peers: Map(id -> {name, res})}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
const push = (peer, ev, data) => peer.res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
function removePeer(code, id) {
  const room = rooms.get(code); if (!room || !room.peers.has(id)) return;
  room.peers.delete(id);
  room.peers.forEach(p => push(p, 'left', { id }));
  if (!room.peers.size) rooms.delete(code);
}
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz' || url.pathname === '/api/ping') return send(res, 200, { ok: true, rooms: rooms.size });
  if (req.method === 'GET' && url.pathname === '/api/ice') {
    const ice = [{ urls: 'stun:stun.l.google.com:19302' }];
    if (process.env.TURN_URL) ice.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER || '', credential: process.env.TURN_PASS || '' });
    return send(res, 200, { iceServers: ice });
  }
  if (req.method === 'POST' && url.pathname === '/api/join') {
    const { room: code, name, password } = await body(req);
    const c = String(code || '').trim().toLowerCase().slice(0, 40), n = String(name || '').trim().slice(0, 30);
    if (!c || !n) return send(res, 400, { error: 'اكتب اسمك وكود الغرفة' });
    let room = rooms.get(c);
    if (!room) { room = { password: password || '', peers: new Map() }; rooms.set(c, room); }
    else if (room.password && room.password !== (password || '')) return send(res, 403, { error: 'الباسوورد غلط' });
    if (room.peers.size >= MAX) return send(res, 409, { error: 'الغرفة مليانة (10 أشخاص بحد أقصى)' });
    const id = crypto.randomBytes(6).toString('hex');
    room.peers.set(id, { name: n, res: null, pending: true });
    setTimeout(() => { const p = rooms.get(c)?.peers.get(id); if (p && p.pending) removePeer(c, id); }, 15000);
    return send(res, 200, { id, room: c });
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    const id = url.searchParams.get('id'), c = url.searchParams.get('room');
    const room = rooms.get(c), me = room?.peers.get(id);
    if (!me) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    me.res = res; me.pending = false;
    const existing = [...room.peers].filter(([k]) => k !== id).map(([k, v]) => ({ id: k, name: v.name }));
    push(me, 'init', { id, peers: existing });
    room.peers.forEach((p, k) => { if (k !== id && p.res) push(p, 'joined', { id, name: me.name }); });
    const ka = setInterval(() => res.write(': ka\n\n'), 20000);
    req.on('close', () => { clearInterval(ka); removePeer(c, id); });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/signal') {
    const { room: c, id, to, data } = await body(req);
    const room = rooms.get(c); const t = room?.peers.get(to);
    if (!room?.peers.has(id) || !t?.res) return send(res, 404, {});
    push(t, 'signal', { from: id, data }); return send(res, 200, {});
  }
  if (req.method === 'POST' && url.pathname === '/api/chat') {
    const { room: c, id, text } = await body(req);
    const room = rooms.get(c); const me = room?.peers.get(id);
    if (!me) return send(res, 404, {});
    const msg = { from: id, name: me.name, text: String(text || '').slice(0, 1000), t: Date.now() };
    room.peers.forEach(p => p.res && push(p, 'chat', msg)); return send(res, 200, {});
  }
  if (req.method === 'POST' && url.pathname === '/api/leave') {
    const { room: c, id } = await body(req); removePeer(c, id); return send(res, 200, {});
  }
  let f = url.pathname === '/' ? '/index.html' : url.pathname;
  const fp = path.join(__dirname, 'public', path.normalize(f).replace(/^(\.\.[\/\\])+/, ''));
  fs.readFile(fp, (e, d) => { if (e) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream' }); res.end(d); });
}).listen(PORT, '0.0.0.0', () => console.log('Hiwar X on http://localhost:' + PORT));
