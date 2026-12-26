// ทดสอบรหัสเปิดห้อง: ใครเปิดห้องได้ ห้องเดิมยังใช้ได้ และช่วงที่เปิดให้ทุกคนใช้

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../lib/app.js';
import { fileStore } from '../lib/store.js';

const CODE = 'Mai-Tong 88';
const SONG = 'aaaaaaaaaaa';
const DAY = 86_400_000;
const servers = [];
const { now } = Date;
after(() => { Date.now = now; for (const server of servers) { server.closeAllConnections(); server.close(); } });

async function open(options = {}) {
  const store = options.store || fileStore();
  const app = createApp({ store, info: () => ({ urls: [] }), roomCode: CODE, ...options });
  const server = http.createServer(app);
  servers.push(server);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function call(path, body, { host, me = 'device-1234', ip = '1.1.1.1' } = {}) {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-me': me, 'x-real-ip': ip, ...(host && { 'x-host': host }) },
      body: body && JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, ...JSON.parse(text || '{}'), text };
  }
  return {
    call, store,
    room: (code, as) => call('/rooms', { code }, as),
    look: ({ id, key }) => call(`/rooms/${id}`, null, { host: key }),
    act: ({ id, key }, body) => call(`/rooms/${id}`, body, { host: key }),
    gate: (what, data, as) => call('/gate', { do: what, code: CODE, ...data }, as),
  };
}
// จดทุกอย่างที่ถูกบันทึก
function spy() {
  const store = fileStore();
  const saved = [];
  const { save } = store;
  store.save = (key, data, tag) => { saved.push(JSON.stringify([key, data])); return save(key, data, tag); };
  return { store, saved };
}
const refused = (res, status, code) => assert.deepEqual([res.status, res.code], [status, code]);

test('ไม่ได้ตั้งรหัส เช่นบนคอมที่บ้าน ใครก็เปิดห้องได้', async () => {
  for (const roomCode of [undefined, '', '  ']) {
    const site = await open({ roomCode });
    const room = await site.room();
    assert.equal(room.status, 200);
    const state = await site.look(room);
    assert.equal('coded' in state || 'borrowed' in state, false);
    assert.equal((await site.call('/info')).coded, false);
    refused(await site.gate('look'), 404, 'nocode');
  }
});

test('ไม่มีรหัสหรือรหัสผิด เปิดห้องไม่ได้และไม่มีอะไรถูกบันทึก', async () => {
  const { store, saved } = spy();
  const site = await open({ store });
  assert.equal((await site.call('/info')).coded, true);
  for (const code of [undefined, null, '', 'maitong89', {}, ['maitong88', 'x']]) refused(await site.room(code), 403, 'locked');
  assert.deepEqual(saved, []);
  assert.equal((await site.room(CODE)).status, 200);
  assert.equal(saved.length, 1);
});

test('พิมพ์ใหญ่เล็ก เว้นวรรค หรือขีดต่างกันก็ใช้ได้', async () => {
  const site = await open();
  for (const code of ['maitong88', 'MAI TONG 88', ' Mai-tong-88 ', 'ｍａｉｔｏｎｇ８８']) assert.equal((await site.room(code)).status, 200);
  const thai = await open({ roomCode: 'ร้องเลย ๒๕' });
  assert.equal((await thai.room('ร้องเลย๒๕')).status, 200);
});

test('ห้องที่เปิดไว้ก่อนตั้งรหัส และแขกในห้อง ใช้ต่อได้โดยไม่ต้องใส่รหัส', async () => {
  const store = fileStore();
  const before = await open({ store, roomCode: undefined });
  const room = await before.room();
  await before.act(room, { do: 'settings', gap: 20 });
  const site = await open({ store });
  assert.equal((await site.look(room)).settings.gap, 20);
  assert.equal((await site.act(room, { do: 'settings', gap: 10 })).status, 200);
  const guest = await site.call(`/rooms/${room.id}`, null, { me: 'guest-12345' });
  assert.equal(guest.host, false);
  assert.equal('coded' in guest, false);
  const moved = await site.act(room, { do: 'rotate' });
  assert.equal((await site.look(moved.result)).status, 200);
});

test('เปิดให้ทุกคนชั่วคราว แล้วปิด ห้องของคนอื่นหยุด ห้องที่ใส่รหัสใช้ต่อได้', async () => {
  const site = await open();
  const mine = await site.room(CODE);
  assert.ok((await site.gate('open')).openUntil > now());
  const theirs = await site.room();
  assert.equal(theirs.status, 200);
  assert.equal((await site.look(theirs)).borrowed, true);
  const wrong = await site.room('จำรหัสเก่ามา');
  assert.equal((await site.look(wrong)).borrowed, true);
  const owned = await site.room(CODE);
  assert.equal('borrowed' in (await site.look(owned)), false);

  assert.equal((await site.gate('close')).openUntil, 0);
  refused(await site.room(), 403, 'locked');
  refused(await site.look(theirs), 403, 'closed');
  refused(await site.call(`/rooms/${theirs.id}`), 403, 'closed'); // แขกในห้องนั้น
  refused(await site.act(theirs, { do: 'settings', gap: 0 }), 403, 'closed');
  refused(await site.act(theirs, { do: 'rotate' }), 403, 'closed');
  for (const room of [mine, owned]) assert.equal((await site.look(room)).status, 200);

  await site.gate('open'); // เปิดอีกรอบ ห้องเดิมกลับมาใช้ได้
  assert.equal((await site.look(theirs)).status, 200);
});

test('เปลี่ยนรหัสห้องระหว่างที่เปิดให้ทุกคน ไม่ช่วยให้ใช้ต่อหลังปิด', async () => {
  const site = await open();
  await site.gate('open');
  const moved = (await site.act(await site.room(), { do: 'rotate' })).result;
  await site.gate('close');
  refused(await site.look(moved), 403, 'closed');
});

test('ใส่รหัสแล้วห้องที่ยืมใช้กลายเป็นห้องถาวร ของในห้องอยู่ครบ', async () => {
  const site = await open();
  await site.gate('open');
  const room = await site.room();
  await site.act(room, { do: 'settings', gap: 20 });
  await site.gate('close');
  refused(await site.act(room, { do: 'keep', code: 'ไม่ใช่รหัส' }), 403, 'locked');
  refused(await site.act({ id: room.id }, { do: 'keep', code: CODE }), 403, undefined); // ไม่ใช่เจ้าของห้อง
  const kept = await site.act(room, { do: 'keep', code: CODE });
  assert.deepEqual([kept.state.settings.gap, 'borrowed' in kept.state], [20, false]);
  assert.equal((await site.look(room)).status, 200);
});

test('ปิดเองเมื่อครบ 24 ชั่วโมง', async () => {
  const site = await open();
  await site.gate('open');
  const room = await site.room();
  try {
    Date.now = () => now() + DAY - 60_000;
    assert.equal((await site.look(room)).status, 200);
    Date.now = () => now() + DAY + 60_000;
    refused(await site.look(room), 403, 'closed');
    refused(await site.room(), 403, 'locked');
    assert.equal((await site.gate('look')).openUntil, 0);
  } finally {
    Date.now = now;
  }
});

test('เปลี่ยนรหัส: ต้องรู้รหัสเดิม รหัสเดิมเลิกใช้ และไม่มีรหัสหลุดออกไป', async () => {
  const { store, saved } = spy();
  const site = await open({ store });
  const room = await site.room(CODE);
  assert.equal((await site.gate('look')).first, true);
  refused(await site.gate('change', { code: 'เดาเอา', next: 'hacker99' }), 403, 'locked');
  assert.equal((await site.gate('change', { next: 'a-b c' })).status, 400);
  const done = await site.gate('change', { next: 'บ้านเรา 2569' });
  assert.deepEqual([done.status, done.first], [200, false]);
  refused(await site.room(CODE), 403, 'locked');
  assert.equal((await site.room('บ้านเรา2569')).status, 200);
  assert.equal((await site.look(room)).status, 200); // เครื่องเดิมไม่ต้องใส่ใหม่
  const all = [done.text, (await site.look(room)).text, ...saved].join();
  assert.ok(all.includes('gate-'));
  for (const secret of ['2569', 'maitong88', CODE]) assert.equal(all.includes(secret), false);
});

test('ลืมรหัส: ตั้ง ROOM_CODE ใหม่แล้วรหัสที่เคยเปลี่ยนไว้เลิกใช้', async () => {
  const store = fileStore();
  const site = await open({ store });
  await site.gate('open');
  await site.gate('change', { next: 'forgotten1' });
  const again = await open({ store, roomCode: 'fresh start' });
  refused(await again.room('forgotten1'), 403, 'locked');
  refused(await again.room(), 403, 'locked');
  assert.equal((await again.room('freshstart')).status, 200);
});

test('เดารหัสได้จำกัด และไม่กระทบคนที่อยู่เครือข่ายอื่น', async () => {
  const site = await open();
  const guess = { ip: '6.6.6.6' };
  const all = await Promise.all(Array.from({ length: 30 }, (_, i) => site.room(`guess-${i}`, guess)));
  assert.equal(all.filter(res => res.status === 403).length, 10);
  assert.equal(all.filter(res => res.status === 429).length, 20);
  refused(await site.room(CODE, guess), 429, 'wait');
  refused(await site.gate('look', {}, guess), 429, 'wait');
  assert.equal((await site.room(CODE)).status, 200);
  for (let i = 0; i < 20; i++) assert.equal((await site.room(CODE)).status, 200); // ใส่ถูกไม่นับ
  await site.gate('open');
  assert.equal((await site.room('ยังผิดอยู่', guess)).status, 200); // ช่วงที่เปิดให้ทุกคนไม่ต้องรอ
  try {
    Date.now = () => now() + 11 * 60_000;
    assert.equal((await site.room(CODE, guess)).status, 200);
  } finally {
    Date.now = now;
  }
});

test('เซิร์ฟเวอร์หลายตัว: เปิดหรือเปลี่ยนรหัสที่ตัวหนึ่ง ตัวอื่นรู้ และห้องปกติไม่อ่านอะไรเพิ่ม', async () => {
  // ที่เก็บกลางหนึ่งที่ แต่ละเซิร์ฟเวอร์จำสำเนาของตัวเองเหมือน Vercel Blob
  const files = new Map();
  const reads = [];
  const server = () => {
    const cache = new Map();
    return {
      shared: true, recheck: () => 600_000,
      async load(key, latest) {
        if (!latest && cache.has(key)) return cache.get(key);
        reads.push(key);
        const doc = files.get(key) || null;
        if (doc) cache.set(key, doc); else cache.delete(key);
        return doc;
      },
      async save(key, data, tag) {
        if ((files.get(key)?.tag ?? null) !== tag) { cache.delete(key); return null; }
        const doc = { data, tag: (tag || 0) + 1 };
        files.set(key, doc); cache.set(key, doc);
        return doc.tag;
      },
      async remove(key) { files.delete(key); cache.delete(key); },
    };
  };
  const [one, two] = [await open({ store: server() }), await open({ store: server() })];
  let clock = now();
  Date.now = () => clock;
  try {
    refused(await two.room(), 403, 'locked'); // ตัวที่สองจำว่ายังปิดอยู่
    await one.gate('open');
    clock += 11_000;
    const theirs = await two.room();
    assert.equal(theirs.status, 200);
    await one.gate('change', { next: 'newcode77' });
    await one.gate('close', { code: 'newcode77' });
    clock += 11_000;
    refused(await two.room(CODE), 403, 'locked');
    assert.equal((await two.room('newcode77')).status, 200);
    clock += 300_000;
    refused(await two.look(theirs), 403, 'closed');
    // ใส่รหัสที่ตัวหนึ่ง อีกตัวซึ่งจำสำเนาเก่าอยู่ต้องไม่ไล่ออก
    assert.equal((await one.act(theirs, { do: 'keep', code: 'newcode77' })).status, 200);
    assert.equal((await two.look(theirs)).status, 200);

    const mine = await one.room('newcode77');
    await one.look(mine);
    clock += 3_600_000;
    reads.length = 0;
    for (let i = 0; i < 5; i++) await one.act(mine, { do: 'settings', gap: 5 });
    assert.deepEqual(reads.filter(key => key.startsWith('gate-')), []);
  } finally {
    Date.now = now;
  }
});
