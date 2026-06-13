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
const TURN_USER = process.env.TURN_USERNAME || '9fa69743eac0e0b672285812';
const TURN_PASS = process.env.TURN_CREDENTIAL || '2EjOygLmAehCOzmQ';

const app = express();
const server = require('http').createServer(app);

// ── PeerJS 信令 ──
app.use(SECRET_PATH, ExpressPeerServer(server, {
    path: '/',
    allow_discovery: false,
    corsOptions: { origin: 'https://keye3tuido.site' },
    alive_timeout: 60000,
    concurrent_limit: 50
}));

// ── TURN 配置（凭据从环境变量读取，可随时在 Render 后台更换）──
app.get('/turn-config', (_req, res) => {
    res.set('Access-Control-Allow-Origin', 'https://keye3tuido.site');
    res.json({
        iceServers: [
            { urls: 'stun:stun.cloudflare.com:3478' },
            { urls: 'stun:stun.qq.com:3478' },
            { urls: 'stun:stun.miwifi.com:3478' },
            { urls: 'stun:stun.relay.metered.ca:80' },
            {
                urls: [
                    'turn:global.relay.metered.ca:80',
                    'turn:global.relay.metered.ca:80?transport=tcp',
                    'turn:global.relay.metered.ca:443',
                    'turns:global.relay.metered.ca:443?transport=tcp'
                ],
                username: TURN_USER,
                credential: TURN_PASS
            }
        ]
    });
});

server.listen(PORT, () => {
    console.log(`✅ 信令：${SECRET_PATH}`);
    console.log(`✅ TURN 配置：/turn-config`);
    console.log(`✅ TURN 用户：${TURN_USER.substring(0, 8)}...`);
});
