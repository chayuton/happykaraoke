// หน้า /owner: เจ้าของเว็บเลือกว่าใครเปิดห้องได้ และเปลี่ยนรหัสเปิดห้อง
// ลิงก์แบบ /owner#code=... ใส่รหัสให้เลย ใช้ตอนตั้งรหัสครั้งแรก

import { $, askGate, forgetCode, lyric, memory, secretForm, sleep, toast } from './shared.js';

const everyone = $('[name=open]');
let code = '';

// รหัสอยู่หลัง # จึงไม่ถูกส่งไปที่เซิร์ฟเวอร์ตอนเปิดหน้า
const given = new URLSearchParams(location.hash.slice(1)).get('code');
if (given) history.replaceState(null, '', location.pathname);

function show(...names) {
  for (const part of document.querySelectorAll('main > *')) part.hidden = !names.includes(part.id);
}

function when(time) {
  const at = new Date(time);
  const day = at.toDateString() === new Date().toDateString() ? 'วันนี้' : 'พรุ่งนี้';
  return `${day} ${at.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`;
}

// ปาดสีใหม่จากต้นบรรทัดทุกครั้งที่คำตอบเปลี่ยน
function sing(text, color) {
  const line = $('#who .lyric');
  if (line.dataset.text === text) return;
  $('#who').dataset.c = color;
  line.style.setProperty('--t', '0s');
  lyric(line, text, 0);
  line.getBoundingClientRect();
  line.style.setProperty('--t', '.7s');
  lyric(line, text, 1);
}

function draw({ openUntil, first }) {
  show('own', 'change', 'go');
  everyone.checked = !!openUntil;
  sing(openUntil ? 'ทุกคน' : 'คนที่มีรหัส', openUntil ? 0 : 1);
  $('#until').textContent = openUntil
    ? `ใครรู้ที่อยู่เว็บก็เปิดห้องและใช้โควตาของคุณได้ ถึง${when(openUntil)}`
    : 'เครื่องที่เคยเปิดห้องไว้แล้วใช้ต่อได้เลย แขกที่สแกน QR Code ไม่ต้องใช้รหัส';
  $('#change').classList.toggle('first', first);
  $('#change h2').textContent = first ? 'ตั้งรหัสของคุณเอง' : 'เปลี่ยนรหัส';
  $('#change p').textContent = first
    ? 'ตอนนี้ยังใช้รหัสแรกที่ตั้งไว้ใน Vercel ตั้งรหัสที่จำง่าย ไว้ใส่ตอนเปิดจอหลักบนเครื่องใหม่'
    : 'เครื่องที่เปิดห้องไว้แล้วไม่ต้องใส่ใหม่ รหัสเดิมจะใช้เปิดห้องไม่ได้อีก';
}

// ใช้รหัสนี้ได้ไหม ถ้าได้ให้เครื่องนี้จำไว้
async function use(value) {
  const state = await askGate('look', { code: value });
  code = value;
  memory.set('code', value);
  draw(state);
}

const ask = secretForm($('#ask .host'), {
  name: 'code',
  label: 'รหัสเปิดห้อง',
  show: 'แสดงรหัสที่พิมพ์',
  button: 'ต่อไป',
  busy: 'กำลังตรวจรหัส',
  empty: 'ใส่รหัสในช่องก่อน แล้วค่อยกดปุ่มนี้',
  send: use,
});

secretForm($('#change .host'), {
  name: 'next',
  label: 'รหัสใหม่',
  placeholder: '6 ตัวขึ้นไป',
  button: 'ใช้รหัสนี้',
  busy: 'กำลังบันทึก',
  empty: 'พิมพ์รหัสใหม่ก่อน แล้วค่อยกดปุ่มนี้',
  async send(next) {
    const state = await askGate('change', { code, next });
    code = next;
    memory.set('code', next);
    draw(state);
    toast('ใช้รหัสใหม่แล้ว เครื่องนี้จำไว้ให้');
  },
});

everyone.addEventListener('change', async () => {
  everyone.disabled = true;
  try {
    draw(await askGate(everyone.checked ? 'open' : 'close', { code }));
  } catch (e) {
    everyone.checked = !everyone.checked;
    toast(e.message);
  }
  everyone.disabled = false;
});

async function enter() {
  const saved = memory.get('code');
  let problem = '';
  // ลองรหัสจากลิงก์ก่อน แล้วค่อยลองรหัสที่เครื่องนี้จำไว้ ถ้าไม่มีเลยก็ถามเปล่าๆ ว่าเว็บนี้ตั้งรหัสไว้หรือเปล่า
  for (const value of given || saved ? new Set([given, saved].filter(Boolean)) : ['']) {
    try {
      return await use(value);
    } catch (e) {
      if (e.code === 'nocode') return show('none');
      if (e.code !== 'locked' && e.code !== 'wait') throw e;
      if (e.code === 'wait') problem = e.message;
      else if (value === saved) problem = forgetCode();
      if (e.code === 'locked' && given) problem = 'รหัสในลิงก์นี้เลิกใช้แล้ว ใส่รหัสที่คุณตั้งไว้';
    }
  }
  show('ask');
  ask.say(problem);
  ask.focus();
}

async function start() {
  for (;;) {
    try {
      return await enter();
    } catch (e) {
      toast(e.message);
      await sleep(4000);
    }
  }
}
start();
