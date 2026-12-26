// กติกาของห้องคาราโอเกะ และ API ที่จอทีวีกับมือถือเรียกใช้
//
//   GET  /api/info                   ที่อยู่สำหรับใส่ใน QR Code และเว็บนี้ตั้งรหัสเปิดห้องไว้หรือเปล่า
//   POST /api/rooms {code}           เปิดห้องใหม่ code คือรหัสเปิดห้อง ถ้าเว็บนี้ตั้งไว้
//   GET  /api/rooms/:id?v=12         สถานะห้อง ถ้ายังเป็นรุ่น 12 อยู่จะรอจนมีอะไรเปลี่ยน
//   GET  /api/rooms/:id/book         เพลย์ลิสต์ที่บันทึกไว้
//   GET  /api/rooms/:id/search?q=    ค้นหาใน YouTube
//   GET  /api/rooms/:id/video?url=   ดูชื่อเพลงจากลิงก์
//   POST /api/rooms/:id {do: 'add'}  สั่งงานห้อง ดูคำสั่งทั้งหมดใน roomActions กับ bookActions
//   POST /api/gate                   รหัสเปิดห้อง ดูใน gate.js
//
// ทุกคำขอส่ง x-me (รหัสประจำเครื่อง) ส่วนเจ้าของห้องส่ง x-host (กุญแจห้อง) มาด้วย

import { randomBytes } from 'node:crypto';
import { createGate, same } from './gate.js';
import { Oops } from './oops.js';
import * as yt from './youtube.js';

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // ตัด 0 O 1 I ที่อ่านสับสนออก
const WAIT = 25_000;
const GAPS = [0, 5, 10, 20];
const MAX_QUEUE = 300;
const MAX_WAITING = 10;
const GONE = 'ไม่พบห้องนี้ สแกน QR Code บนจออีกครั้ง';
const CLOSED = 'เจ้าของเว็บปิดให้คนอื่นใช้แล้ว';
const SITE_KEY = (process.env.YOUTUBE_API_KEY || '').trim(); // ใส่ไว้ที่โฮสต์ครั้งเดียว ใช้ได้ทุกห้อง

const sleep = ms => new Promise(done => setTimeout(done, ms));
const random = n => Array.from(randomBytes(n), byte => LETTERS[byte % 32]).join('');
const text = (value, max) => [...String(value ?? '').replace(/\p{Cc}/gu, ' ').trim()].slice(0, max).join('');
const bare = ({ vid, title, channel, dur }) => ({ vid, title, channel, dur });

// โควตาค้นหาของ Google เริ่มนับใหม่ตอนเที่ยงคืนเวลาแปซิฟิก ซึ่งตรงกับบ่าย 2-3 โมงเวลาไทย
const quotaDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
const usedToday = used => (used?.day === quotaDay() ? used.n : 0);

const keyOf = room => room.ytKey || SITE_KEY; // Key ของห้องมาก่อน

// ---------- กติกาของคิว ----------

const blankRoom = id => ({
  id, key: random(24), v: 1, createdAt: Date.now(), updatedAt: Date.now(),
  now: null, play: null, queue: [], history: [], notices: [],
  settings: { fair: false, guestSkip: false, gap: 5 },
  cmd: { n: 0, what: '' }, ytKey: '', used: null, bookV: 0,
});

const blankBook = () => ({ v: 0, updatedAt: Date.now(), lists: [] });

// ถ้ายังไม่มีเพลงบนจอ ให้ดึงเพลงแรกในคิวขึ้นมา
function fillStage(room) {
  if (room.now) return;
  room.now = room.queue.shift() || null;
  room.play = room.now && { at: Date.now() + room.settings.gap * 1000, pos: 0, paused: false };
}

// สลับคิว: ทุกคนได้ร้องรอบแรกครบก่อน แล้วค่อยวนไปเพลงที่สองของแต่ละคน
function takeTurns(queue) {
  const count = {};
  return queue
    .map((song, i) => ({ song, i, round: count[song.gid] = (count[song.gid] || 0) + 1 }))
    .sort((a, b) => a.round - b.round || a.i - b.i)
    .map(item => item.song);
}

function enqueue(room, song, { name, color }, me) {
  if (room.queue.length >= MAX_QUEUE) throw new Oops(409, `คิวเต็มแล้ว (${MAX_QUEUE} เพลง)`);
  const entry = {
    qid: random(8), ...bare(song), gid: me,
    by: text(name, 24) || 'ไม่บอกชื่อ', color: Math.abs(Math.trunc(color)) % 6 || 0,
  };
  room.queue.push(entry);
  if (room.settings.fair) room.queue = takeTurns(room.queue);
  return entry.qid;
}

const roomActions = {
  add(room, { song, name, color }, who) {
    const mine = room.queue.filter(item => item.gid === who.me).length;
    if (!who.host && mine >= MAX_WAITING) {
      throw new Oops(409, `คุณมีเพลงรอร้องครบ ${MAX_WAITING} เพลงแล้ว รอให้ถึงคิวก่อนค่อยเพิ่ม`);
    }
    return enqueue(room, song, { name, color }, who.me);
  },
  addList(room, { songs, name, color }, who) {
    const some = songs.slice(0, MAX_QUEUE - room.queue.length);
    for (const song of some) enqueue(room, song, { name, color }, who.me);
    return some.length;
  },
  remove(room, { qid }, who) {
    const song = room.queue.find(item => item.qid === qid);
    if (!song) return;
    if (!who.host && song.gid !== who.me) throw new Oops(403, 'ลบได้เฉพาะเพลงที่คุณเพิ่มเอง');
    room.queue = room.queue.filter(item => item !== song);
  },
  // เพลงจบหรือกดข้าม ส่ง qid ของเพลงบนจอมาด้วย กดซ้ำจึงไม่ข้ามเกิน
  next(room, { qid, failed }, who) {
    const done = room.now;
    if (!done || done.qid !== qid) return;
    if (!who.host && !room.settings.guestSkip && done.gid !== who.me) {
      throw new Oops(403, 'ข้ามได้เฉพาะเพลงของคุณเอง');
    }
    room.now = null;
    if (failed) {
      room.notices = [{ gid: done.gid, title: done.title, at: Date.now() }, ...room.notices].slice(0, 10);
    } else {
      room.history = [bare(done), ...room.history.filter(song => song.vid !== done.vid)].slice(0, 60);
    }
  },
  top(room, { qid }) {
    const i = room.queue.findIndex(item => item.qid === qid);
    if (i > 0) room.queue.unshift(...room.queue.splice(i, 1));
  },
  clear(room) { room.queue = []; },
  // ห้องที่เปิดไว้โดยไม่มีรหัส พอใส่รหัสแล้วใช้ต่อได้ตลอด
  keep(room) { delete room.borrowed; },
  // จอทีวีรายงานว่าเล่นถึงไหนแล้ว มือถือใช้คำนวณเวลารอ
  report(room, { qid, pos, dur, paused }) {
    if (room.now?.qid !== qid) return;
    if (dur > 0) room.now.dur = Math.round(dur);
    room.play = { at: Date.now(), pos: Math.max(0, Number(pos) || 0), paused: !!paused };
  },
  // มือถือเจ้าของห้องสั่งจอทีวี
  command(room, { what }) {
    if (['play', 'pause', 'restart'].includes(what)) room.cmd = { n: room.cmd.n + 1, what };
  },
  settings(room, change) {
    const now = room.settings;
    if ('guestSkip' in change) now.guestSkip = !!change.guestSkip;
    if (GAPS.includes(change.gap)) now.gap = change.gap;
    if ('ytKey' in change) {
      const key = text(change.ytKey, 100);
      if (key !== room.ytKey) room.used = null; // Key ใหม่เริ่มนับใหม่
      room.ytKey = key;
    }
    if ('fair' in change) {
      now.fair = !!change.fair;
      if (now.fair) room.queue = takeTurns(room.queue);
    }
  },
};

const bookActions = {
  saveList(book, { name, songs }) {
    name = text(name, 60);
    if (!name) throw new Oops(400, 'ตั้งชื่อเพลย์ลิสต์ก่อนบันทึก');
    if (!songs.length) throw new Oops(400, 'ยังไม่มีเพลงให้บันทึก');
    let list = book.lists.find(item => item.name === name);
    if (!list) {
      if (book.lists.length >= 30) throw new Oops(409, 'มีเพลย์ลิสต์ครบ 30 รายการแล้ว ลบอันที่ไม่ใช้ก่อน');
      list = { id: random(6), name, songs: [] };
      book.lists.push(list);
    }
    const have = new Set(list.songs.map(song => song.vid));
    const extra = songs.filter(song => !have.has(song.vid) && have.add(song.vid)).map(bare);
    list.songs = [...list.songs, ...extra].slice(0, 500);
    return { name, added: extra.length };
  },
  dropList(book, { id }) { book.lists = book.lists.filter(list => list.id !== id); },
  dropSong(book, { id, vid }) {
    const list = book.lists.find(item => item.id === id);
    if (list) list.songs = list.songs.filter(song => song.vid !== vid);
  },
};

const openToGuests = new Set(['add', 'remove', 'next']);

// สิ่งที่ส่งให้หน้าจอเห็น: ไม่มีกุญแจห้อง API Key หรือรหัสเครื่องของคนอื่น
// เจ้าของห้องเห็น 4 ตัวท้ายของ Key กับจำนวนที่ค้นไปแล้ววันนี้
function view(room, who, extraUsed = 0) {
  const show = song => song && {
    qid: song.qid, ...bare(song), by: song.by, color: song.color, mine: song.gid === who.me,
  };
  const notice = room.notices.find(item => item.gid === who.me && Date.now() - item.at < 900_000);
  return {
    id: room.id, v: room.v, time: Date.now(), host: who.host,
    now: show(room.now), play: room.play, queue: room.queue.map(show), history: room.history,
    settings: room.settings, hasKey: !!keyOf(room), bookV: room.bookV, cmd: room.cmd,
    ...(who.host && { keyFrom: room.ytKey ? 'room' : SITE_KEY ? 'site' : '' }),
    ...(who.host && room.ytKey && { keyEnd: room.ytKey.slice(-4), used: usedToday(room.used) + extraUsed }),
    ...(who.host && room.borrowed && { borrowed: true }),
    notice: notice && { title: notice.title, at: notice.at },
  };
}

// ---------- เซิร์ฟเวอร์ ----------

export function createApp({ store, info, roomCode }) {
  const waiting = new Map(); // ใครกำลังรอข่าวของห้องไหน
  const lines = new Map(); // ต่อแถวแก้ข้อมูลทีละคนในห้องเดียวกัน
  const asked = new Map(); // เวลาที่แต่ละห้องกดค้นหา
  // จำนวนค้นหาที่ยังไม่ได้บันทึก: ห้อง -> { key, day, n }
  // รอบันทึกพร้อมการแก้ห้องครั้งถัดไป จะได้ไม่เปลืองโควตาเขียนของ Vercel Blob ตัวเลขจึงเป็นค่าประมาณ
  const unsaved = new Map();

  // รอจนห้องเปลี่ยน ครบเวลา หรือปลายทางปิดหน้าไป
  const news = (key, ms, res) => new Promise(done => {
    const group = waiting.get(key) || new Set();
    waiting.set(key, group);
    const finish = () => {
      clearTimeout(timer);
      res.off('close', finish);
      group.delete(finish);
      if (!group.size && waiting.get(key) === group) waiting.delete(key);
      done();
    };
    const timer = setTimeout(finish, ms);
    res.once('close', finish);
    group.add(finish);
  });
  const announce = key => { for (const wake of [...(waiting.get(key) || [])]) wake(); };

  async function change(key, edit, blank) {
    for (let i = 0; i < 8; i++) {
      const doc = await store.load(key, i > 0);
      if (!doc && !blank) throw new Oops(404, GONE, 'gone');
      const data = doc ? structuredClone(doc.data) : blank();
      let result;
      try {
        result = edit(data);
      } catch (e) {
        if (store.shared && i === 0) continue; // อาจตัดสินจากสำเนาเก่า อ่านของล่าสุดแล้วลองใหม่
        throw e;
      }
      data.v += 1;
      data.updatedAt = Date.now();
      if (await store.save(key, data, doc ? doc.tag : null)) {
        announce(key);
        return { data, result };
      }
      await sleep(40 + Math.random() * 120 * (i + 1));
    }
    console.error(`บันทึก ${key.split('-')[0]} ไม่ผ่านครบ 8 รอบ`); // ให้เห็นใน log ของโฮสต์
    throw new Oops(409, 'มีคนกดพร้อมกันหลายคน ลองกดอีกครั้ง');
  }

  function edit(key, fn, blank) {
    const turn = (lines.get(key) || Promise.resolve()).then(() => change(key, fn, blank));
    const settled = turn.catch(() => {}).then(() => { if (lines.get(key) === settled) lines.delete(key); });
    lines.set(key, settled);
    return turn;
  }

  const unsavedOf = room => {
    const item = unsaved.get(room.id);
    return item && item.key === room.ytKey && item.day === quotaDay() ? item.n : 0;
  };
  const viewOf = (room, who) => ({ ...view(room, who, unsavedOf(room)), ...(who.host && gate.on && { coded: true }) });

  function countSearch({ id, ytKey }) {
    if (!ytKey) return; // Key ของทั้งเว็บใช้ร่วมกันหลายห้อง นับจากห้องเดียวไม่ได้
    const day = quotaDay();
    const item = unsaved.get(id);
    if (item?.key === ytKey && item.day === day) item.n += 1;
    else unsaved.set(id, { key: ytKey, day, n: 1 });
  }
  function moveCount(room) {
    const n = unsavedOf(room);
    if (n) room.used = { day: quotaDay(), n: usedToday(room.used) + n };
    return n;
  }
  function settleCount(id, n) {
    const item = unsaved.get(id);
    if (!item) return;
    item.n -= n; // ระหว่างบันทึกอาจมีคนค้นเพิ่ม เก็บส่วนนั้นไว้รอบหน้า
    if (item.n <= 0) unsaved.delete(id);
  }

  async function editRoom(id, fn) {
    let moved = 0;
    const done = await edit(`room-${id}`, room => {
      moved = moveCount(room);
      const out = fn(room);
      fillStage(room);
      return out;
    });
    if (moved) settleCount(id, moved);
    return done;
  }

  const gate = createGate({ code: roomCode, store, edit });

  async function openRoom(code, from) {
    const borrowed = await gate.borrow(code, from);
    for (let i = 0; i < 5; i++) {
      const room = { ...blankRoom(random(5)), ...(borrowed && { borrowed }) };
      if (await store.save(`room-${room.id}`, room, null)) return { id: room.id, key: room.key };
    }
    throw new Oops(503, 'เปิดห้องใหม่ไม่ได้ ลองอีกครั้ง');
  }

  const bookOf = async id => (await store.load(`book-${id}`))?.data || blankBook();

  async function act(room, body, who, from) {
    const { id } = room;
    const what = String(body.do);
    if (!openToGuests.has(what) && !who.host) throw new Oops(403, 'เฉพาะเจ้าของห้องเท่านั้น');
    if (!who.me) throw new Oops(400, 'คำขอไม่ครบ โหลดหน้านี้ใหม่อีกครั้ง');

    if (what === 'rotate') return rotate(id);
    if (what === 'keep') await gate.need(body.code, from);

    if (what === 'add') {
      if (!/^[\w-]{11}$/.test(body.vid)) throw new Oops(400, 'ลิงก์เพลงไม่ถูกต้อง');
      const seen = [...room.history, ...room.queue, ...(await bookOf(id)).lists.flatMap(list => list.songs)];
      body.song = seen.find(song => song.vid === body.vid) || await yt.lookup(body.vid, keyOf(room));
    }
    if (what === 'addList') {
      const list = (await bookOf(id)).lists.find(item => item.id === body.id);
      if (!list) throw new Oops(404, 'ไม่พบเพลย์ลิสต์นี้แล้ว');
      body.songs = list.songs;
    }
    if (what === 'settings' && body.ytKey) await yt.checkKey(text(body.ytKey, 100));

    if (what === 'saveList' || what === 'importList') {
      if (what === 'importList') {
        const link = yt.playlistId(body.url);
        if (!link) throw new Oops(400, 'วางลิงก์เพลย์ลิสต์ของ YouTube ที่มีคำว่า list= อยู่ในลิงก์');
        if (!keyOf(room)) throw new Oops(409, 'ใส่ YouTube API Key ก่อน ถึงจะนำเข้าได้', 'nokey');
        const from = await yt.playlist(link, keyOf(room));
        body = { name: from.name, songs: from.songs };
      } else {
        body.songs = body.from === 'history' ? room.history : [room.now, ...room.queue].filter(Boolean);
      }
    }
    const inBook = what === 'importList' ? 'saveList' : what;
    if (Object.hasOwn(bookActions, inBook)) {
      const book = await edit(`book-${id}`, data => bookActions[inBook](data, body), blankBook);
      const { data } = await editRoom(id, item => { item.bookV = book.data.v; });
      return { result: book.result, state: viewOf(data, who) };
    }
    if (!Object.hasOwn(roomActions, what)) throw new Oops(400, 'ไม่รู้จักคำสั่งนี้');
    const { data, result } = await editRoom(id, item => roomActions[what](item, body, who));
    return { result, state: viewOf(data, who) };
  }

  // เปลี่ยนรหัสห้อง: เพลงและเพลย์ลิสต์อยู่ครบ แต่ QR Code เก่าใช้ไม่ได้อีก
  async function rotate(id) {
    const old = await store.load(`room-${id}`, true);
    if (!old) throw new Oops(404, GONE, 'gone');
    const counted = structuredClone(old.data);
    moveCount(counted);
    const fresh = { ...counted, id: random(5), v: old.data.v + 1, updatedAt: Date.now() };
    if (!await store.save(`room-${fresh.id}`, fresh, null)) throw new Oops(503, 'เปลี่ยนรหัสไม่ได้ ลองอีกครั้ง');
    const book = await store.load(`book-${id}`, true);
    if (book) await store.save(`book-${fresh.id}`, book.data, null);
    unsaved.delete(id);
    await store.remove(`room-${id}`);
    await store.remove(`book-${id}`);
    announce(`room-${id}`);
    return { result: { id: fresh.id, key: fresh.key } };
  }

  function slowDown(id) {
    const recent = (asked.get(id) || []).filter(at => Date.now() - at < 60_000);
    if (recent.length >= 20) throw new Oops(429, 'ค้นหาถี่เกินไป รอสักครู่แล้วลองใหม่');
    asked.set(id, [...recent, Date.now()]);
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const [, , kind, code, part] = url.pathname.split('/');
    const from = text(req.headers['x-real-ip'] || req.socket?.remoteAddress, 60);
    if (kind === 'info') return { ...info(), coded: gate.on };
    if (kind !== 'rooms' && kind !== 'gate') throw new Oops(404, 'ไม่พบหน้านี้');
    if (kind === 'gate' || !code) {
      if (req.method !== 'POST') throw new Oops(405, 'ใช้คำสั่งนี้ไม่ได้');
      const body = await readBody(req);
      return kind === 'gate' ? gate.act(body, from) : openRoom(body.code, from);
    }

    const id = code.toUpperCase();
    const key = `room-${id}`;
    let doc = await store.load(key);
    if (!doc) throw new Oops(404, GONE, 'gone');
    const me = text(req.headers['x-me'], 40);
    const who = { me: me.length >= 8 ? me : '', host: same(req.headers['x-host'], doc.data.key) };

    const body = req.method === 'POST' ? await readBody(req) : null;
    if (doc.data.borrowed && body?.do !== 'keep' && !await gate.isOpen()) {
      doc = await store.load(key, true); // เซิร์ฟเวอร์ตัวอื่นอาจเพิ่งได้รับรหัสของห้องนี้
      if (!doc) throw new Oops(404, GONE, 'gone');
      if (doc.data.borrowed) throw new Oops(403, CLOSED, 'closed');
    }

    if (body) return act(doc.data, body, who, from);
    if (part === 'book') return bookOf(id);
    if (part === 'search') {
      if (!keyOf(doc.data)) throw new Oops(409, 'ห้องนี้ยังค้นหาในแอปไม่ได้ ใช้วิธีวางลิงก์แทน', 'nokey');
      const q = url.searchParams.get('q') || '';
      if (!q.trim()) return { songs: [] };
      slowDown(id);
      return { songs: await yt.search(q, url.searchParams.get('all') !== '1', keyOf(doc.data), () => countSearch(doc.data)) };
    }
    if (part === 'video') {
      const vid = yt.videoId(url.searchParams.get('url'));
      if (!vid) throw new Oops(400, 'ลิงก์นี้ไม่ใช่วิดีโอของ YouTube');
      return { songs: [await yt.lookup(vid, keyOf(doc.data))] };
    }

    // เซิร์ฟเวอร์ตัวนี้อาจยังไม่รู้เรื่องที่เพิ่งเกิดที่ตัวอื่น ถ้าหน้าจอรู้มากกว่าให้อ่านใหม่
    const seen = Number(url.searchParams.get('v'));
    if (store.shared && (!seen || seen > doc.data.v)) doc = await store.load(key, true);
    const until = Date.now() + WAIT;
    while (doc && doc.data.v === seen) {
      const left = until - Date.now();
      if (left <= 0 || res.destroyed) return null;
      await news(key, Math.min(left, store.recheck(doc.data)), res);
      doc = await store.load(key);
    }
    if (!doc) throw new Oops(404, GONE, 'gone');
    return viewOf(doc.data, who);
  }

  return async function handle(req, res) {
    let status = 200;
    let body;
    try {
      body = await route(req, res);
      if (body === null) status = 204;
    } catch (e) {
      if (!(e instanceof Oops)) console.error(e);
      status = e instanceof Oops ? e.status : 500;
      body = { error: e instanceof Oops ? e.message : 'ระบบขัดข้อง ลองใหม่อีกครั้ง', code: e.code };
    }
    if (res.destroyed) return;
    res.statusCode = status;
    res.setHeader('cache-control', 'no-store');
    if (status === 204) return res.end();
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
}

async function readBody(req) {
  try {
    let raw = req.body; // Vercel อ่านให้แล้ว
    if (raw === undefined) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 50_000) throw new Error('ใหญ่เกินไป');
        chunks.push(chunk);
      }
      raw = Buffer.concat(chunks);
    }
    const body = typeof raw === 'string' || Buffer.isBuffer(raw) ? JSON.parse(String(raw) || '{}') : raw;
    return { ...body };
  } catch {
    throw new Oops(400, 'ข้อมูลที่ส่งมาไม่ถูกต้อง');
  }
}
