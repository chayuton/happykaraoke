// คัดลอกฟอนต์และตัวสร้าง QR Code จาก node_modules มาไว้ใน public/vendor
// ไฟล์ชุดนี้มีมาให้แล้วในโฟลเดอร์ จะรันอีกครั้งก็ต่อเมื่ออัปเดตเวอร์ชัน (npm install แล้ว npm run build)

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const mitr = '@fontsource/mitr/files/mitr';
const looped = '@fontsource/ibm-plex-sans-thai-looped/files/ibm-plex-sans-thai-looped';
const files = {
  'qrcode.mjs': 'qrcode-generator/dist/qrcode.mjs',
  'mitr-thai.woff2': `${mitr}-thai-600-normal.woff2`,
  'mitr-latin.woff2': `${mitr}-latin-600-normal.woff2`,
  'looped-thai-400.woff2': `${looped}-thai-400-normal.woff2`,
  'looped-latin-400.woff2': `${looped}-latin-400-normal.woff2`,
  'looped-thai-600.woff2': `${looped}-thai-600-normal.woff2`,
  'looped-latin-600.woff2': `${looped}-latin-600-normal.woff2`,
};

const at = path => new URL(path, import.meta.url);
await mkdir(at('public/vendor/'), { recursive: true });
for (const [name, from] of Object.entries(files)) await copyFile(at(`node_modules/${from}`), at(`public/vendor/${name}`));

const terms = ['@fontsource/mitr/LICENSE', '@fontsource/ibm-plex-sans-thai-looped/LICENSE'];
const texts = await Promise.all(terms.map(async path => `${path}\n\n${await readFile(at(`node_modules/${path}`), 'utf8')}`));
await writeFile(at('public/vendor/licenses.txt'), [...texts, 'qrcode-generator: MIT, Copyright (c) 2009 Kazuhiko Arase'].join('\n\n----------\n\n'));
console.log(`คัดลอก ${Object.keys(files).length} ไฟล์ไปที่ public/vendor แล้ว`);
