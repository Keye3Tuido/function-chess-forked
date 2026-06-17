/**
 * 函数棋信令 + TURN 配置服务器
 * 部署：Render.com 免费 Web Service
 * 
 * 🔑 换凭据：在 Render Dashboard → Environment 里改下面两个变量即可，不用动代码
 *   TURN_USERNAME  → Metered 的 username
 *   TURN_CREDENTIAL → Metered 的 credential
 */

const express = require('express');
const crypto = require('crypto');
const { ExpressPeerServer } = require('peer');

const PORT = process.env.PORT || 9000;
const TURN_USER = process.env.TURN_USERNAME || '';
const TURN_PASS = process.env.TURN_CREDENTIAL || '';

// ═══ 安全配置 ═══
if (!process.env.TICKET_SECRET) {
    console.error('❌ 缺少 TICKET_SECRET 环境变量，请在 Render Dashboard → Environment 中添加');
    process.exit(1);
}
const TICKET_SECRET = process.env.TICKET_SECRET;
const TICKET_TTL = 5 * 60 * 1000;  // 令牌有效期 5 分钟
const ALLOWED_ORIGINS = ['fnchess.keye3tuido.site'];

// ── 简易限流（内存，单进程足够）──
const rateStore = new Map();
function rateLimit(ip, limit = 20, windowMs = 60000) {
    const now = Date.now();
    const entry = rateStore.get(ip) || [];
    const recent = entry.filter(t => now - t < windowMs);
    recent.push(now);
    rateStore.set(ip, recent);
    return recent.length <= limit;
}
// 定期清理过期记录
setInterval(() => { const now = Date.now(); for (const [k, v] of rateStore) { const f = v.filter(t => now - t < 60000); if (f.length) rateStore.set(k, f); else rateStore.delete(k); } }, 60000);

// ── Origin 校验 ──
function isAllowedOrigin(req) {
    const origin = (req.headers.origin || req.headers.referer || '').replace(/https?:\/\//, '').split(':')[0];
    return ALLOWED_ORIGINS.some(allowed => origin.includes(allowed));
}

const app = express();
app.use(express.json());
const server = require('http').createServer(app);

// ── PeerJS 信令 ──
app.use('/', ExpressPeerServer(server, {
    path: '/',
    allow_discovery: false,
    corsOptions: { origin: 'https://fnchess.keye3tuido.site' },
    alive_timeout: 60000,
    concurrent_limit: 50
}));

// ── TURN 配置（凭票访问 + Origin 鉴权 + 限流）──
// 步骤1：客户端先 GET /auth-ticket 获取短期令牌
app.get('/auth-ticket', (req, res) => {
    if (!isAllowedOrigin(req)) {
        return res.status(403).json({ error: 'forbidden' });
    }
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    if (!rateLimit(ip, 5, 60000)) {
        return res.status(429).json({ error: 'too many requests' });
    }
    const expires = Date.now() + TICKET_TTL;
    const ticket = crypto.createHmac('sha256', TICKET_SECRET)
        .update(expires.toString())
        .digest('hex');
    res.set('Access-Control-Allow-Origin', 'https://fnchess.keye3tuido.site');
    res.json({ ticket, expires });
});

// 步骤2：凭票获取 ICE 配置
app.get('/turn-config', (req, res) => {
    // 1. 校验令牌
    const { ticket, expires } = req.query;
    if (!ticket || !expires) {
        return res.status(403).json({ error: 'missing ticket' });
    }
    const expected = crypto.createHmac('sha256', TICKET_SECRET)
        .update(expires).digest('hex');
    if (ticket !== expected || Date.now() > Number(expires)) {
        return res.status(403).json({ error: 'invalid or expired ticket' });
    }
    // 2. IP 限流：每分钟最多 10 次
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    if (!rateLimit(ip, 10, 60000)) {
        return res.status(429).json({ error: 'too many requests' });
    }
    // 3. 正常响应
    res.set('Access-Control-Allow-Origin', 'https://fnchess.keye3tuido.site');
    const iceServers = [
        { urls: 'stun:stun.cloudflare.com:3478' },
        { urls: 'stun:stun.qq.com:3478' },
        { urls: 'stun:stun.miwifi.com:3478' },
        { urls: 'stun:stun.relay.metered.ca:80' }
    ];
    // 仅在环境变量配置了 TURN 凭据时才下发
    if (TURN_USER && TURN_PASS) {
        iceServers.push({
            urls: [
                'turn:global.relay.metered.ca:80',
                'turn:global.relay.metered.ca:80?transport=tcp',
                'turn:global.relay.metered.ca:443',
                'turns:global.relay.metered.ca:443?transport=tcp'
            ],
            username: TURN_USER,
            credential: TURN_PASS
        });
    }
    res.json({ iceServers });
});

// ═══════════════════════════════════════════════════════════════
// 匹配大厅（SSE 推送 + HTTP 操作）
// ═══════════════════════════════════════════════════════════════

const lobby = {
    rooms: new Map(),          // roomCode → { roomCode, rounds, difficulty, createdAt }
    quickQueue: [],            // [{ ip, res }] 等待快速匹配的客户端
    sseClients: new Set()      // 当前 SSE 连接的 res 对象
};

const ROOM_TTL = 2 * 60 * 1000;      // 房间 2 分钟无人加入自动关闭
const QUICK_TTL = 60 * 1000;      // 快速匹配 60 秒超时（兼容各浏览器 fetch 限制）

// 广播房间列表给所有 SSE 客户端
function broadcastLobby() {
    const rooms = Array.from(lobby.rooms.values())
        .map(r => ({ roomCode: r.roomCode, rounds: r.rounds, difficulty: r.difficulty }));
    const data = JSON.stringify({ type: 'room_list', rooms, online: lobby.sseClients.size });
    for (const client of lobby.sseClients) {
        try { client.write(`data: ${data}\n\n`); } catch (e) { lobby.sseClients.delete(client); }
    }
}

// 定期清理过期房间 + SSE 心跳
setInterval(() => {
    const now = Date.now();
    for (const [code, room] of lobby.rooms) {
        if (now - room.createdAt > ROOM_TTL) lobby.rooms.delete(code);
    }
    // 心跳：检测并踢掉僵死 SSE 连接
    for (const client of lobby.sseClients) {
        try { client.write(':heartbeat\n\n'); } catch (e) { lobby.sseClients.delete(client); }
    }
    broadcastLobby();
}, 15000);

// ── SSE 流 ──
app.get('/lobby/stream', (req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': 'https://fnchess.keye3tuido.site'
    });
    res.write(':ok\n\n');
    lobby.sseClients.add(res);
    broadcastLobby();
    req.on('close', () => { lobby.sseClients.delete(res); broadcastLobby(); });
});

// ── 创建房间 ──
app.post('/lobby/create', (req, res) => {
    const { rounds = 8, difficulty = 'normal' } = req.body || {};
    if (![4,6,8,10,12,14,16,18,20,22,24].includes(rounds)) return res.status(400).json({ error: '无效的回合数' });
    if (!['easy','normal','hard','expert'].includes(difficulty)) return res.status(400).json({ error: '无效的难度' });
    const roomCode = generateRoomCode();
    lobby.rooms.set(roomCode, { roomCode, rounds, difficulty, createdAt: Date.now() });
    res.json({ roomCode });
    broadcastLobby();
});

// ── 加入房间（立即销毁，只剩 P2P 连接）──
app.post('/lobby/join', (req, res) => {
    const { roomCode } = req.body || {};
    if (!roomCode || roomCode.length !== 6) return res.status(400).json({ error: '无效的房间码' });
    const room = lobby.rooms.get(roomCode.toUpperCase());
    if (!room) return res.status(404).json({ error: '房间不存在或已过期' });
    const info = { roomCode: room.roomCode, rounds: room.rounds, difficulty: room.difficulty };
    lobby.rooms.delete(roomCode.toUpperCase());  // 立即销毁
    res.json(info);
    broadcastLobby();
});

// ── 快速匹配 ──
app.post('/lobby/quick', (req, res) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    // 防重复：同一 IP 已在队列中则不重复添加
    if (lobby.quickQueue.some(e => e.ip === ip)) {
        return res.status(409).json({ error: '已在匹配队列中' });
    }
    // 检查是否有等待中的玩家
    const other = lobby.quickQueue.shift();
    if (other && other.ip !== ip) {
        // 配对成功：生成房间码，直接返回（不存大厅）
        const roomCode = generateRoomCode();
        res.json({ matched: true, roomCode, isHost: false });
        other.res.json({ matched: true, roomCode, isHost: true });
    } else {
        // 把前面的人放回去（如果是同一个 IP）
        if (other) lobby.quickQueue.unshift(other);
        // 等待匹配
        const entry = { ip, res, ts: Date.now() };
        lobby.quickQueue.push(entry);
        // 超时清理
        setTimeout(() => {
            const idx = lobby.quickQueue.indexOf(entry);
            if (idx >= 0) {
                lobby.quickQueue.splice(idx, 1);
                try { res.json({ matched: false, reason: 'timeout' }); } catch (e) {}
            }
        }, QUICK_TTL);
    }
});

// ── 取消 ──
app.post('/lobby/cancel', (req, res) => {
    const { roomCode } = req.body || {};
    if (roomCode) {
        lobby.rooms.delete(roomCode.toUpperCase());
    }
    // 同时移出快速匹配队列
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    for (let i = lobby.quickQueue.length - 1; i >= 0; i--) {
        if (lobby.quickQueue[i].ip === ip) lobby.quickQueue.splice(i, 1);
    }
    res.json({ ok: true });
    broadcastLobby();
});

// ── 注册手动房间（大厅互通）──
app.post('/lobby/register', (req, res) => {
    const { roomCode, rounds = 8, difficulty = 'normal' } = req.body || {};
    if (!roomCode || roomCode.length !== 6) return res.status(400).json({ error: '无效的房间码' });
    if (!lobby.rooms.has(roomCode.toUpperCase())) {
        lobby.rooms.set(roomCode.toUpperCase(), {
            roomCode: roomCode.toUpperCase(), rounds, difficulty,
            createdAt: Date.now()
        });
    }
    res.json({ ok: true });
    broadcastLobby();
});

// ── 房间码生成 ──
function generateRoomCode() {
    const chars = 'ABCDEFGHJKMNPRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return lobby.rooms.has(code) ? generateRoomCode() : code;
}

server.listen(PORT, () => {
    console.log(`✅ 信令：/`);
    console.log(`✅ 令牌：/auth-ticket（${TICKET_TTL/60000}分钟有效）`);
    console.log(`✅ TURN 配置：/turn-config（凭票访问）`);
    console.log(`✅ 大厅 SSE：/lobby/stream`);
    console.log(`✅ 大厅 API：/lobby/create /join /quick /cancel`);
    if (TURN_USER) {
        console.log(`✅ TURN 已配置：${TURN_USER.substring(0, 8)}...`);
    } else {
        console.warn('⚠️  未配置 TURN_USERNAME，跨网联机可能失败');
    }
});
