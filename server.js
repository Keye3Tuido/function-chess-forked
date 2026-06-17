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

server.listen(PORT, () => {
    console.log(`✅ 信令：/`);
    console.log(`✅ 令牌：/auth-ticket（${TICKET_TTL/60000}分钟有效）`);
    console.log(`✅ TURN 配置：/turn-config（凭票访问）`);
    if (TURN_USER) {
        console.log(`✅ TURN 已配置：${TURN_USER.substring(0, 8)}...`);
    } else {
        console.warn('⚠️  未配置 TURN_USERNAME，跨网联机可能失败');
    }
});
