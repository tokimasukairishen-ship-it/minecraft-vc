const express = require('express');
const http = require('http');
const WebSocket = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PAGE = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>マイクラ近接VC（ブラウザ完結版）</title>
  <style>
    body { font-family: sans-serif; background: #0f1115; color: #fff; text-align: center; padding: 14px; margin: 0; }
    .box { max-width: 420px; margin: 12px auto; background: #1a1d24; padding: 18px; border-radius: 14px; box-shadow: 0 6px 20px rgba(0,0,0,0.4); }
    input, button, select { width: 100%; box-sizing: border-box; padding: 13px; font-size: 16px; border-radius: 10px; border: none; margin-top: 10px; }
    input, select { background: #262b36; color: #fff; }
    button { background: #00c853; color: #fff; font-weight: bold; cursor: pointer; }
    button:active { opacity: 0.8; }
    button.mute { background: #ff3d00; margin-top: 16px; }
    .status { font-size: 12px; color: #9aa0a6; margin-top: 8px; background: #13161c; padding: 8px; border-radius: 8px; }
    .card { background: #232832; padding: 14px; margin-top: 12px; border-radius: 10px; text-align: left; }
    .presets { display: flex; gap: 6px; margin-top: 8px; }
    .presets button { margin-top: 0; padding: 8px; font-size: 12px; background: #374151; }
    input[type="range"] { padding: 0; margin-top: 10px; accent-color: #00c853; }
    .badge { font-size: 11px; padding: 3px 8px; border-radius: 12px; background: #2979ff; color: #fff; }
  </style>
</head>
<body>
  <div class="box" id="login">
    <h2>🎙️ マイクラ近接VC</h2>
    <div class="status" id="connStatus">サーバー接続中...（初回は最大50秒かかります）</div>
    <input type="text" id="mcName" placeholder="プレイヤー名（ニックネームOK）">
    <button onclick="joinVC()">通話に参加する</button>
  </div>

  <div class="box" id="room" style="display:none;">
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <strong style="font-size:18px; color:#00e676;" id="myName"></strong>
      <span class="badge" id="peerCount">参加者: 1人</span>
    </div>

    <div style="margin-top:12px; text-align:left;">
      <label style="font-size:12px; color:#9aa0a6;">📻 無線チャンネル（同じch同士は距離無制限で通話）:</label>
      <select id="channelSelect" onchange="changeChannel()">
        <option value="0">OFF（通常の近接距離モード）</option>
        <option value="1">📻 チャンネル 1（全体・チームA）</option>
        <option value="2">📻 チャンネル 2（チームB）</option>
        <option value="3">📻 チャンネル 3（秘密無線）</option>
      </select>
    </div>

    <div id="players" style="margin-top:10px;">
      <p style="font-size:13px; color:#777;">他のメンバーが参加するとここに表示されます</p>
    </div>

    <button class="mute" id="muteBtn" onclick="toggleMute()">マイク: ON（タップでミュート）</button>
  </div>

  <script>
    let ws, myId, myName, myChannel = "0", localStream, isMuted = false;
    const peers = {}; // id -> { pc, gainNode, filterNode, name, channel, dist }
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const wsUrl = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host;

    function connectWS() {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        document.getElementById('connStatus').innerText = '✅ サーバー接続完了！参加できます';
        document.getElementById('connStatus').style.color = '#00e676';
        if (myName) ws.send(JSON.stringify({ type: 'join', name: myName, channel: myChannel }));
      };
      ws.onmessage = async (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'welcome') myId = msg.id;
        if (msg.type === 'peers') syncPeers(msg.peers);
        if (msg.type === 'signal') handleSignal(msg);
      };
      ws.onclose = () => {
        document.getElementById('connStatus').innerText = '再接続中...';
        setTimeout(connectWS, 2000);
      };
    }
    connectWS();
    setInterval(() => { if (ws && ws.readyState === 1) ws.send('{"type":"ping"}'); }, 15000);

    async function joinVC() {
      myName = document.getElementById('mcName').value.trim();
      if (!myName) return alert('名前を入力してください');
      try {
        await audioCtx.resume();
        localStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
      } catch (e) {
        return alert('マイクの使用を許可してください');
      }
      document.getElementById('login').style.display = 'none';
      document.getElementById('room').style.display = 'block';
      document.getElementById('myName').innerText = myName;
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'join', name: myName, channel: myChannel }));
    }

    function changeChannel() {
      myChannel = document.getElementById('channelSelect').value;
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'update', channel: myChannel }));
      }
      renderPlayers();
    }

    function toggleMute() {
      isMuted = !isMuted;
      localStream.getAudioTracks()[0].enabled = !isMuted;
      const btn = document.getElementById('muteBtn');
      btn.innerText = isMuted ? 'マイク: ミュート中（タップで解除）' : 'マイク: ON（タップでミュート）';
      btn.style.background = isMuted ? '#616161' : '#ff3d00';
    }

    function syncPeers(list) {
      document.getElementById('peerCount').innerText = '参加者: ' + list.length + '人';
      const activeIds = new Set(list.map(p => p.id));

      // 退出した人を削除
      for (const id of Object.keys(peers)) {
        if (!activeIds.has(id)) {
          peers[id].pc.close();
          delete peers[id];
        }
      }

      // 新規参加者を接続・チャンネル情報更新
      list.forEach(p => {
        if (p.id === myId) return;
        if (!peers[p.id]) {
          createPeer(p.id, p.name, p.channel || "0", true);
        } else {
          peers[p.id].channel = p.channel || "0";
          applyAudio(p.id);
        }
      });
      renderPlayers();
    }

    async function createPeer(targetId, targetName, targetCh, isInitiator) {
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:google.com' },
          { urls: 'stun:google.com' }
        ]
      });
      localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

      const gainNode = audioCtx.createGain();
      const filterNode = audioCtx.createBiquadFilter();
      filterNode.type = 'allpass';
      filterNode.frequency.value = 1000;
      gainNode.gain.value = 1.0;

      gainNode.connect(filterNode);
      filterNode.connect(audioCtx.destination);

      peers[targetId] = { pc, gainNode, filterNode, name: targetName, channel: targetCh, dist: 0 };

      pc.ontrack = (e) => {
        const src = audioCtx.createMediaStreamSource(e.streams[0]);
        src.connect(gainNode);
        const audio = new Audio();
        audio.srcObject = e.streams[0];
        audio.muted = true;
        audio.play().catch(() => {});
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) ws.send(JSON.stringify({ type: 'signal', target: targetId, signal: { candidate: e.candidate } }));
      };

      if (isInitiator) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        ws.send(JSON.stringify({ type: 'signal', target: targetId, signal: { sdp: pc.localDescription } }));
      }
      renderPlayers();
    }

    async function handleSignal(msg) {
      if (!peers[msg.sender]) await createPeer(msg.sender, msg.senderName, "0", false);
      const pc = peers[msg.sender].pc;
      if (msg.signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.signal.sdp));
        if (msg.signal.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'signal', target: msg.sender, signal: { sdp: pc.localDescription } }));
        }
      } else if (msg.signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.signal.candidate));
      }
    }

    function setDist(id, val) {
      if (peers[id]) {
        peers[id].dist = parseInt(val, 10);
        applyAudio(id);
        const label = document.getElementById('lbl-' + id);
        const slider = document.getElementById('sld-' + id);
        if (label) label.innerText = getStatusText(peers[id]);
        if (slider) slider.value = peers[id].dist;
      }
    }

    function applyAudio(id) {
      const p = peers[id];
      if (!p) return;
      const isRadio = (myChannel !== "0" && myChannel === p.channel);
      if (isRadio) {
        p.gainNode.gain.setTargetAtTime(1.0, audioCtx.currentTime, 0.08);
        p.filterNode.type = 'bandpass';
        p.filterNode.frequency.setTargetAtTime(1200, audioCtx.currentTime, 0.08);
      } else {
        const vol = Math.max(0, 1 - p.dist / 30);
        p.gainNode.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.08);
        p.filterNode.type = 'allpass';
      }
    }

    function getStatusText(p) {
      if (myChannel !== "0" && myChannel === p.channel) return '📻 無線ch' + p.channel + ' (100%)';
      const vol = Math.round(Math.max(0, 1 - p.dist / 30) * 100);
      return p.dist === 0 ? '近く (100%)' : p.dist + 'm (' + vol + '%)';
    }

    function renderPlayers() {
      const container = document.getElementById('players');
      const list = Object.entries(peers);
      if (list.length === 0) {
        container.innerHTML = '<p style="font-size:13px; color:#777;">他のメンバーが参加するとここに表示されます</p>';
        return;
      }
      container.innerHTML = '';
      list.forEach(([id, p]) => {
        applyAudio(id);
        container.innerHTML += \`
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>\${p.name}</strong>
              <span id="lbl-\${id}" style="font-size:13px; color:#00e676;">\${getStatusText(p)}</span>
            </div>
            <input type="range" id="sld-\${id}" min="0" max="30" value="\${p.dist}" oninput="setDist('\${id}', this.value)">
            <div class="presets">
              <button onclick="setDist('\${id}', 0)">🗣️ 近く (100%)</button>
              <button onclick="setDist('\${id}', 15)">🚶 少し離れる (50%)</button>
              <button onclick="setDist('\${id}', 30)">🔇 遠い (0%)</button>
            </div>
          </div>\`;
      });
    }
  </script>
</body>
</html>`;

app.get('/', (_, res) => res.type('html').send(PAGE));
app.get('/health', (_, res) => res.send('OK'));

const clients = new Map();

wss.on('connection', (ws) => {
  const id = Math.random().toString(36).slice(2, 9);
  clients.set(ws, { id, name: null, channel: "0" });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'ping') return;
      if (msg.type === 'join') {
        clients.set(ws, { id, name: msg.name, channel: msg.channel || "0" });
        ws.send(JSON.stringify({ type: 'welcome', id }));
        broadcastPeers();
      } else if (msg.type === 'update') {
        const cur = clients.get(ws);
        if (cur) {
          cur.channel = msg.channel || "0";
          broadcastPeers();
        }
      } else if (msg.type === 'signal') {
        for (const [clientWs, info] of clients.entries()) {
          if (info.id === msg.target && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({
              type: 'signal',
              sender: id,
              senderName: clients.get(ws)?.name,
              signal: msg.signal
            }));
          }
        }
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    clients.delete(ws);
    broadcastPeers();
  });
});

function broadcastPeers() {
  const list = Array.from(clients.values()).filter(c => c.name);
  const str = JSON.stringify({ type: 'peers', peers: list });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(str);
  }
}

server.listen(process.env.PORT || 3000);
