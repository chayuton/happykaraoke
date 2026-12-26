// ที่เก็บข้อมูลบน Vercel Blob กับ Blob จำลอง
// ของจริงส่ง etag แบบมี W/ นำหน้าเมื่อไฟล์ใหญ่พอจะถูกบีบอัด แต่ ifMatch รับเฉพาะแบบไม่มี

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blobStore } from '../lib/store.js';

class BlobPreconditionFailedError extends Error {}

function fakeBlob() {
  const files = new Map();
  let n = 0;
  return {
    BlobPreconditionFailedError,
    async get(path, { ifNoneMatch }) {
      const file = files.get(path);
      if (!file) return null;
      const etag = file.body.length > 1000 ? `W/${file.etag}` : file.etag;
      if (ifNoneMatch?.replace(/^W\//, '') === file.etag) return { statusCode: 304, stream: null, blob: { etag } };
      return { statusCode: 200, stream: new Response(file.body).body, blob: { etag } };
    },
    async put(path, body, { ifMatch, allowOverwrite }) {
      const file = files.get(path);
      if (file && !allowOverwrite) throw new Error('This blob already exists');
      if (ifMatch && ifMatch !== file?.etag) throw new BlobPreconditionFailedError();
      const etag = `"${++n}"`;
      files.set(path, { body, etag });
      return { etag };
    },
  };
}

const doc = (v, size) => ({ v, updatedAt: Date.now(), text: 'x'.repeat(size) });

test('เซิร์ฟเวอร์อีกตัวอ่านห้องที่ใหญ่แล้วบันทึกทับได้', async () => {
  const sdk = fakeBlob();
  const one = blobStore(sdk);
  const two = blobStore(sdk);
  assert.ok(await one.save('room-A', doc(1, 5000), null));
  const seen = await two.load('room-A');
  assert.ok(await two.save('room-A', doc(2, 5000), seen.tag));
  const again = await one.load('room-A', true);
  assert.equal(again.data.v, 2);
  assert.ok(await one.save('room-A', doc(3, 5000), again.tag));
});

test('ถ้ามีคนบันทึกตัดหน้า ต้องไม่ทับของเขา', async () => {
  const sdk = fakeBlob();
  const one = blobStore(sdk);
  const two = blobStore(sdk);
  await one.save('room-A', doc(1, 5000), null);
  const seen = await two.load('room-A');
  await one.save('room-A', doc(2, 5000), (await one.load('room-A')).tag);
  assert.equal(await two.save('room-A', doc(9, 5000), seen.tag), null);
  assert.equal((await two.load('room-A', true)).data.v, 2);
});
