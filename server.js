/**
 * 函数棋 P2P 信令服务器
 * 部署到 Render.com 后获得公网 URL，填入 P2PController.signaling.host 即可
 *
 * 本地测试：node server.js
 * 免费部署：见下方 README
 */

const { PeerServer } = require('peer');

const PORT = process.env.PORT || 9000;

const server = PeerServer({
    port: PORT,
    path: '/',
    // 允许所有来源跨域（生产环境可收紧）
    corsOptions: { origin: true },
    // 心跳保活间隔
    alive_timeout: 60000,
    // 限制同一 IP 最大连接数（防滥用）
    concurrent_limit: 50
});

server.on('connection', (client) => {
    console.log(`[+] 客户端连接: ${client.id}`);
});

server.on('disconnect', (client) => {
    console.log(`[-] 客户端断开: ${client.id}`);
});

console.log(`函数棋信令服务器已启动，端口: ${PORT}`);
