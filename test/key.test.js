// ทดสอบการติดตั้ง API Key กับ YouTube จำลอง ไม่ต่ออินเทอร์เน็ต

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const GOOD = `AIza${'a'.repeat(31)}x9Qk`;
const OTHER = `AIza${'b'.repeat(31)}Zz11`;
let searches = 0;
let base;
const servers = [];

const listen = handler => new Promise(done => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`));
  servers.push(server);
});

before(async () => {
  const youtube = await listen((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (![GOOD, OTHER].includes(url.searchParams.get('key'))) return send(400, { error: { message: 'API key not valid.' } });
    if (url.pathname === '/search') { searches += 1; return send(200, { items: [{ id: { videoId: 'aaaaaaaaaaa' } }] }); }
    return send(200, { items: [{
      id: 'aaaaaaaaaaa', snippet: { title: 'เพลงทดสอบ', channelTitle: 'ช่อง' },
      contentDetails: { duration: 'PT3M' }, status: { embeddable: true, privacyStatus: 'public' },
    }] });
  });
  process.env.YT_API = youtube;
  delete process.env.YOUTUBE_API_KEY;
  const { createApp } = await import('../lib/app.js');
  const { fileStore } = await import('../lib/store.js');
  base = await listen(createApp({ store: fileStore(), info: () => ({ urls: [] }) }));
});
after(() => { for (const server of servers) { server.closeAllConnections(); server.close(); } });

async function call(path, { host, body } = {}) {
  const res = await fetch(`${base}/api/rooms${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-me': 'device-1234', ...(host && { 'x-host': host }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
async function newRoom(ytKey) {
  const { body: room } = await call('', { body: {} });
  const as = { host: room.key };
  if (ytKey) assert.equal((await call(`/${room.id}`, { ...as, body: { do: 'settings', ytKey } })).status, 200);
  return { ...room, as, state: async () => (await call(`/${room.id}`, as)).body };
}
const search = (room, q) => call(`/${room.id}/search?q=${encodeURIComponent(q)}`);

test('ห้องใหม่ยังไม่มี Key และค้นหาไม่ได้', async () => {
  const room = await newRoom();
  assert.equal((await room.state()).hasKey, false);
  assert.equal((await search(room, 'ก')).body.code, 'nokey');
});

test('Key ผิดไม่ถูกบันทึก', async () => {
  const room = await newRoom();
  const { status, body } = await call(`/${room.id}`, { ...room.as, body: { do: 'settings', ytKey: 'bad' } });
  assert.equal(status, 400);
  assert.equal(body.code, 'badkey');
  assert.equal((await room.state()).hasKey, false);
});

test('แขกติดตั้ง Key ไม่ได้ และไม่เห็นอะไรเกี่ยวกับ Key', async () => {
  const room = await newRoom(GOOD);
  assert.equal((await call(`/${room.id}`, { body: { do: 'settings', ytKey: OTHER } })).status, 403);
  const { body } = await call(`/${room.id}`);
  assert.equal(body.hasKey, true);
  for (const name of ['keyEnd', 'keyFrom', 'used']) assert.equal(name in body, false);
});

test('เจ้าของห้องเห็นแค่ 4 ตัวท้าย', async () => {
  const state = await (await newRoom(GOOD)).state();
  assert.equal(state.keyEnd, 'x9Qk');
  assert.equal(JSON.stringify(state).includes(GOOD), false);
});

test('นับเฉพาะครั้งที่ถาม YouTube จริง และแยกตามห้อง', async () => {
  const room = await newRoom(GOOD);
  const neighbour = await newRoom(OTHER);
  const from = searches;
  await search(room, 'หนึ่ง');
  await search(room, 'หนึ่ง');
  await search(room, 'สอง');
  assert.equal(searches - from, 2);
  assert.equal((await room.state()).used, 2);
  assert.equal((await neighbour.state()).used, 0);
  // แก้ห้องแล้วยอดย้ายไปบันทึก ต้องไม่หายและไม่นับซ้ำ
  await call(`/${room.id}`, { ...room.as, body: { do: 'settings', gap: 10 } });
  assert.equal((await room.state()).used, 2);
  await search(room, 'สาม');
  assert.equal((await room.state()).used, 3);
});

test('เปลี่ยนรหัสห้องแล้ว Key กับยอดยังอยู่', async () => {
  const room = await newRoom(GOOD);
  await search(room, 'สี่');
  const { result } = (await call(`/${room.id}`, { ...room.as, body: { do: 'rotate' } })).body;
  const { body } = await call(`/${result.id}`, { host: result.key });
  assert.deepEqual([body.keyEnd, body.used], ['x9Qk', 1]);
});

test('เปลี่ยน Key เริ่มนับใหม่ ลบ Key แล้วค้นหาไม่ได้', async () => {
  const room = await newRoom(GOOD);
  await search(room, 'ห้า');
  await call(`/${room.id}`, { ...room.as, body: { do: 'settings', ytKey: OTHER } });
  const state = await room.state();
  assert.deepEqual([state.keyEnd, state.used], ['Zz11', 0]);
  await call(`/${room.id}`, { ...room.as, body: { do: 'settings', ytKey: '' } });
  assert.equal((await room.state()).hasKey, false);
  assert.equal((await search(room, 'หก')).status, 409);
});
