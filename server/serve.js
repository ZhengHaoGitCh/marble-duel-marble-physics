// 静态服务器 + WebSocket 中转（联机不依赖 NAT 穿透）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const ROOT = path.resolve(process.argv[2] || __dirname);
const PORT = parseInt(process.argv[3] || '8765', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
  // 返回本机局域网 IP，供游戏生成 LAN 邀请链接
  if (p === '/__lan') {
    const os = require('os');
    const ifs = os.networkInterfaces();
    let ip = null;
    for (const k in ifs) {
      for (const i of ifs[k]) {
        if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254')) {
          if (!ip) ip = i.address;
        }
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ip: ip }));
    return;
  }
  // 返回公网隧道地址（由 start-online.bat 写入 tunnel-url.txt）
  if (p === '/__tunnel') {
    let url = '';
    try {
      url = fs.readFileSync(path.join(__dirname, 'tunnel-url.txt'), 'utf8').trim();
    } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ url: url }));
    return;
  }
  // 中转服务可用标记
  if (p === '/__relay') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ enabled: true }));
    return;
  }
  if (p === '/' || p === '') p = '/index.html';
  const file = path.resolve(ROOT, '.' + p);
  const rel = path.relative(ROOT, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
});

/* ---------- WebSocket 中转：按房间码配对，转发双方消息 ---------- */
const wss = new WebSocketServer({ noServer: true });
const rooms = new Map(); // code -> { host, guest }

function roomCleanup(code) {
  const e = rooms.get(code);
  if (e && !e.host && !e.guest) rooms.delete(code);
}

server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname !== '/ws') { socket.destroy(); return; }
  const code = (u.searchParams.get('room') || '').toUpperCase();
  const role = u.searchParams.get('role');
  if (!/^[A-Z0-9]{6}$/.test(code) || (role !== 'host' && role !== 'guest')) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    let entry = rooms.get(code);
    if (!entry) { entry = { host: null, guest: null }; rooms.set(code, entry); }

    if (role === 'host') {
      if (entry.host) { try { entry.host.close(); } catch (e) {} }
      entry.host = ws;
      ws.send(JSON.stringify({ type: 'waiting' }));
      ws.on('close', () => {
        if (entry.host === ws) {
          entry.host = null;
          if (entry.guest) { try { entry.guest.send(JSON.stringify({ type: 'peer-left' })); } catch (e) {} }
        }
        roomCleanup(code);
      });
    } else {
      if (!entry.host) {
        try { ws.send(JSON.stringify({ type: 'no-room' })); } catch (e) {}
        try { ws.close(); } catch (e) {}
        roomCleanup(code);
        return;
      }
      if (entry.guest) { try { entry.guest.close(); } catch (e) {} }
      entry.guest = ws;
      ws.on('close', () => {
        if (entry.guest === ws) {
          entry.guest = null;
          if (entry.host) { try { entry.host.send(JSON.stringify({ type: 'peer-left' })); } catch (e) {} }
        }
        roomCleanup(code);
      });
      try {
        entry.host.send(JSON.stringify({ type: 'paired' }));
        ws.send(JSON.stringify({ type: 'paired' }));
      } catch (e) {}
    }

    ws.on('message', (data) => {
      const peer = entry.host === ws ? entry.guest : entry.host;
      if (peer && peer.readyState === 1) {
        try {
          // 必须按文本帧转发，否则浏览器收到 Blob 无法直接 JSON 解析
          const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
          peer.send(text);
        } catch (e) {}
      }
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Serving ' + ROOT + ' at http://0.0.0.0:' + PORT + ' (relay: ws://.../ws)');
});
