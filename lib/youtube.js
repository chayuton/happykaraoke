// คุยกับ YouTube ผ่านช่องทางที่ YouTube เปิดให้ใช้
//   มี API Key  – YouTube Data API v3: ค้นหา ดูความยาวเพลง นำเข้าเพลย์ลิสต์
//   ไม่มี Key   – oEmbed: รู้ชื่อเพลงจากลิงก์ที่วาง

import { Oops } from './oops.js';

const API = process.env.YT_API || 'https://www.googleapis.com/youtube/v3';
const OEMBED = process.env.YT_OEMBED || 'https://www.youtube.com/oembed';
const REGION = process.env.REGION || 'TH';
const DAY = 86_400_000;

// บอก Google ว่าคำขอมาจากเว็บไหน เผื่อ Key ถูกจำกัดไว้ให้ใช้เฉพาะเว็บนี้
const site = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.PUBLIC_URL;
const headers = site ? { referer: `${site}/` } : {};

const known = new Map(); // เพลงที่เคยเจอแล้ว: vid -> song
const searches = new Map(); // ผลค้นหาที่เคยถามแล้ว ใช้ซ้ำ 1 วัน เพื่อประหยัดโควตา

export function videoId(text) {
  const link = String(text).match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/|v\/))([\w-]{11})(?![\w-])/i);
  return link ? link[1] : null;
}

export function playlistId(text) {
  const link = String(text).match(/youtu(?:\.be|be\.com)\/[^\s#]*[?&]list=([\w-]{10,64})/i);
  return link ? link[1] : null;
}

async function ask(url) {
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(9_000) });
  } catch {
    throw new Oops(502, 'ติดต่อ YouTube ไม่ได้ เช็กอินเทอร์เน็ตของเครื่องที่เปิดแอป');
  }
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function api(path, params, key) {
  const { status, body } = await ask(`${API}/${path}?${new URLSearchParams({ ...params, key })}`);
  if (status === 200) return body;
  const error = body?.error || {};
  const why = JSON.stringify([error.message, error.status, error.errors, error.details]);
  if (/quota|rateLimit/i.test(why)) {
    throw new Oops(429, 'วันนี้ค้นหาครบโควตาของ YouTube แล้ว วางลิงก์แทนได้ โควตาใหม่มาราวบ่าย 2-3 โมง', 'quota');
  }
  if (/API_KEY_INVALID|keyInvalid|API key not valid/i.test(why)) {
    throw new Oops(400, 'API Key ไม่ถูกต้อง ลองคัดลอกมาใหม่ให้ครบทุกตัว', 'badkey');
  }
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(why)) {
    throw new Oops(400, 'ยังไม่ได้เปิดใช้ YouTube Data API v3 ในโปรเจกต์ของ Key นี้', 'badkey');
  }
  if (/API_KEY_SERVICE_BLOCKED/i.test(why)) {
    throw new Oops(400, 'Key นี้ยังใช้กับ YouTube ไม่ได้ เพิ่ม YouTube Data API v3 ในช่อง API restrictions แล้วรอ 5 นาทีก่อนลองใหม่', 'badkey');
  }
  if (/API_KEY_\w+_BLOCKED|referer|ipRefererBlocked/i.test(why)) {
    throw new Oops(400, 'Key นี้ถูกจำกัดไว้ให้ใช้จากบางที่ ตั้ง Application restrictions เป็น None แล้วรอ 5 นาทีก่อนลองใหม่', 'badkey');
  }
  if (status === 404) throw new Oops(404, 'ไม่พบรายการนี้ใน YouTube หรือเจ้าของตั้งเป็นส่วนตัว');
  const detail = String(error.message || '').replace(/<[^>]+>/g, '').slice(0, 160);
  throw new Oops(502, detail ? `YouTube ตอบว่า: ${detail}` : 'YouTube ตอบกลับผิดปกติ ลองใหม่อีกครั้ง');
}

const seconds = iso => {
  const t = String(iso).match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return t ? (+t[1] || 0) * 86400 + (+t[2] || 0) * 3600 + (+t[3] || 0) * 60 + (+t[4] || 0) : 0;
};

function playable(video) {
  const only = video.contentDetails?.regionRestriction;
  if (!video.status?.embeddable || video.status.privacyStatus === 'private') return false;
  if (video.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') return false;
  if (only?.blocked?.includes(REGION)) return false;
  return !only?.allowed || only.allowed.includes(REGION);
}

// ดูรายละเอียดหลายเพลงในครั้งเดียว (50 เพลง = 1 หน่วยโควตา) และตัดเพลงที่เปิดนอก YouTube ไม่ได้ออก
async function details(vids, key) {
  const songs = [];
  for (let i = 0; i < vids.length; i += 50) {
    const page = await api('videos', {
      part: 'snippet,contentDetails,status', id: vids.slice(i, i + 50).join(','), maxResults: 50,
    }, key);
    for (const video of page.items || []) {
      if (!playable(video)) continue;
      songs.push(remember({
        vid: video.id,
        title: video.snippet.title,
        channel: video.snippet.channelTitle,
        dur: seconds(video.contentDetails.duration),
      }));
    }
  }
  return songs;
}

function remember(song) {
  if (known.size > 5_000) known.delete(known.keys().next().value);
  known.set(song.vid, song);
  return song;
}

// onAsk ถูกเรียกเฉพาะเมื่อต้องถาม YouTube จริง คำที่จำผลไว้แล้วไม่เสียโควตา
export async function search(text, karaokeOnly, key, onAsk) {
  let q = text.trim().replace(/\s+/g, ' ').slice(0, 100);
  if (karaokeOnly && !/คาราโอเกะ|karaoke/i.test(q)) q += /[฀-๿]/.test(q) ? ' คาราโอเกะ' : ' karaoke';
  const id = q.toLowerCase();
  const old = searches.get(id);
  if (old && Date.now() - old.at < DAY) return old.songs;
  onAsk?.();
  const found = await api('search', {
    part: 'snippet', type: 'video', q, maxResults: 25, safeSearch: 'none',
    videoEmbeddable: 'true', videoSyndicated: 'true', regionCode: REGION, relevanceLanguage: 'th',
  }, key);
  const songs = await details((found.items || []).map(item => item.id.videoId).filter(Boolean), key);
  if (searches.size > 500) searches.delete(searches.keys().next().value);
  searches.set(id, { songs, at: Date.now() });
  return songs;
}

export async function lookup(vid, key) {
  const old = known.get(vid);
  if (old && (old.dur || !key)) return old;
  if (key) {
    const [song] = await details([vid], key);
    if (song) return song;
    throw new Oops(422, 'เปิดวิดีโอนี้ในแอปไม่ได้ เจ้าของปิดไว้หรือวิดีโอถูกลบแล้ว ลองเวอร์ชันอื่น');
  }
  const page = encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`);
  const { status, body } = await ask(`${OEMBED}?format=json&url=${page}`);
  if (status === 200 && body?.title) {
    return remember({ vid, title: body.title, channel: body.author_name || '', dur: 0 });
  }
  if (status === 401 || status === 403) {
    throw new Oops(422, 'เจ้าของวิดีโอนี้ไม่ให้เปิดนอก YouTube ลองเวอร์ชันอื่น');
  }
  if (status === 400 || status === 404) throw new Oops(404, 'ไม่พบวิดีโอนี้ ลองคัดลอกลิงก์มาใหม่');
  throw new Oops(502, 'YouTube ตอบกลับผิดปกติ ลองใหม่อีกครั้ง');
}

export async function playlist(id, key) {
  const about = await api('playlists', { part: 'snippet', id }, key);
  if (!about.items?.length) throw new Oops(404, 'ไม่พบเพลย์ลิสต์นี้ หรือเจ้าของตั้งเป็นส่วนตัว');
  const vids = [];
  let pageToken = '';
  do {
    const page = await api('playlistItems', {
      part: 'contentDetails', playlistId: id, maxResults: 50, ...(pageToken && { pageToken }),
    }, key);
    vids.push(...(page.items || []).map(item => item.contentDetails.videoId));
    pageToken = page.nextPageToken;
  } while (pageToken && vids.length < 200);
  return { name: about.items[0].snippet.title, songs: await details([...new Set(vids)], key) };
}

export const checkKey = key => api('videos', { part: 'id', id: 'jNQXAC9IVRw' }, key);
