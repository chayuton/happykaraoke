// เปิดแอปบนคอมพิวเตอร์ของคุณ:  node server.js
// ไม่ต้องติดตั้งอะไรเพิ่มนอกจาก Node.js 18 ขึ้นไป

import http from 'node:http';
import { exec } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';
import { openStore } from './lib/store.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

let port = Number(process.env.PORT) || 3000;

// ที่อยู่ที่มือถือใน Wi-Fi เดียวกันเข้าได้ เรียงอันที่น่าจะใช่ขึ้นก่อน
function lanUrls() {
  const virtual = /vmware|virtualbox|vbox|hyper-v|vethernet|wsl|docker|^br-|^veth|utun|tailscale|zerotier|bluetooth/i;
  const rank = ip => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return Object.entries(networkInterfaces())
    .flatMap(([name, list]) => list
      .filter(item => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.'))
      .map(item => ({ ip: item.address, order: rank(item.address) + (virtual.test(name) ? 10 : 0) })))
    .sort((a, b) => a.order - b.order)
    .map(item => `http://${item.ip}:${port}`);
}

const app = createApp({
  store: openStore(join(HERE, 'data', 'rooms.json')),
  info: () => ({ urls: process.env.PUBLIC_URL ? [process.env.PUBLIC_URL] : lanUrls(), online: !!process.env.PUBLIC_URL }),
  roomCode: process.env.ROOM_CODE, // บนคอมที่บ้านไม่ต้องตั้ง ใครอยู่ใน Wi-Fi เดียวกันก็เปิดห้องได้
});

async function serveFile(req, res) {
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    path = '/404';
  }
  if (path === '/') path = '/index.html';
  if (path === '/owner') path = '/owner.html';
  if (/^\/[2-9a-hj-np-z]{5}$/i.test(path)) path = '/phone.html'; // ลิงก์จาก QR Code เช่น /K7MP2
  const file = normalize(join(PUBLIC, path));
  try {
    if (!file.startsWith(PUBLIC + sep)) throw new Error('นอกโฟลเดอร์');
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] || 'application/octet-stream',
      'cache-control': file.includes(`${sep}vendor${sep}`) ? 'max-age=604800' : 'no-cache',
      'referrer-policy': 'strict-origin-when-cross-origin', // YouTube ต้องรู้ว่าใครเปิดวิดีโอ
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ไม่พบหน้านี้');
  }
}

const server = http.createServer((req, res) => (req.url.startsWith('/api/') ? app(req, res) : serveFile(req, res)));

server.on('error', e => {
  if (e.code === 'EADDRINUSE' && !process.env.PORT && port < 3010) return server.listen(++port);
  console.error('เปิดเซิร์ฟเวอร์ไม่ได้:', e.message);
  process.exit(1);
});

server.on('listening', () => {
  const home = `http://localhost:${port}`;
  console.log(`\n  ร้องเลย พร้อมแล้ว\n\n  จอหลัก (เปิดบนเครื่องนี้)      ${home}`);
  console.log(`  มือถือแขก (Wi-Fi เดียวกัน)    ${lanUrls()[0] || 'ยังไม่ได้ต่อ Wi-Fi'}\n\n  ปิดแอป: กด Ctrl+C\n`);
  if (process.argv.includes('--open')) {
    const open = { win32: 'start ""', darwin: 'open' }[process.platform] || 'xdg-open';
    exec(`${open} ${home}`);
  }
});

server.listen(port);
