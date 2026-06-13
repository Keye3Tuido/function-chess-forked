/**
 * 函数棋信令 + TURN 配置服务器
 * 部署：Render.com 免费 Web Service
 * 
 * 🔑 换凭据：在 Render Dashboard → Environment 里改下面两个变量即可，不用动代码
 *   TURN_USERNAME  → Metered 的 username
 *   TURN_CREDENTIAL → Metered 的 credential
 */

const express = require('express');
const { ExpressPeerServer } = require('peer');

const PORT = process.env.PORT || 9000;
const SECRET_PATH = process.env.PEER_PATH || '/fnchess-signal-7xK9m';
const TURN_USER = process.env.TURN_USERNAME || '';
const TURN_PASS = process.env.TURN_CREDENTIAL || '';

const app = express();
const server = require('http').createServer(app);

// ── PeerJS 信令 ──
app.use(SECRET_PATH, ExpressPeerServer(server, {
    path: '/',
    allow_discovery: false,
    corsOptions: { origin: 'https://fnchess.keye3tuido.site' },
    alive_timeout: 60000,
    concurrent_limit: 50
}));

// ── TURN 配置（凭据从环境变量读取）──
app.get('/turn-config', (_req, res) => {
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
    console.log(`✅ 信令：${SECRET_PATH}`);
    console.log(`✅ TURN 配置：/turn-config`);
    if (TURN_USER) {
        console.log(`✅ TURN 已配置：${TURN_USER.substring(0, 8)}...`);
    } else {
        console.warn('⚠️  未配置 TURN_USERNAME，跨网联机可能失败');
    }
});
