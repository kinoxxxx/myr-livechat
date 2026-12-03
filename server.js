// Serveur relais MYR LiveChat : reçoit un clip d'un membre et le renvoie à tout le salon.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_BYTES = 40 * 1024 * 1024;   // taille max d'un message (clip en base64)
const COOLDOWN_MS = 3000;             // délai minimum entre deux clips d'une même personne

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('MYR LiveChat : serveur en marche.');
});

const wss = new WebSocketServer({ server, maxPayload: MAX_BYTES });
const rooms = new Map(); // code du salon -> Set de connexions

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function sendUsers(room) {
  const set = rooms.get(room);
  if (!set) return;
  const list = [...set].map((c) => c.userName);
  for (const c of set) send(c, { type: 'users', list });
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const room = (url.searchParams.get('room') || '').trim().toLowerCase().slice(0, 40);
  const name = (url.searchParams.get('name') || 'Anonyme').trim().slice(0, 24) || 'Anonyme';

  if (!room) {
    send(ws, { type: 'error', message: 'Code du salon manquant.' });
    ws.close();
    return;
  }

  ws.userName = name;
  ws.lastClip = 0;
  ws.isAlive = true;
  if (!rooms.has(room)) rooms.set(room, new Set());
  rooms.get(room).add(ws);
  sendUsers(room);

  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || msg.type !== 'clip') return;

    const now = Date.now();
    if (now - ws.lastClip < COOLDOWN_MS) {
      send(ws, { type: 'error', message: 'Doucement, attends quelques secondes entre deux clips.' });
      return;
    }
    ws.lastClip = now;

    const mime = typeof msg.mime === 'string' ? msg.mime : '';
    const hasMedia = typeof msg.data === 'string' && msg.data.length > 0;
    if (hasMedia && !(mime.startsWith('video/') || mime.startsWith('image/'))) {
      send(ws, { type: 'error', message: 'Format non pris en charge (vidéo ou image uniquement).' });
      return;
    }

    const avatar = (typeof msg.avatar === 'string' && msg.avatar.startsWith('data:image/') && msg.avatar.length < 300000) ? msg.avatar : '';

    const out = {
      type: 'clip',
      from: ws.userName,
      avatar,
      text: String(msg.text || '').slice(0, 200),
      mime: hasMedia ? mime : '',
      data: hasMedia ? msg.data : '',
      duration: Math.min(Math.max(Number(msg.duration) || 6, 2), 20)
    };
    const payload = JSON.stringify(out);
    for (const c of rooms.get(room)) {
      if (c.readyState === 1) c.send(payload);
    }
  });

  ws.on('close', () => {
    const set = rooms.get(room);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) rooms.delete(room);
    else sendUsers(room);
  });
});

// Ping régulier : garde la connexion vivante chez les hébergeurs et nettoie les connexions mortes.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`MYR LiveChat : serveur prêt sur le port ${PORT}`));
