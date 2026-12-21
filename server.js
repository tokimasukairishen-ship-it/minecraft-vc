const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
app.use(express.json());
// ※これまでのブラウザ通話HTML＋POST /pos 座標受信・自動音量調整機能
