// ช่องใส่ YouTube API Key ของห้อง เปิดใช้แล้วทุกคนในห้องพิมพ์ชื่อเพลงค้นหาได้
// Key ถูกส่งไปเก็บที่เซิร์ฟเวอร์เท่านั้น ไม่ส่งกลับมาที่หน้าจอใดอีก

import { $, esc, icon, paint, qrSvg, toast } from './shared.js';

const STATES = {
  none: ['ยังไม่ได้ใส่', 'ตอนนี้เพิ่มเพลงได้ด้วยการวางลิงก์เท่านั้น ใส่ Key แล้วทุกคนในห้องพิมพ์ชื่อเพลงค้นหาได้เลย'],
  room: ['เปิดใช้อยู่', 'ทุกคนในห้องนี้พิมพ์ชื่อเพลงค้นหาได้ รวมกันวันละ 100 ครั้ง คำที่ค้นซ้ำในวันเดียวกันไม่นับเพิ่ม'],
  site: ['เปิดใช้อยู่', 'ใช้ Key ที่ตั้งไว้ให้ทั้งเว็บ ถ้าอยากแยกโควตาให้ห้องนี้ วาง Key อีกอันได้'],
};

// phoneLink มีเฉพาะบนจอทีวี ใช้สร้าง QR Code ให้เจ้าของห้องไปวาง Key จากมือถือ
export function createKeyBox(section, { room, phoneLink }) {
  section.innerHTML = `
    <h2>YouTube API Key</h2>
    <p class="keystate"></p>
    <form data-form="key">
      <label class="field">วาง Key ที่นี่
        <input type="text" class="masked" name="ytKey" placeholder="ขึ้นต้นด้วย AIza" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="tick"><input type="checkbox" name="show"> แสดง Key ที่พิมพ์</label>
      <p class="problem keyerror" role="alert" hidden></p>
      <div class="row">
        <button class="btn main">ตรวจและเปิดใช้</button>
        <button type="button" class="btn" data-try hidden>${icon('search')} ลองค้นหาเพลง</button>
        <button type="button" class="btn" data-sure="dropKey" hidden>ลบ Key</button>
      </div>
    </form>
    ${phoneLink ? `<div class="fromphone">
      <button type="button" class="btn" data-qr>วาง Key จากมือถือแทน</button>
      <figure class="qr" data-private hidden><div class="code"></div><figcaption>สแกนด้วยมือถือของคุณ แล้ววาง Key ในหน้าที่เปิดขึ้นมา อย่าให้แขกสแกนอันนี้</figcaption></figure>
    </div>` : ''}
    <p class="fine roomnote"></p>
    <details class="list">
      <summary>วิธีขอ API Key ฟรี ${icon('down')}</summary>
      <ol class="steps" style="padding:4px 0 14px">
        <li><span>เปิด<a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">หน้าสร้างโปรเจกต์ของ Google</a> ตั้งชื่ออะไรก็ได้ แล้วกด Create</span></li>
        <li><span>เปิดหน้า <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">YouTube Data API v3</a> แล้วกด Enable</span></li>
        <li><span>เปิดหน้า <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a> กด Create credentials เลือก API key</span></li>
        <li>ช่อง API restrictions เลือก YouTube Data API v3 ช่อง Application restrictions เลือก None</li>
        <li>คัดลอก Key มาวางในช่องด้านบน</li>
      </ol>
    </details>`;

  const form = $('form', section);
  const input = $('[name=ytKey]', section);
  const save = $('.btn.main', section);
  const problem = $('.keyerror', section);
  const say = message => { problem.textContent = message; problem.hidden = !message; };

  room.watch(state => {
    if (!state.host) return;
    const [label, about] = STATES[state.keyFrom || 'none'];
    paint($('.keystate', section), `<span class="who" data-c="${state.hasKey ? 1 : 5}">${label}</span> ${about}`);
    $('[data-try]', section).hidden = !state.hasKey;
    $('[data-sure=dropKey]', section).hidden = state.keyFrom !== 'room';
    paint($('.roomnote', section), `Key ที่ใส่ตรงนี้ใช้กับห้อง <b>${esc(state.id)}</b> ถ้าเปิดจอหลักจากเครื่องอื่นจะเป็นอีกห้อง ต้องใส่ใหม่`);
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    // เผื่อคัดลอกมาทั้งบรรทัด หยิบเฉพาะตัว Key
    const key = input.value.match(/AIza[\w-]{30,}/)?.[0] || input.value.replace(/\s+/g, '');
    if (!key) { say('วาง Key ในช่องก่อน แล้วค่อยกดปุ่มนี้'); return input.focus(); }
    say('');
    save.disabled = true;
    save.textContent = 'กำลังตรวจกับ Google';
    try {
      await room.act('settings', { ytKey: key });
      form.reset();
      input.classList.add('masked');
      toast('เปิดใช้แล้ว พิมพ์ชื่อเพลงค้นหาได้เลย');
    } catch (err) {
      say(err.message);
    }
    save.disabled = false;
    save.textContent = 'ตรวจและเปิดใช้';
  });

  section.addEventListener('change', e => {
    if (e.target.name === 'show') input.classList.toggle('masked', !e.target.checked);
  });
  section.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if ('try' in button.dataset) section.dispatchEvent(new CustomEvent('findsong', { bubbles: true }));
    if ('qr' in button.dataset) {
      const figure = $('.fromphone .qr', section);
      figure.hidden = !figure.hidden;
      $('.code', figure).innerHTML = figure.hidden ? '' : qrSvg(phoneLink());
      button.textContent = figure.hidden ? 'วาง Key จากมือถือแทน' : 'ซ่อน QR Code';
    }
  });

  return {
    open() {
      section.scrollIntoView({ block: 'start' });
      input.focus({ preventScroll: true });
    },
  };
}
