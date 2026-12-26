// ทางเข้าของ Vercel ใช้กติกาชุดเดียวกับ server.js แต่เก็บข้อมูลห้องไว้ใน Vercel Blob

import { createApp } from '../lib/app.js';
import { blobStore } from '../lib/store.js';

const ready = process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID;
const site = process.env.VERCEL_ENV === 'production'
  ? process.env.VERCEL_PROJECT_PRODUCTION_URL
  : process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL;

const app = ready && createApp({
  store: blobStore(),
  info: () => ({ urls: site ? [`https://${site}`] : [], online: true }),
  roomCode: process.env.ROOM_CODE,
});

export default function handler(req, res) {
  // vercel.json ส่งทุกอย่างใต้ /api มาที่ไฟล์นี้ บางครั้งที่อยู่เดิมจะมาอยู่ใน ?path=
  const url = new URL(req.url, 'http://localhost');
  const path = url.searchParams.get('path');
  if (path !== null && /^\/api\/?$/.test(url.pathname)) {
    url.searchParams.delete('path');
    req.url = `/api/${path}${url.search}`;
  }
  if (app) return app(req, res);
  res.statusCode = 503;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: 'ยังไม่ได้เชื่อม Vercel Blob กับโปรเจกต์นี้ เปิดแท็บ Storage แล้วสร้าง Blob ก่อน' }));
}
