// ชั่วคราว ใช้บน preview เท่านั้น: เทียบ etag ของ Blob จริง แล้วลบไฟล์ทดสอบทิ้ง
import * as sdk from '@vercel/blob';
import { blobStore } from '../lib/store.js';
export default async function handler(req, res) {
  if (process.env.VERCEL_ENV === 'production') { res.statusCode = 404; return res.end(); }
  const out = [];
  for (const size of [100, 6000]) {
    const key = `probe-${size}-${Date.now()}`;
    const path = `karaoke/${key}.json`;
    const doc = v => ({ v, updatedAt: Date.now(), songs: Array.from({ length: size / 50 }, (_, i) => `เพลงทดสอบ ${i}`) });
    const r = { size };
    try {
      const a = blobStore(); const b = blobStore();
      await a.save(key, doc(1), null);
      const raw = await sdk.get(path, { access: 'private', useCache: false });
      await new Response(raw.stream).text();
      r.putTag = (await a.load(key)).tag; r.getTag = raw.blob.etag; r.encoding = raw.headers.get('content-encoding');
      try { await sdk.put(path, JSON.stringify(doc(1)), { access: 'private', allowOverwrite: true, ifMatch: raw.blob.etag }); r.oldWay = 'saved'; } catch (e) { r.oldWay = e.constructor.name; }
      const seen = await b.load(key, true);
      r.newWay = !!await b.save(key, doc(2), seen.tag);
      r.secondServer = !!await a.save(key, doc(3), (await a.load(key, true)).tag);
      r.stale = await b.save(key, doc(4), seen.tag);
    } catch (e) { r.error = String(e); }
    await sdk.del(path).catch(e => { r.del = String(e); });
    out.push(r);
  }
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out));
}
