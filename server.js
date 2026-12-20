const http = require("http");
const path = require("path");
const express = require("express");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = process.env.PORT || 3000;
const app = express();
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get("/health", (req, res) => {
  res.status(200).send("OK");
});
app.use(express.static(path.join(__dirname, "public")));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

const bedrockConnections = new Set();
const browserConnections = new Map();
const players = new Map();
let range = Number(process.env.DEFAULT_RANGE || 25);
let radio = false;
let minecraftActivity = "待機中";
let lastMinecraftEventAt = 0;

app.post("/addon-event", (req, res) => {
  const requiredToken = process.env.ADDON_TOKEN;
  if (requiredToken && req.get("x-addon-token") !== requiredToken) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const command = parseScripteventText(req.body && req.body.command);
  if (!command) return res.status(400).json({ error: "unsupported command" });
  applyVcCommand(command);
  res.json({ ok: true, range, radio, participants: browserConnections.size });
});

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function requestId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function subscribe(ws, eventName) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(safeJson({
    body: { eventName },
    header: {
      requestId: requestId(),
      messagePurpose: "subscribe",
      messageType: "event",
      version: 1
    }
  }));
}

function sendCommand(ws, commandLine) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(safeJson({
    body: { commandLine, version: 1 },
    header: {
      requestId: requestId(),
      messagePurpose: "commandRequest",
      messageType: "commandRequest",
      version: 1
    }
  }));
}

function tellraw(ws, text) {
  sendCommand(ws, `tellraw @a ${JSON.stringify({ rawtext: [{ text }] })}`);
}

function normalizeName(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value.name === "string") return value.name.trim();
  return "";
}

function parsePlayerTravelled(body) {
  const player = body.player || body.source || {};
  const name = normalizeName(body.name || body.playerName || player.name || body.player);
  const position = body.position || player.position;
  const dimension = body.dimension || body.dimensionName || player.dimension;
  if (!name || !position) return null;
  const x = Number(position.x);
  const y = Number(position.y);
  const z = Number(position.z);
  if (![x, y, z].every(Number.isFinite)) return null;
  return { name, position: { x, y, z }, dimension: typeof dimension === "string" ? dimension : "" };
}

function parseScripteventText(text) {
  if (!text) return null;
  const normalized = String(text).replace(/^\s*\/\s*/, "");
  const match = normalized.match(/^scriptevent\s+vc:(range|radio|status)(?:\s+(.*))?$/i);
  if (!match) return null;
  return { action: match[1].toLowerCase(), argument: (match[2] || "").trim() };
}

function applyVcCommand(command) {
  if (!command) return;
  if (command.action === "range") {
    const value = Number(command.argument);
    if (Number.isFinite(value) && value > 0) {
      range = value;
      tellActive(`通話範囲を ${range} ブロックに設定しました`);
    }
  } else if (command.action === "radio") {
    if (/^on$/i.test(command.argument)) radio = true;
    if (/^off$/i.test(command.argument)) radio = false;
    tellActive(`トランシーバーを ${radio ? "ON" : "OFF"} にしました`);
  } else if (command.action === "status") {
    tellActive(`参加人数: ${browserConnections.size}人 / 範囲: ${range}ブロック / トランシーバー: ${radio ? "ON" : "OFF"}`);
  }
  broadcastState();
}

function tellActive(text) {
  for (const ws of bedrockConnections) tellraw(ws, text);
}

function broadcastState() {
  const packet = {
    type: "state",
    range,
    radio,
    participants: browserConnections.size,
    bedrockConnected: bedrockConnections.size > 0,
    minecraftActivity: bedrockConnections.size > 0
      ? (lastMinecraftEventAt > 0 ? "受信中" : minecraftActivity)
      : "待機中",
    players: Object.fromEntries([...players.entries()].map(([name, data]) => [name, data]))
  };
  for (const ws of browserConnections.values()) {
    if (ws.readyState === WebSocket.OPEN) ws.send(safeJson(packet));
  }
}

function broadcastPresence() {
  broadcastState();
  const names = [...browserConnections.values()].map(ws => ws.gamerTag).filter(Boolean);
  for (const ws of browserConnections.values()) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    ws.send(safeJson({ type: "peers", peers: names.filter(name => name !== ws.gamerTag) }));
  }
}

function handleBedrockMessage(ws, raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return;
  }
  const body = message.body || {};
  const purpose = message.header && message.header.messagePurpose;
  lastMinecraftEventAt = Date.now();

  if (body.eventName === "PlayerTravelled" || purpose === "event" && body.eventName === "PlayerTravelled") {
    const travelled = parsePlayerTravelled(body);
    if (travelled) {
      players.set(travelled.name, travelled);
      minecraftActivity = "受信中";
      broadcastState();
    }
  }

  if (body.eventName === "PlayerMessage" || purpose === "event" && body.eventName === "PlayerMessage") {
    const text = body.message || body.playerMessage || body.content;
    applyVcCommand(parseScripteventText(text));
  }

  const commandText = body.statusMessage || body.message || body.output || body.result;
  applyVcCommand(parseScripteventText(commandText));
}

wss.on("connection", (ws, request) => {
  const isBrowser = (request.url || "").startsWith("/browser");
  if (isBrowser) {
    ws.gamerTag = "";
    ws.on("message", raw => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (message.type === "register") {
        const tag = String(message.gamerTag || "").trim();
        if (!tag) {
          ws.send(safeJson({ type: "error", message: "ゲーマータグを入力してください" }));
          return;
        }
        if (ws.gamerTag && browserConnections.has(ws.gamerTag) && browserConnections.get(ws.gamerTag) === ws) {
          browserConnections.delete(ws.gamerTag);
        }
        ws.gamerTag = tag;
        browserConnections.set(tag, ws);
        broadcastPresence();
        ws.send(safeJson({ type: "registered", gamerTag: tag }));
        broadcastState();
        return;
      }

      if (!ws.gamerTag) return;

      if (message.type === "setRange" || message.type === "setRadio" || message.type === "status") {
        if (message.type === "setRange") {
          const value = Number(message.range);
          if (Number.isFinite(value) && value > 0) range = value;
        } else if (message.type === "setRadio") {
          radio = Boolean(message.radio);
        }
        const text = message.type === "status"
          ? `参加人数: ${browserConnections.size}人 / 範囲: ${range}ブロック / トランシーバー: ${radio ? "ON" : "OFF"}`
          : message.type === "setRange"
            ? `通話範囲を ${range} ブロックに設定しました`
            : `トランシーバーを ${radio ? "ON" : "OFF"} にしました`;
        tellActive(text);
        broadcastState();
        return;
      }

      if (["offer", "answer", "ice"].includes(message.type) && message.to) {
        const target = browserConnections.get(message.to);
        if (target && target.readyState === WebSocket.OPEN) {
          target.send(safeJson({ ...message, from: ws.gamerTag }));
        }
      }
    });

    ws.on("close", () => {
      if (ws.gamerTag) browserConnections.delete(ws.gamerTag);
      broadcastPresence();
    });
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    ws.send(safeJson({ type: "hello" }));
    return;
  }

  bedrockConnections.add(ws);
  minecraftActivity = "待機中";
  broadcastState();
  subscribe(ws, "PlayerTravelled");
  subscribe(ws, "PlayerMessage");
  ws.on("message", raw => handleBedrockMessage(ws, raw));
  ws.on("close", () => {
    bedrockConnections.delete(ws);
    if (bedrockConnections.size === 0) minecraftActivity = "待機中";
    broadcastState();
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref();

server.on("upgrade", (request, socket, head) => {
  wss.handleUpgrade(request, socket, head, ws => {
    wss.emit("connection", ws, request);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
  console.log("Bedrock WebSocket: use the server root URL");
  console.log("Browser WebSocket: /browser");
});
