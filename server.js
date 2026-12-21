const express = require('express');
const http = require('http');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
app.use(express.json());

const PAGE = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>マイクラ近接VC（自動距離連動）</title>
  <style>
    body { font-family: sans-serif; background: #0f1115; color: #fff; text-align: center; padding: 14px; margin: 0; }
    .box { max-width: 420px; margin: 12px auto; background: #1a1d24; padding: 18px; border-radius: 14px; }
    input, button, select { width: 100%; box-sizing: border-box; padding: 14px; font-size: 16px; border-radius: 10px; border: none; margin-top: 10px; }
    input, select { background: #262b36; color: #fff; }
    button { background: #00c853; color: #fff; font-weight: bold; }
    button.mute { background: #ff3d00; margin-top: 16px; }
    .status { font-size: 13px; color: #9aa0a6; margin-top: 8px; background: #13161c; padding: 10px; border-radius: 8px; }
    .card { background: #232832; padding: 14px; margin-top: 12px; border-radius: 10px; text-align: left; }
    .presets { display: flex; gap: 6px; margin-top: 8px; }
    .presets button { margin-top: 0; padding: 8px; font-size: 12px; background: #374151; }
    input[type="range"] { padding: 0; margin-top: 10px; accent-color: #00c853; }
    .badge { font-size: 12px; padding: 4px 10px; border-radius: 12px; background: #2979ff; color: #fff; }
  </style>
</head>
<body>
  <div class="box" id="login">
    <h2>🎙️ マイクラ近接VC</h2>
    <div class="status" id="connStatus">サーバー接続中...</div>
    <input type="text" id="mcName" placeholder="マイクラのゲーマータグを入力">
    <button onclick="joinVC()">通話に参加する</button>
  </div>

  <div class="box" id="room" style="display:none;">
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <strong style="font-size:18px; color:#00e676;" id="myName"></strong>
      <span class="badge" id="peerCount">参加者: 1人</span>
    </div>
    <div class="status" id="syncStatus">モード: 手動（マイクラ座標待機中）</div>

    <div style="margin-top:12px; text-align:left;">
      <label style="font-size:12px; color:#9aa0a6;">📻 無線チャンネル（同じ番号同士は距離無制限）:</label>
      <select id="channelSelect" onchange="changeChannel()">
        <option value="0">OFF（通常の近接距離モード）</option>
        <option value="1">📻 チャンネル 1（全体・チームA）</option>
        <option value="2">📻 チャンネル 2（チームB）</option>
        <option value="3">📻 チャンネル 3（秘密無線）</option>
      </select>
    </div>

    <div id="players" style="margin-top:10px;">
      <p style="font-size:13px; color:#777;">他の人が同じURLを開いて参加すると表示されます</p>
    </div>

    <button class="mute" id="muteBtn" onclick="toggleMute()">マイク: ON（タップでミュート）</button>
  </div>

  <script>
    let ws, myId, myName, myChannel = "0", isMuted = false, audioCtx, autoMode = false;
    const peers = {}; // id -> { name, channel, dist, nextTime }
    let latestPos = {};
    const wsUrl = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host;

    function connectWS() {
      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        document.getElementById('connStatus').innerText = '✅ サーバー接続完了！参加できます';
        document.getElementById('connStatus').style.color = '#00e676';
        if (myName) ws.send(JSON.stringify({ type: 'join', name: myName, channel: myChannel }));
      };
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
          const msg = JSON.parse(e.data);
          if (msg.type === 'welcome') myId = msg.id;
          if (msg.type === 'peers') syncPeers(msg.peers);
          if (msg.type === 'positions') handlePositions(msg.data);
        } else if (e.data instanceof ArrayBuffer) {
          playIncomingAudio(e.data);
        }
      };
      ws.onclose = () => {
        document.getElementById('connStatus').innerText = '再接続中...';
        setTimeout(connectWS, 2000);
      };
    }
    connectWS();
    setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"type":"ping"}'); }, 15000);

    function handlePositions(posMap) {
      latestPos = posMap || {};
      if (Object.keys(latestPos).length > 0 && !autoMode) {
        autoMode = true;
        document.getElementById('syncStatus').innerText = '🟢 マイクラの距離と自動連動中！';
        document.getElementById('syncStatus').style.color = '#00e676';
        renderPlayers();
      }
      const me = latestPos[myName];
      if (!me) return;
      for (const [id, p] of Object.entries(peers)) {
        const target = latestPos[p.name];
        if (target) {
          if (me.dim !== target.dim) {
            p.dist = 30;
          } else {
            const d = Math.hypot(me.x - target.x, me.y - target.y, me.z - target.z);
            p.dist = Math.min(30, Math.round(d));
          }
          const lbl = document.getElementById('lbl-' + id);
          if (lbl) lbl.innerText = getStatusText(p);
        }
      }
    }

    async function joinVC() {
      myName = document.getElementById('mcName').value.trim();
      if (!myName) return alert('名前を入力してください');

      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
        await audioCtx.resume();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
        });

        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);

        processor.onaudioprocess = (e) => {
          if (isMuted || !ws || ws.readyState !== 1 || !myId) return;
          const input = e.inputBuffer.getChannelData(0);
          const buf = new ArrayBuffer(16 + input.length * 2);
          const idView = new Uint8Array(buf, 0, 16);
          for (let i = 0; i < Math.min(myId.length, 16); i++) idView[i] = myId.charCodeAt(i);
          const pcmView = new Int16Array(buf, 16);
          for (let i = 0; i < input.length; i++) {
            const s = Math.max(-1, Math.min(1, input[i]));
            pcmView[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
          }
          ws.send(buf);
        };

        source.connect(processor);
        processor.connect(audioCtx.destination);
      } catch (err) {
        return alert('マイクが許可されませんでした。ChromeまたはSafariで開き、マイクを許可してください。');
      }

      document.getElementById('login').style.display = 'none';
      document.getElementById('room').style.display = 'block';
      document.getElementById('myName').innerText = myName;
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'join', name: myName, channel: myChannel }));
    }

    function playIncomingAudio(buf) {
      if (!audioCtx || buf.byteLength <= 16) return;
      const idBytes = new Uint8Array(buf, 0, 16);
      let senderId = '';
      for (let i = 0; i < 16 && idBytes[i] !== 0; i++) senderId += String.fromCharCode(idBytes[i]);

      const peer = peers[senderId];
      if (!peer) return;

      const isRadio = (myChannel !== "0" && myChannel === peer.channel);
      const vol = isRadio ? 1.0 : Math.max(0, 1 - peer.dist / 30);
      if (vol <= 0.01) return;

      const pcm = new Int16Array(buf, 16);
      const audioBuf = audioCtx.createBuffer(1, pcm.length, 16000);
      const channelData = audioBuf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) {
        channelData[i] = (pcm[i] / 0x8000) * vol;
      }

      const src = audioCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(audioCtx.destination);

      const now = audioCtx.currentTime;
      if (!peer.nextTime || peer.nextTime < now) peer.nextTime = now;
      src.start(peer.nextTime);
      peer.nextTime += audioBuf.duration;
    }

    function changeChannel() {
      myChannel = document.getElementById('channelSelect').value;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'update', channel: myChannel }));
      renderPlayers();
    }

    function toggleMute() {
      isMuted = !isMuted;
      const btn = document.getElementById('muteBtn');
      btn.innerText = isMuted ? 'マイク: ミュート中（タップで解除）' : 'マイク: ON（タップでミュート）';
      btn.style.background = isMuted ? '#616161' : '#ff3d00';
    }

    function syncPeers(list) {
      document.getElementById('peerCount').innerText = '参加者: ' + list.length + '人';
      const activeIds = new Set(list.map(p => p.id));
      for (const id of Object.keys(peers)) {
        if (!activeIds.has(id)) delete peers[id];
      }
      list.forEach(p => {
        if (p.id === myId) return;
        if (!peers[p.id]) {
          peers[p.id] = { name: p.name, channel: p.channel || "0", dist: 0, nextTime: 0 };
        } else {
          peers[p.id].channel = p.channel || "0";
        }
      });
      renderPlayers();
    }

    function setDist(id, val) {
      if (peers[id]) {
        peers[id].dist = parseInt(val, 10);
        const label = document.getElementById('lbl-' + id);
        const slider = document.getElementById('sld-' + id);
        if (label) label.innerText = getStatusText(peers[id]);
        if (slider) slider.value = peers[id].dist;
      }
    }

    function getStatusText(p) {
      if (myChannel !== "0" && myChannel === p.channel) return '📻 無線ch' + p.channel + ' (100%)';
      const vol = Math.round(Math.max(0, 1 - p.dist / 30) * 100);
      return p.dist === 0 ? '🟢 近く (100%)' : p.dist + 'm (' + vol + '%)';
    }

    function renderPlayers() {
      const container = document.getElementById('players');
      const list = Object.entries(peers);
      if (list.length === 0) {
        container.innerHTML = '<p style="font-size:13px; color:#777;">他の人が同じURLを開いて参加すると表示されます</p>';
        return;
      }
      container.innerHTML = '';
      list.forEach(([id, p]) => {
        const manualUI = autoMode ? '' : \`
          <input type="range" id="sld-\${id}" min="0" max="30" value="\${p.dist}" oninput="setDist('\${id}', this.value)">
          <div class="presets">
            <button onclick="setDist('\${id}', 0)">🗣️ 近く (100%)</button>
            <button onclick="setDist('\${id}', 15)">🚶 少し離れる (50%)</button>
            <button onclick="setDist('\${id}', 30)">🔇 遠い (0%)</button>
          </div>\`;
        container.innerHTML += \`
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>\${p.name}</strong>
              <span id="lbl-\${id}" style="font-size:13px; color:#00e676;">\${getStatusText(p)}</span>
            </div>
            \${manualUI}
          </div>\`;
      });
    }
  </script>
</body>
</html>`;

const clients = new Map();
const positions = {};

app.get('/', (_, res) => res.type('html').send(PAGE));
app.get('/health', (_, res) => res.send('OK'));

// マイクラ中継アプリから座標データを受け取る窓口
app.post('/pos', (req, res) => {
  const body = req.body;
  if (body?.header?.eventName === 'PlayerTravelled' && body?.body?.player) {
    const p = body.body.player;
    if (p.name && p.position) {
      positions[p.name] = { x: p.position.x, y: p.position.y, z: p.position.z, dim: p.dimension || 0 };
      broadcast({ type: 'positions', data: positions });
    }
  } else if (Array.isArray(body)) {
    body.forEach(p => { if (p.name) positions[p.name] = p; });
    broadcast({ type: 'positions', data: positions });
  }
  res.sendStatus(200);
});

wss.on('connection', (ws) => {
  const id = Math.random().toString(36).slice(2, 10);
  clients.set(ws, { id, name: null, channel: "0" });

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      for (const client of wss.clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(data, { binary: true });
        }
      }
      return;
    }
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'ping') return;
      if (msg.type === 'join') {
        clients.set(ws, { id, name: msg.name, channel: msg.channel || "0" });
        ws.send(JSON.stringify({ type: 'welcome', id }));
        broadcastPeers();
      } else if (msg.type === 'update') {
        const cur = clients.get(ws);
        if (cur) { cur.channel = msg.channel || "0"; broadcastPeers(); }
      }
    } catch (e) {}
  });

  ws.on('close', () => { clients.delete(ws); broadcastPeers(); });
});

function broadcast(obj) {
  const str = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(str);
}

function broadcastPeers() {
  broadcast({ type: 'peers', peers: Array.from(clients.values()).filter(c => c.name) });
}

server.listen(process.env.PORT || 3000);
