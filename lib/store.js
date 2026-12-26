// ที่เก็บข้อมูลห้อง มี 2 แบบ ใช้คำสั่งชุดเดียวกัน
//   fileStore – ไฟล์ในเครื่อง ใช้ตอนรันด้วย node server.js
//   blobStore – Vercel Blob ใช้ตอนขึ้น Vercel (เลือกให้เองเมื่อมีตัวแปร BLOB_*)
//
// load คืน { data, tag }  ส่วน save สำเร็จเฉพาะเมื่อ tag ยังเป็นตัวล่าสุด
// ถ้ามีคนอื่นบันทึกตัดหน้า save จะคืน null ให้ผู้เรียกอ่านใหม่แล้วลองอีกครั้ง

import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export function openStore(path) {
  const online = process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID;
  return online ? blobStore() : fileStore(path);
}

export function fileStore(path) {
  const docs = new Map();
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    for (const [key, data] of Object.entries(saved)) docs.set(key, { data, tag: 1 });
  } catch { /* เปิดครั้งแรก ยังไม่มีไฟล์ */ }

  let timer;
  let writing = Promise.resolve();
  function persist() {
    if (!path) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      writing = writing.then(async () => {
        const all = Object.fromEntries([...docs].map(([key, doc]) => [key, doc.data]));
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path + '.tmp', JSON.stringify(all));
        await rename(path + '.tmp', path);
      }).catch(e => console.error('บันทึกไฟล์ไม่ได้:', e.message));
    }, 300);
  }

  return {
    shared: false,
    recheck: () => Infinity, // ข้อมูลอยู่ในเครื่องเดียว ไม่ต้องคอยอ่านซ้ำ
    async load(key) { return docs.get(key) || null; },
    async save(key, data, tag) {
      if ((docs.get(key)?.tag ?? null) !== tag) return null;
      const next = (tag || 0) + 1;
      docs.set(key, { data, tag: next });
      persist();
      return next;
    },
    async remove(key) { docs.delete(key); persist(); },
  };
}

export function blobStore(sdk = import('@vercel/blob')) {
  const cache = new Map(); // สำเนาในหน่วยความจำ: key -> { data, tag, at }
  const reading = new Map(); // กำลังอ่านอยู่: key -> Promise
  const path = key => `karaoke/${key}.json`;
  // ไฟล์ที่ใหญ่พอจะถูกบีบอัดตอนส่งกลับมา ป้าย etag จึงมี W/ นำหน้า แต่ตอนบันทึก Blob รับเฉพาะป้ายที่ไม่มี W/
  const strong = etag => etag.replace(/^W\//, '');

  async function read(key) {
    const { get } = await sdk;
    const old = cache.get(key);
    const res = await get(path(key), { access: 'private', useCache: false, ifNoneMatch: old?.tag });
    if (!res) { cache.delete(key); return null; }
    const doc = res.statusCode === 304
      ? { ...old, at: Date.now() }
      : { data: await new Response(res.stream).json(), tag: strong(res.blob.etag), at: Date.now() };
    cache.set(key, doc);
    return doc;
  }

  // Vercel แบบฟรีให้อ่าน Blob ได้ 10,000 ครั้ง/เดือน จึงอ่านซ้ำทุก 8 วินาทีตอนคึกคัก
  // แล้วค่อยๆ ห่างขึ้นจนถึง 10 นาทีเมื่อไม่มีใครขยับ
  const recheck = data => Math.min(600_000, Math.max(8_000, (Date.now() - data.updatedAt) / 20));

  return {
    shared: true, // เซิร์ฟเวอร์อาจมีหลายตัว สำเนาในหน่วยความจำอาจไม่ใช่ของล่าสุด
    recheck,
    async load(key, latest = false) {
      const hit = cache.get(key);
      if (hit && !latest && Date.now() - hit.at < recheck(hit.data)) return hit;
      if (!reading.has(key)) reading.set(key, read(key).finally(() => reading.delete(key)));
      return reading.get(key);
    },
    async save(key, data, tag) {
      const { put, BlobPreconditionFailedError } = await sdk;
      try {
        const res = await put(path(key), JSON.stringify(data), {
          access: 'private',
          contentType: 'application/json',
          cacheControlMaxAge: 60,
          allowOverwrite: tag !== null,
          ...(tag !== null && { ifMatch: tag }),
        });
        const saved = strong(res.etag);
        cache.set(key, { data, tag: saved, at: Date.now() });
        return saved;
      } catch (e) {
        const lost = e instanceof BlobPreconditionFailedError || (tag === null && /already exists/i.test(e.message));
        if (!lost) throw e;
        cache.delete(key);
        return null;
      }
    },
    async remove(key) {
      const { del } = await sdk;
      cache.delete(key);
      await del(path(key));
    },
  };
}
