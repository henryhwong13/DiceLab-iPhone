'use strict';

// Tiny static server for previewing the iPhone PWA and the desktop web app.
// Usage:
//   node scripts/serve-pwa.cjs            → http://127.0.0.1:4173
//   node scripts/serve-pwa.cjs --port 8080
//   node scripts/serve-pwa.cjs --lan      → also reachable from the local network (HTTP)
//
// Note: Safari on iPhone requires HTTPS for Service Worker/offline installs.
// This server is for local preview; publish the release/DiceLab-iOS-PWA folder
// to an HTTPS static host for the real home-screen app.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const lan = args.includes('--lan');
const portIndex = args.indexOf('--port');
const port = portIndex !== -1 && args[portIndex + 1] ? Number(args[portIndex + 1]) : 4173;
const host = lan ? '0.0.0.0' : '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

const server = http.createServer((request, response) => {
  try {
    const requestUrl = new URL(request.url, 'http://localhost');
    let pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = path.resolve(ROOT, pathname.replace(/^\/+/, ''));
    if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('forbidden');
      return;
    }
    fs.readFile(filePath, (error, buffer) => {
      if (error) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      response.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.js' || ext === '.html' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=300'
      });
      response.end(buffer);
    });
  } catch (error) {
    response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('server error');
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error('端口 ' + port + ' 已被占用。请尝试：node scripts/serve-pwa.cjs --port 4180');
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log('骰子实验室 · 本地预览服务器已启动');
  console.log('  桌面版 / 普通浏览器： http://127.0.0.1:' + port + '/index.html');
  console.log('  iPhone 界面预览：     http://127.0.0.1:' + port + '/index.html?ios=1  （在桌面 Chrome 中切到手机模拟）');
  if (lan) {
    const addresses = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const entry of interfaces[name] || []) {
        if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
      }
    }
    for (const address of addresses) {
      console.log('  局域网（HTTP，仅预览）： http://' + address + ':' + port + '/index.html?ios=1');
    }
    console.log('提示：iPhone 要离线安装使用，请把 release 文件夹部署到 HTTPS 静态站点；HTTP 局域网地址不启用 Service Worker。');
  }
  console.log('按 Ctrl+C 停止。');
});
