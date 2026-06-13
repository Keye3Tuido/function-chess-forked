/**
 * 函数棋 P2P 信令服务器
 * 部署到 Render.com 后获得公网 URL
 */

const { PeerServer } = require('peer');

const PORT = process.env.PORT || 9000;

const server = PeerServer({
    port: PORT,
    path: '/',
    // 禁止列出已连接 peer，防止枚举房间号
    allow_discovery: false,
    // 只给 fnchess 游戏用，其他域名一律拒绝
    corsOptions: { origin: 'https://fnchess.keye3tuido.site' },
    alive_timeout: 60000,
    concurrent_limit: 50
});

server.on('connection', (client) => {
    console.log(`[+] 客户端连接: ${client.id}`);
});

server.on('disconnect', (client) => {
    console.log(`[-] 客户端断开: ${client.id}`);
});

console.log(`函数棋信令服务器已启动，端口: ${PORT}`);
