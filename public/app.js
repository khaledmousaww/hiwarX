// Hiwar X client. Transport: real server (server.js) or local demo mode (BroadcastChannel) when no server answers.
const $ = s => document.querySelector(s);
let ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
let T, me, room, myName, local, camTrack, screenStream, prevStream, peers = {}, state = { mic: true, cam: true }, pinId = null, side = null;
const qs = new URLSearchParams(location.search);
if (qs.get('room')) $('#room').value = qs.get('room');
$('#name').value = localStorage.getItem('hx-name') || '';
document.querySelectorAll('.langsel').forEach(sel => sel.innerHTML = Object.entries(I18N).map(([k, v]) => `<option value=${k}>${v.n}</option>`).join(''));
applyLang();
const rand = () => Math.random().toString(36).slice(2, 10);
const post = (p, b) => fetch('/api/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const icon = n => `<svg class="ic"><use href="#i-${n}"/></svg>`;

// ---------- audio levels (speaking indicator, mic meter, recording mix) ----------
let AC, recDest; const watchers = {};
function actx() { if (!AC) { AC = new (window.AudioContext || window.webkitAudioContext)(); recDest = AC.createMediaStreamDestination(); } if (AC.state === 'suspended') AC.resume(); return AC; }
function watch(key, stream, cb, mix) {
  if (!stream.getAudioTracks().length || watchers[key]) return;
  const ctx = actx(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(); an.fftSize = 512;
  src.connect(an); if (mix) src.connect(recDest);
  const buf = new Uint8Array(an.fftSize);
  watchers[key] = setInterval(() => { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) s += (v - 128) ** 2; cb(Math.min(1, Math.sqrt(s / buf.length) / 40)); }, 100);
}
function unwatch(key) { clearInterval(watchers[key]); delete watchers[key]; }

// ---------- transports ----------
let H = {};
async function connect(code, name, pass) {
  let r, j = null;
  try { r = await post('join', { room: code, name, password: pass }); j = await r.json(); } catch { r = null; }
  if (r && r.ok && j && j.id) return await serverTransport(j);
  if (j && j.error) throw new Error(j.error);
  return localTransport(code, name);
}
async function serverTransport(j) {
  try { ICE = await (await fetch('/api/ice')).json(); } catch {}
  setInterval(() => fetch('/api/ping').catch(() => {}), 4 * 60 * 1000); // keeps a free host awake during a call
  const t = { id: j.id, room: j.room, mode: 'server',
    start() {
      const es = new EventSource(`/api/events?id=${j.id}&room=${encodeURIComponent(j.room)}`); t.es = es;
      es.addEventListener('init', e => JSON.parse(e.data).peers.forEach(p => H.peer(p, true)));
      es.addEventListener('joined', e => H.peer(JSON.parse(e.data), false));
      es.addEventListener('left', e => H.left(JSON.parse(e.data).id));
      es.addEventListener('signal', e => { const m = JSON.parse(e.data); H.signal(m.from, m.data); });
      es.addEventListener('chat', e => H.chat(JSON.parse(e.data)));
    },
    signal: (to, data) => post('signal', { room: j.room, id: j.id, to, data }),
    chat: text => post('chat', { room: j.room, id: j.id, text }),
    leave() { try { navigator.sendBeacon('/api/leave', new Blob([JSON.stringify({ room: j.room, id: j.id })], { type: 'application/json' })); } catch {} t.es?.close(); } };
  return t;
}
function localTransport(code, name) {
  const id = rand(), bc = new BroadcastChannel('hiwarx-' + code);
  const t = { id, room: code, mode: 'local',
    start() {
      bc.onmessage = e => { const d = e.data;
        if (d.t === 'hello') { H.peer({ id: d.id, name: d.name }, false); bc.postMessage({ t: 'here', to: d.id, id, name }); }
        else if (d.t === 'here' && d.to === id) H.peer({ id: d.id, name: d.name }, true);
        else if (d.t === 'sig' && d.to === id) H.signal(d.from, d.data);
        else if (d.t === 'chat') H.chat(d.m);
        else if (d.t === 'bye') H.left(d.id); };
      bc.postMessage({ t: 'hello', id, name });
    },
    signal: (to, data) => bc.postMessage({ t: 'sig', to, from: id, data: JSON.parse(JSON.stringify(data)) }),
    chat(text) { const m = { from: id, name, text, t: Date.now() }; bc.postMessage({ t: 'chat', m }); H.chat(m); },
    leave() { bc.postMessage({ t: 'bye', id }); bc.close(); } };
  return t;
}

// ---------- tiles ----------
function tile(id, name, stream, muted, screen) {
  let t = document.getElementById('t-' + id);
  if (!t) { t = document.createElement('div'); t.id = 't-' + id;
    t.innerHTML = `<video autoplay playsinline></video><div class="cam-off"><b></b></div><div class="nm">${icon('mic-off')}<span></span></div>`;
    t.onclick = () => { pinId = pinId === id ? null : id; document.querySelectorAll('.tile').forEach(x => x.classList.toggle('pin', x.id === 't-' + pinId)); };
    $('#grid').appendChild(t); }
  t.className = 'tile' + (screen ? ' screen' : '') + (t.classList.contains('pin') ? ' pin' : '') + (t.classList.contains('muted') ? ' muted' : '') + (t.classList.contains('nocam') ? ' nocam' : '') + (t.classList.contains('speaking') ? ' speaking' : '');
  const v = t.querySelector('video'); v.muted = !!muted; if (v.srcObject !== stream) v.srcObject = stream;
  t.querySelector('.nm span').textContent = name; t.querySelector('.cam-off b').textContent = (name || '?').trim().charAt(0).toUpperCase();
  layout(); return t;
}
function setTileState(id, st) {
  const t = document.getElementById('t-' + id); if (!t) return;
  t.classList.toggle('muted', !st.mic); t.classList.toggle('nocam', !st.cam);
}
function layout() {
  const n = $('#grid').children.length; $('#count b').textContent = n + ' / 10';
  $('#grid').style.setProperty('--cols', n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4); renderPeople();
}
function renderPeople() {
  const rows = [{ id: 'me', name: myName + ' (' + t_('you') + ')', st: { ...state, cam: state.cam } }, ...Object.entries(peers).map(([id, p]) => ({ id, name: p.name, st: p.state }))];
  $('#plist').innerHTML = ''; rows.forEach(r => { const li = document.createElement('li'); const sp = document.createElement('span'); sp.textContent = r.name;
    li.append(sp); li.insertAdjacentHTML('beforeend', `<span class="${r.st.mic ? 'ok' : 'bad'}" title="${r.st.mic ? t_('on') : t_('muted')}">${icon(r.st.mic ? 'mic' : 'mic-off')}</span><span class="${r.st.cam ? 'ok' : 'bad'}" title="${r.st.cam ? t_('on') : t_('camOff')}">${icon(r.st.cam ? 'cam' : 'cam-off')}</span>`);
    $('#plist').appendChild(li); });
}
const t_ = k => I18N[LANG][k];

// ---------- peers ----------
function sendState(to) { const d = { state: { ...state } }; to ? T.signal(to, d) : Object.keys(peers).forEach(id => T.signal(id, d)); }
function makePeer(id, name, initiator) {
  if (peers[id]) return peers[id];
  const pc = new RTCPeerConnection(ICE), p = { pc, name, stream: new MediaStream(), state: { mic: true, cam: true } };
  peers[id] = p;
  local.getTracks().forEach(t => pc.addTrack(t, local));
  pc.ontrack = e => { p.stream.addTrack(e.track); tile(id, name, p.stream, false); setTileState(id, p.state);
    if (e.track.kind === 'audio') watch('p' + id, p.stream, lv => document.getElementById('t-' + id)?.classList.toggle('speaking', lv > 0.12 && p.state.mic), true); };
  pc.onicecandidate = e => e.candidate && T.signal(id, { ice: e.candidate });
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') pc.restartIce(); };
  if (initiator) pc.onnegotiationneeded = async () => { await pc.setLocalDescription(await pc.createOffer()); T.signal(id, { sdp: pc.localDescription }); };
  setTimeout(() => sendState(id), 800);
  return p;
}
function drop(id) { const p = peers[id]; if (p) { p.pc.close(); delete peers[id]; } unwatch('p' + id); document.getElementById('t-' + id)?.remove(); layout(); }

// ---------- lobby preview ----------
$('#gen').onclick = () => $('#room').value = rand().slice(0, 6);
$('#prevbtn').onclick = async () => {
  try { prevStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); } catch { return $('#err').textContent = t_('perm'); }
  $('#prev').srcObject = prevStream; $('#prevbox').hidden = false;
  watch('prev', prevStream, lv => $('#pmeter').style.width = Math.round(lv * 100) + '%');
};
function tg(stream, kind, btn, on, off) { const t = kind === 'audio' ? stream?.getAudioTracks()[0] : stream?.getVideoTracks()[0]; if (!t) return; t.enabled = !t.enabled; btn.classList.toggle('off', !t.enabled); btn.querySelector('use').setAttribute('href', '#i-' + (t.enabled ? on : off)); }
$('#pmic').onclick = e => tg(prevStream, 'audio', e.currentTarget, 'mic', 'mic-off');
$('#pcam').onclick = e => tg(prevStream, 'video', e.currentTarget, 'cam', 'cam-off');

// ---------- join ----------
async function join() {
  $('#err').textContent = '';
  const name = $('#name').value.trim(), code = $('#room').value.trim().toLowerCase();
  if (!name || !code) return $('#err').textContent = t_('need');
  if (prevStream) local = prevStream;
  else try { local = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { try { local = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return $('#err').textContent = t_('perm'); } }
  try { T = await connect(code, name, $('#pass').value); } catch (e) { if (!prevStream) local.getTracks().forEach(t => t.stop()); return $('#err').textContent = e.message; }
  unwatch('prev');
  camTrack = local.getVideoTracks()[0];
  state = { mic: local.getAudioTracks()[0]?.enabled !== false, cam: camTrack ? camTrack.enabled : false };
  myName = name; me = T.id; room = T.room; localStorage.setItem('hx-name', name); window.ROOM = room;
  $('#lobby').hidden = true; $('#call').hidden = false; $('#banner').hidden = T.mode !== 'local'; applyLang();
  history.replaceState(null, '', '?room=' + encodeURIComponent(room));
  tile('me', name + ' (' + t_('you') + ')', local, true); setTileState('me', state); syncButtons();
  watch('me', local, lv => { $('#fmeter').style.width = (state.mic ? Math.round(lv * 100) : 0) + '%'; document.getElementById('t-me')?.classList.toggle('speaking', state.mic && lv > 0.12); }, true);
  H = {
    peer: (p, init) => makePeer(p.id, p.name, init), left: drop,
    signal: async (from, data) => { const p = peers[from]; if (!p) return; const pc = p.pc;
      if (data.state) { p.state = data.state; setTileState(from, p.state); renderPeople(); }
      if (data.sdp) { await pc.setRemoteDescription(data.sdp); if (data.sdp.type === 'offer') { await pc.setLocalDescription(await pc.createAnswer()); T.signal(from, { sdp: pc.localDescription }); } }
      else if (data.ice) { try { await pc.addIceCandidate(data.ice); } catch {} } },
    chat: m => { const d = document.createElement('div'); d.className = 'm'; const b = document.createElement('b'); b.textContent = m.from === me ? t_('you') : m.name;
      const s = document.createElement('span'); s.textContent = m.text; d.append(b, s); $('#msgs').appendChild(d); $('#msgs').scrollTop = 1e9; } };
  T.start(); loadDevices();
}
$('#join').onclick = join;
['name', 'room', 'pass'].forEach(i => $('#' + i).addEventListener('keydown', e => e.key === 'Enter' && join()));

// ---------- controls ----------
function syncButtons() {
  $('#mic').classList.toggle('off', !state.mic); $('#mic use').setAttribute('href', '#i-' + (state.mic ? 'mic' : 'mic-off'));
  $('#cam').classList.toggle('off', !state.cam); $('#cam use').setAttribute('href', '#i-' + (state.cam ? 'cam' : 'cam-off'));
  setTileState('me', state); renderPeople();
}
$('#mic').onclick = () => { const t = local.getAudioTracks()[0]; if (!t) return; t.enabled = state.mic = !t.enabled; syncButtons(); sendState(); };
$('#cam').onclick = () => { if (!camTrack) return; camTrack.enabled = state.cam = !camTrack.enabled; syncButtons(); sendState(); };
function openSide(which) {
  side = side === which ? null : which; $('#side').hidden = !side; $('#people').hidden = side !== 'people'; $('#chat').hidden = side !== 'chat';
  $('#pbtn').classList.toggle('sel', side === 'people'); $('#chatbtn').classList.toggle('sel', side === 'chat');
}
$('#pbtn').onclick = () => openSide('people'); $('#chatbtn').onclick = () => openSide('chat');
$('#cform').onsubmit = e => { e.preventDefault(); const t = $('#ctext').value.trim(); if (t) T.chat(t); $('#ctext').value = ''; };
$('#copy').onclick = () => { navigator.clipboard?.writeText(location.href); $('#copylbl').textContent = t_('copied'); setTimeout(() => $('#copylbl').textContent = t_('link'), 1500); };
function setVideo(track) { Object.values(peers).forEach(p => p.pc.getSenders().find(s => s.track?.kind === 'video')?.replaceTrack(track)); }
$('#share').onclick = async () => {
  if (screenStream) return stopShare();
  try { screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true }); } catch { return; }
  const t = screenStream.getVideoTracks()[0]; setVideo(t); t.onended = stopShare;
  $('#share').classList.add('off'); tile('me', t_('yourScreen'), screenStream, true, true);
};
function stopShare() { screenStream?.getTracks().forEach(t => t.stop()); screenStream = null; setVideo(camTrack); $('#share').classList.remove('off'); tile('me', myName + ' (' + t_('you') + ')', local, true); }

// ---------- recording (grid + mixed audio -> .webm download) ----------
let rec, recTimer;
$('#rec').onclick = () => {
  if (rec) { rec.stop(); return; }
  actx(); const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720; const g = cv.getContext('2d');
  recTimer = setInterval(() => { g.fillStyle = '#050a14'; g.fillRect(0, 0, 1280, 720);
    const vs = [...document.querySelectorAll('#grid .tile video')], n = vs.length || 1, c = Math.ceil(Math.sqrt(n)), r = Math.ceil(n / c), w = 1280 / c, h = 720 / r;
    vs.forEach((v, i) => { if (!v.videoWidth) return; const sc = Math.min((w - 8) / v.videoWidth, (h - 8) / v.videoHeight), dw = v.videoWidth * sc, dh = v.videoHeight * sc;
      g.drawImage(v, (i % c) * w + (w - dw) / 2, Math.floor(i / c) * h + (h - dh) / 2, dw, dh); }); }, 100);
  const st = cv.captureStream(10); recDest.stream.getAudioTracks().forEach(t => st.addTrack(t));
  const chunks = []; rec = new MediaRecorder(st, { mimeType: MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '' });
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onstop = () => { clearInterval(recTimer); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' })); a.download = 'hiwarx-' + room + '-' + Date.now() + '.webm'; a.click(); rec = null; $('#rec').classList.remove('rec'); $('#reclbl').textContent = t_('rec'); };
  rec.start(1000); $('#rec').classList.add('rec'); $('#reclbl').textContent = t_('stopRec');
};

// ---------- settings: choose devices ----------
async function loadDevices() {
  const ds = await navigator.mediaDevices.enumerateDevices();
  const fill = (id, kind, cur) => { const s = $(id); s.innerHTML = ''; ds.filter(d => d.kind === kind).forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || (kind + ' ' + (i + 1)); if (d.deviceId === cur) o.selected = true; s.appendChild(o); }); };
  fill('#micsel', 'audioinput', local.getAudioTracks()[0]?.getSettings().deviceId); fill('#camsel', 'videoinput', camTrack?.getSettings().deviceId); fill('#spksel', 'audiooutput');
}
$('#setbtn').onclick = () => { loadDevices(); $('#dlg').hidden = false; }; $('#dclose').onclick = () => $('#dlg').hidden = true;
async function swap(kind, id) {
  const ns = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: { deviceId: { exact: id } } } : { video: { deviceId: { exact: id } } });
  const nt = ns.getTracks()[0], old = kind === 'audio' ? local.getAudioTracks()[0] : camTrack; nt.enabled = old ? old.enabled : true;
  Object.values(peers).forEach(p => p.pc.getSenders().find(s => s.track?.kind === kind)?.replaceTrack(nt));
  if (old) { local.removeTrack(old); old.stop(); } local.addTrack(nt); if (kind === 'video') { camTrack = nt; if (!screenStream) setVideo(nt); }
  if (kind === 'audio') { unwatch('me'); watch('me', local, lv => { $('#fmeter').style.width = (state.mic ? Math.round(lv * 100) : 0) + '%'; document.getElementById('t-me')?.classList.toggle('speaking', state.mic && lv > 0.12); }, true); }
  document.querySelector('#t-me video').srcObject = local;
}
$('#micsel').onchange = e => swap('audio', e.target.value); $('#camsel').onchange = e => swap('video', e.target.value);
$('#spksel').onchange = e => document.querySelectorAll('video').forEach(v => v.setSinkId?.(e.target.value));

function leave() { T?.leave(); rec?.stop(); location.href = location.pathname; }
$('#leave').onclick = leave; addEventListener('beforeunload', () => T?.leave());
