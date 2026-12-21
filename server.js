const express = require('express');
const http = require('http');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
app.use(express.json({ limit: '64kb' }));

const HTML_PAGE = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>マイクラ近接VC</title>
  <style>
    body { font-family: sans-serif; background: #121212; color: #fff; text-align: center; padding: 16px; margin: 0; }
    .box { max-width: 400px; margin: 16px auto; background: #1e1e1e; padding: 20px; border-radius: 12px; }
    input, button, select { width: 100%; box-sizing: border-box; padding: 14px; font-size: 16px; border-radius: 8px; border: none; margin-top: 10px; }
    input, select { background: #2c2c2c; color: #fff; }
    button { background: #2ecc71; color: #fff; font-weight: bold; }
    button.mute { background: #e74c3c; margin-top: 15px; }
    button.copy { background: #3498db; font-size: 14px; padding: 10px; }
    .status { font-size: 12px; color: #aaa; margin-top: 8px; background: #252525; padding: 8px; border-radius: 6px; }
    .card { background: #2a2a2a; padding: 12px; margin-top: 10px; border-radius: 8px; text-align: left; }
    .vol-bar { height: 6px; background: #2ecc71; border-radius: 3px; margin-top: 6px; }
    code { display: block; background: #111; padding: 8px; border-radius: 6px; font-size: 12px; word-break: break-all; margin-top: 6px; color: #2ecc71; }
  </style>
</head>
<body>
  <div class="box" id="login">
    <h2>🎙️ マイクラ近接VC</h2>
    <div class="status" id="connStatus">サーバー接続中...</div>
    <select id="playerSelect" onchange="document.getElementById('mcName').value=this.value" style="display:none;"></select>
    <input type="text" id="mcName" placeholder="マイクラのゲーマータグ">
    <button onclick="joinVC()">通話に参加する</button>
    <div style="margin-top:20px; text-align:left;">
      <span style="font-size:12px; color:#aaa;">マイクラ用コマンド:</span>
      <code id="wsCmd"></code>
      <button class="copy" onclick="copyCmd()">コマンドをコピー</button>
    </div>
  </div>
  <div class="box" id="room" style="display:none;">
    <h3>接続中: <span id="myName" style="color:#2ecc71;"></span></h3>
    <div class="status" id="roomConfig">通話範囲: 25m / 無線: OFF</div>
    <div id="players"></div>
    <button class="mute" id="muteBtn" onclick="toggleMute()">マイク: ON（タップでミュート）</button>
  </div>
  <script>
    let MAX_DIST = 25, RADIO_MODE = false, ws, myId, myName, localStream, isMuted = false;
    const peers = {}, audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const wsUrl = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host;
    document.getElementById('wsCmd').innerText = '/wsserver ' + wsUrl;
    function copyCmd() { navigator.clipboard.writeText(document.getElementById('wsCmd').innerText); alert('コピーしました'); }
    function connectWS() {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        document.getElementById('connStatus').innerText = '✅ サーバー接続完了';
        document.getElementById('connStatus').style.color = '#2ecc71';
        if (myName) ws.send(JSON.stringify({ type: 'join', name: myName }));
      };
      ws.onmessage = async (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'welcome') { myId = msg.id; MAX_DIST = msg.maxDist || 25; RADIO_MODE = !!msg.radio; updateConfigUI(); }
        if (msg.type === 'config') { MAX_DIST = msg.maxDist; RADIO_MODE = msg.radio; updateConfigUI(); }
        if (msg.type === 'peers') msg.peers.forEach(p => { if (p.id !== myId && !peers[p.id]) createPeer(p.id, p.name, true); });
        if (msg.type === 'signal') handleSignal(msg);
        if (msg.type === 'positions') { updateDropdown(msg.data); if (myName) updateVolumes(msg.data); }
      };
      ws.onclose = () => {
        document.getElementById('connStatus').innerText = '再接続中...';
        setTimeout(connectWS, 2000);
      };
    }
    connectWS();
    setInterval(() => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' })); }, 15000);
    function updateDropdown(list) {
      const sel = document.getElementById('playerSelect');
      if (list.length > 0) {
        sel.style.display = 'block';
        const cur = sel.value;
        sel.innerHTML = '<option value="">-- プレイヤー選択 --</option>' + list.map(p => '<option value="' + p.name + '">' + p.name + '</option>').join('');
        sel.value = cur;
      }
    }
    function updateConfigUI() { document.getElementById('roomConfig').innerText = '通話範囲: ' + MAX_DIST + 'm / 無線: ' + (RADIO_MODE ? 'ON' : 'OFF'); }
    async function joinVC() {
      myName = document.getElementById('mcName').value.trim();
      if (!myName) return alert('名前を入力してください');
      try {
        await audioCtx.resume();
        localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (e) { return alert('マイク許可が必要です'); }
      document.getElementById('login').style.display = 'none';
      document.getElementById('room').style.display = 'block';
      document.getElementById('myName').innerText = myName;
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'join', name: myName }));
    }
    function toggleMute() {
      isMuted = !isMuted;
      localStream.getAudioTracks()[0].enabled = !isMuted;
      const btn = document.getElementById('muteBtn');
      btn.innerText = isMuted ? 'マイク: ミュート中' : 'マイク: ON（タップでミュート）';
      btn.style.background = isMuted ? '#7f8c8d' : '#e74c3c';
    }
    async function createPeer(id, name, init) {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:google.com' }, { urls: 'stun:google.com' }] });
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
      const gainNode = audioCtx.createGain();
      gainNode.gain.value = 0;
      gainNode.connect(audioCtx.destination);
      peers[id] = { pc, gainNode, name };
      pc.ontrack = (e) => {
        audioCtx.createMediaStreamSource(e.streams[0]).connect(gainNode);
        const a = new Audio(); a.srcObject = e.streams[0]; a.muted = true; a.play().catch(() => {});
      };
      pc.onicecandidate = (e) => { if (e.candidate) ws.send(JSON.stringify({ type: 'signal', target: id, signal: { candidate: e.candidate } })); };
      if (init) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ws.send(JSON.stringify({ type: 'signal', target: id, signal: { sdp: pc.localDescription } }));
      }
    }
    async function handleSignal(msg) {
      if (!peers[msg.sender]) await createPeer(msg.sender, msg.senderName, false);
      const pc = peers[msg.sender].pc;
      if (msg.signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.signal.sdp));
        if (msg.signal.sdp.type === 'offer') {
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          ws.send(JSON.stringify({ type: 'signal', target: msg.sender, signal: { sdp: pc.localDescription } }));
        }
      } else if (msg.signal.candidate) await pc.addIceCandidate(new RTCIceCandidate(msg.signal.candidate));
    }
    function updateVolumes(pos) {
      const me = pos.find(p => p.name === myName), c = document.getElementById('players');
      c.innerHTML = '';
      Object.values(peers).forEach(p => {
        const t = pos.find(x => x.name === p.name);
        let vol = 0, label = '待機中...';
        if (RADIO_MODE) { vol = 1; label = '無線 (100%)'; }
        else if (me && t && me.dim === t.dim) {
          const d = Math.hypot(me.x - t.x, me.y - t.y, me.z - t.z);
          vol = Math.max(0, 1 - d / MAX_DIST);
          label = Math.round(d) + 'm (' + Math.round(vol * 100) + '%)';
        }
        p.gainNode.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.1);
        c.innerHTML += '<div class="card"><div style="display:flex;justify-content:space-between;"><strong>' + p.name + '</strong><span>' + label + '</span></div><div class="vol-bar" style="width:' + (vol * 100) + '%;"></div></div>';
      });
    }
  </script>
</body>
</html>`;

app.get('/', (req, res) => res.type('html').send(HTML_PAGE));
app.get('/health', (req, res) => res.status(200).send('OK'));
app.post('/coordinates', (req, res) => {
  if (!Array.isArray(req.body) || req.body.length > 100 || !req.body.every((p) =>
    p && typeof p.name === 'string' &&
    Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z) &&
    Number.isInteger(p.dim)
  )) {
    return res.status(400).json({ error: 'invalid coordinates payload' });
  }

  const now = Date.now();
  for (const p of req.body) playerPositions.set(p.name, { x: p.x, y: p.y, z: p.z, dim: p.dim, updatedAt: now });
  const list = [];
  for (const [name, pos] of playerPositions.entries()) if (now - pos.updatedAt < 10000) list.push({ name, ...pos });
  broadcast({ type: 'positions', data: list });
  return res.status(200).json({ ok: true });
});

const playerPositions = new Map(), clients = new Map();
let mcSocket = null, maxDistance = 25, radioMode = false;

wss.on('connection', (ws) => {
  const clientId = Math.random().toString(36).substring(2, 9);
  clients.set(ws, { id: clientId, name: null });
  ["PlayerTravelled", "PlayerMessage"].forEach((ev, i) => {
    ws.send(JSON.stringify({ header: { requestId: '00000000-0000-0000-0000-00000000000' + (i + 1), messagePurpose: 'subscribe', version: 1, messageType: 'commandRequest' }, body: { eventName: ev } }));
  });
  ws.on('message', (m) => {
    try {
      const msg = JSON.parse(m), ev = msg.header?.eventName;
      if (msg.type === 'ping') return;
      if (ev === 'PlayerTravelled' && msg.body?.player) {
        mcSocket = ws;
        const p = msg.body.player;
        if (p.name && p.position) {
          playerPositions.set(p.name, { x: p.position.x, y: p.position.y, z: p.position.z, dim: p.dimension || 0, updatedAt: Date.now() });
          const list = [], now = Date.now();
          for (const [n, pos] of playerPositions.entries()) if (now - pos.updatedAt < 10000) list.push({ name: n, ...pos });
          broadcast({ type: 'positions', data: list });
        }
        return;
      }
      const raw = msg.body?.message || msg.body?.statusMessage || '';
      if (raw.includes('vc:')) {
        mcSocket = ws;
        const match = raw.match(/vc:([a-zA-Z0-9_]+)(?:\s+([^\s"]+))?/);
        if (match) {
          const [, act, arg] = match;
          if (act === 'range' && arg && !isNaN(arg)) { maxDistance = Math.max(1, parseInt(arg, 10)); broadcast({ type: 'config', maxDist: maxDistance, radio: radioMode }); }
          else if (act === 'radio') { radioMode = (arg === 'on'); broadcast({ type: 'config', maxDist: maxDistance, radio: radioMode }); }
          else if (act === 'status' && mcSocket) sendMc(mcSocket, `tellraw @a {"rawtext":[{"text":"§a[近接VC] §f接続:${getPeers().length}人 / 距離:${maxDistance}m / 無線:${radioMode ? 'ON' : 'OFF'}"}]}`);
        }
        return;
      }
      if (msg.type === 'join') {
        clients.set(ws, { id: clientId, name: msg.name });
        ws.send(JSON.stringify({ type: 'welcome', id: clientId, maxDist: maxDistance, radio: radioMode }));
        broadcast({ type: 'peers', peers: getPeers() });
      } else if (msg.type === 'signal') {
        for (const [cWs, info] of clients.entries()) {
          if (info.id === msg.target && cWs.readyState === WebSocket.OPEN) {
            cWs.send(JSON.stringify({ type: 'signal', sender: clientId, senderName: clients.get(ws).name, signal: msg.signal }));
          }
        }
      }
    } catch (e) {}
  });
  ws.on('close', () => { clients.delete(ws); broadcast({ type: 'peers', peers: getPeers() }); });
});

setInterval(() => {
  if (mcSocket && mcSocket.readyState === WebSocket.OPEN) {
    mcSocket.ping();
  }
}, 15000);

function sendMc(ws, cmd) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ header: { requestId: Math.random().toString(36).slice(2), messagePurpose: 'commandRequest', version: 1, messageType: 'commandRequest' }, body: { origin: { type: 'player' }, commandLine: cmd, version: 1 } }));
}
function getPeers() { return Array.from(clients.values()).filter(c => c.name); }
function broadcast(d) { const s = JSON.stringify(d); for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(s); }

server.listen(process.env.PORT || 3000);
