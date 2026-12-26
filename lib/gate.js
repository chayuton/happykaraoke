// รหัสเปิดห้อง กันคนที่รู้แค่ที่อยู่เว็บมาเปิดห้องแล้วใช้โควตาของเจ้าของเว็บ
//
//   POST /api/gate {do: 'look', code}           ตรวจรหัส แล้วบอกว่าตอนนี้ใครเปิดห้องได้
//   POST /api/gate {do: 'open', code}           ให้ทุกคนเปิดห้องได้ 24 ชั่วโมง
//   POST /api/gate {do: 'close', code}          กลับไปใช้รหัส ห้องที่คนอื่นเปิดไว้หยุดใช้ได้
//   POST /api/gate {do: 'change', code, next}   เปลี่ยนรหัส
//
// รหัสแรกมาจากตัวแปร ROOM_CODE ที่โฮสต์ มีแต่เจ้าของโฮสต์ที่ตั้งได้ ถ้าไม่ตั้งไว้ใครก็เปิดห้องได้
// ตั้ง ROOM_CODE เป็นค่าอื่นเท่ากับเริ่มใหม่ด้วยรหัสนั้น ใช้ตอนลืมรหัสที่เปลี่ยนไว้

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Oops } from './oops.js';

const OPEN_FOR = 24 * 60 * 60_000;
const SHORTEST = 6;

const slowHash = promisify(scrypt);
const hashOf = async (code, salt) => (await slowHash(code, salt, 32)).toString('hex');

// พิมพ์ใหญ่เล็ก เว้นวรรค หรือขีดต่างกันนับเป็นรหัสเดียวกัน จะได้พิมพ์ด้วยรีโมตทีวีง่าย
const tidy = code => String(code ?? '').normalize('NFKC').toLowerCase().replace(/[\s-]+/g, '').slice(0, 100);

export function same(given, secret) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createGate({ code, store, edit }) {
  const first = tidy(code);
  const key = `gate-${createHash('sha256').update(first).digest('hex').slice(0, 12)}`;
  const blank = () => ({ v: 0, updatedAt: Date.now(), openUntil: 0, salt: '', hash: '' });
  let doc = blank();
  let readAt = 0;
  let tries = []; // ครั้งที่ใส่รหัสผิดใน 10 นาทีล่าสุด: { from, at }

  // เซิร์ฟเวอร์อาจมีหลายตัว อ่านใหม่เมื่อสำเนาเก่าเกิน maxAge
  async function read(maxAge) {
    if (Date.now() - readAt >= maxAge) {
      doc = (await store.load(key, true))?.data || blank();
      readAt = Date.now();
    }
    return doc;
  }
  async function save(fn) {
    ({ data: doc } = await edit(key, fn, blank));
    readAt = Date.now();
  }

  const openNow = async maxAge => (await read(maxAge)).openUntil > Date.now();

  async function right(given) {
    const { salt, hash } = await read(10_000);
    return hash ? same(await hashOf(given, salt), hash) : same(given, first);
  }

  // นับก่อนตรวจ ยิงเข้ามาพร้อมกันหลายคำขอก็เดาได้ไม่เกินนี้ นับรวมทั้งเว็บด้วยเผื่อคนสลับเครือข่ายมาเดา
  async function check(code, from) {
    const given = tidy(code);
    if (!first) return true;
    if (!given) return false;
    tries = tries.filter(item => Date.now() - item.at < 600_000);
    if (tries.length >= 100 || tries.filter(item => item.from === from).length >= 10) {
      throw new Oops(429, 'ใส่รหัสผิดหลายครั้งแล้ว รอ 10 นาทีแล้วลองใหม่', 'wait');
    }
    const mine = { from, at: Date.now() };
    tries.push(mine);
    const ok = await right(given);
    if (ok) tries = tries.filter(item => item !== mine);
    return ok;
  }

  const refuse = code => new Oops(403, tidy(code) ? 'รหัสไม่ถูกต้อง ลองพิมพ์ใหม่อีกครั้ง' : 'ใส่รหัสก่อนเปิดห้อง', 'locked');

  return {
    on: !!first,

    async need(code, from) {
      if (!await check(code, from)) throw refuse(code);
    },

    // ห้องที่ยืมใช้ถามเรื่องนี้ทุกครั้งที่คุยกับเซิร์ฟเวอร์ ใช้สำเนาที่จำไว้ได้ 5 นาทีจะได้ไม่เปลืองโควตาอ่าน
    // แต่ก่อนจะบอกว่าปิดต้องดูของล่าสุดก่อน
    async isOpen() { return !first || await openNow(300_000) || openNow(10_000); },

    // คืน true ถ้าไม่มีรหัสแต่เข้ามาตอนที่เปิดให้ทุกคน ห้องแบบนี้ใช้ได้เฉพาะช่วงที่ยังเปิดอยู่
    async borrow(code, from) {
      if (!first) return false;
      const open = await openNow(10_000);
      const ok = await check(code, from).catch(e => { if (!open) throw e; });
      if (!ok && !open) throw refuse(code);
      return !ok;
    },

    async act({ do: what, code, next }, from) {
      if (!first) throw new Oops(404, 'เว็บนี้ไม่ได้ตั้งรหัสเปิดห้องไว้ ใครก็เปิดห้องได้', 'nocode');
      await this.need(code, from);
      if (what === 'open') await save(gate => { gate.openUntil = Date.now() + OPEN_FOR; });
      if (what === 'close') await save(gate => { gate.openUntil = 0; });
      if (what === 'change') {
        const fresh = tidy(next);
        if (fresh.length < SHORTEST) throw new Oops(400, `ตั้งรหัสอย่างน้อย ${SHORTEST} ตัว ไม่นับเว้นวรรคและขีด`);
        const salt = randomBytes(16).toString('hex');
        const hash = await hashOf(fresh, salt);
        await save(gate => Object.assign(gate, { salt, hash }));
      }
      return { openUntil: doc.openUntil > Date.now() ? doc.openUntil : 0, first: !doc.hash };
    },
  };
}
