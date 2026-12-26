// ทดสอบโหมดคาราโอเกะกับ YouTube จำลอง: คำที่ส่งไปค้นต้องตรงกับโหมดที่เลือก

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const KEY = `AIza${'a'.repeat(35)}`;
const asked = []; // คำที่ถูกส่งไปถึง YouTube
const servers = [];
let base;
let room;

const listen = handler => new Promise(done => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`));
  servers.push(server);
});

async function call(path, body) {
  const res = await fetch(`${base}/api/rooms${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-me': 'device-1234', ...(room && { 'x-host': room.key }) },
    body: body && JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  return res.json();
}

before(async () => {
  process.env.YT_API = await listen((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/search') asked.push(url.searchParams.get('q'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"items":[]}');
  });
  const { createApp } = await import('../lib/app.js');
  const { fileStore } = await import('../lib/store.js');
  base = await listen(createApp({ store: fileStore(), info: () => ({ urls: [] }) }));
  room = await call('', {});
  await call(`/${room.id}`, { do: 'settings', ytKey: KEY });
});
after(() => { for (const server of servers) { server.closeAllConnections(); server.close(); } });

async function search(q, karaoke) {
  asked.length = 0;
  await call(`/${room.id}/search?q=${encodeURIComponent(q)}${karaoke ? '' : '&all=1'}`);
  return [...asked];
}

test('เปิดโหมด เติมคำว่าคาราโอเกะตามภาษาของคำค้น', async () => {
  assert.deepEqual(await search('แสงสุดท้าย', true), ['แสงสุดท้าย คาราโอเกะ']);
  assert.deepEqual(await search('my way', true), ['my way karaoke']);
});

test('เปิดโหมด ไม่เติมซ้ำถ้าพิมพ์มาแล้ว', async () => {
  assert.deepEqual(await search('รักเดียว คาราโอเกะ', true), ['รักเดียว คาราโอเกะ']);
  assert.deepEqual(await search('Hello Karaoke', true), ['Hello Karaoke']);
});

test('ปิดโหมด ค้นตามที่พิมพ์', async () => {
  assert.deepEqual(await search('ดอกไม้', false), ['ดอกไม้']);
});

test('สองโหมดจำผลแยกกัน สลับกลับมาไม่เสียโควตาซ้ำ', async () => {
  assert.deepEqual(await search('สายลม', true), ['สายลม คาราโอเกะ']);
  assert.deepEqual(await search('สายลม', false), ['สายลม']);
  assert.deepEqual(await search('สายลม', true), []);
  assert.deepEqual(await search('สายลม', false), []);
});
