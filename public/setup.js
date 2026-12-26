// หน้า "ติดตั้ง API" ขึ้นบนจอหลักเมื่อเครื่องนี้ยังไม่มี Key แขกที่สแกน QR Code ไม่เห็นหน้านี้

import { $ } from './shared.js';
import { KEY_STEPS, QUOTA_NOTE, createKeyForm } from './keybox.js';

export const title = (text, line) => `<span class="lyric ${line}" data-text="${text}">${text}</span>`;

export function createSetup(root, { room, online, phoneLink, onSkip }) {
  root.innerHTML = `
    <div>
      <h1>${title('ติดตั้ง API', 'one')} ${title('แล้วร้องเลย', 'two')}</h1>
      <p class="about">เครื่องนี้ค้นหาเพลงด้วย API Key ของคุณเอง ฟรีวันละ 100 ครั้ง ไม่ต้องแบ่งโควตากับใคร ติดตั้งครั้งเดียว เปิดครั้งหน้าใช้ได้เลย</p>
      <div class="keyhost"></div>
      <div class="skip"><button type="button" class="btn">ข้ามไปก่อน</button>
        <span class="small">เพิ่มเพลงด้วยการวางลิงก์ YouTube ได้ แต่พิมพ์ชื่อเพลงค้นหาไม่ได้</span></div>
    </div>
    <div class="how">
      <h2>ยังไม่มี Key ขอฟรีได้จาก Google</h2>
      ${KEY_STEPS}
      <p class="fine">${QUOTA_NOTE}</p>
      <p class="fine">${online ? 'Key เก็บไว้ในที่เก็บส่วนตัวของเว็บนี้ ผู้ดูแลเว็บเปิดดูได้' : 'Key เก็บไว้ในคอมพิวเตอร์ที่เปิดแอปนี้'} ใช้ค้นหาเพลงให้ห้องนี้ห้องเดียว ลบได้ทุกเมื่อที่หน้าจัดการ แอปนี้ใช้ YouTube API Services ตาม<a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">ข้อกำหนดของ YouTube</a> และ<a href="https://policies.google.com/privacy" target="_blank" rel="noopener">นโยบายความเป็นส่วนตัวของ Google</a></p>
    </div>`;

  const form = createKeyForm($('.keyhost', root), { room, phoneLink });

  function show(on) {
    if (root.hidden === !on) return;
    root.hidden = !on;
    document.body.classList.toggle('setting', on);
    if (!on) form.reset();
  }
  $('.skip .btn', root).addEventListener('click', () => { onSkip(); show(false); });

  return { open: () => show(true), close: () => show(false) };
}
