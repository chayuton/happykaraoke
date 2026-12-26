// ติดตั้ง YouTube API Key: ฟอร์มวาง Key ขั้นตอนขอ Key และส่วน Key ในหน้าจัดการ
// Key ถูกส่งไปเก็บที่เซิร์ฟเวอร์ หลังจากนั้นหน้าจอเจ้าของห้องเห็นแค่ 4 ตัวท้าย

import { $, esc, icon, paint, qrSvg, toast } from './shared.js';

const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;

export const KEY_STEPS = `
  <ol class="steps">
    <li><span>เปิด${link('https://console.cloud.google.com/projectcreate', 'หน้าสร้างโปรเจกต์')}ด้วยบัญชี Google ของคุณ ตั้งชื่ออะไรก็ได้ แล้วกด Create</span></li>
    <li><span>เปิดหน้า ${link('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3')} แล้วกด Enable</span></li>
    <li><span>เปิดหน้า ${link('https://console.cloud.google.com/apis/credentials', 'Credentials')} กด Create credentials เลือก API key</span></li>
    <li><span>ช่อง API restrictions เลือก YouTube Data API v3 ช่อง Application restrictions เลือก None</span></li>
    <li><span>คัดลอก Key แล้วกลับมาวางในหน้านี้</span></li>
  </ol>`;

export const QUOTA_NOTE = 'โควตานับตามโปรเจกต์ Google สร้าง Key เพิ่มในโปรเจกต์เดิมไม่ได้โควตาเพิ่ม และ YouTube ไม่ให้สร้างหลายโปรเจกต์เพื่อเพิ่มโควตา';

// phoneLink มีเฉพาะบนจอทีวี ใช้สร้าง QR Code ให้เจ้าของห้องไปวาง Key จากมือถือ
export function createKeyForm(root, { room, phoneLink, onDone }) {
  root.innerHTML = `
    <form class="keyform">
      <label class="field">วาง API Key ที่นี่
        <input type="text" class="masked" name="ytKey" placeholder="มักขึ้นต้นด้วย AIza" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="tick"><input type="checkbox" name="show"> แสดง Key ที่พิมพ์</label>
      <p class="problem" role="alert" hidden></p>
      <div class="row">
        <button class="btn main">ตรวจและติดตั้ง</button>
        ${phoneLink ? '<button type="button" class="btn fromphone" data-qr>วาง Key จากมือถือแทน</button>' : ''}
      </div>
      ${phoneLink ? `<figure class="qr fromphone" data-private hidden><div class="code"></div>
        <figcaption>สแกนด้วยมือถือของคุณ แล้ววาง Key ในหน้าที่เปิดขึ้นมา อย่าให้แขกสแกนอันนี้</figcaption></figure>` : ''}
    </form>`;

  const form = $('form', root);
  const input = $('[name=ytKey]', form);
  const save = $('.btn.main', form);
  const problem = $('.problem', form);
  const figure = $('.qr', form);
  const say = message => { problem.textContent = message; problem.hidden = !message; };

  function showQr(on) {
    if (!figure) return;
    figure.hidden = !on;
    $('.code', figure).innerHTML = on ? qrSvg(phoneLink()) : '';
    if (on) figure.scrollIntoView({ block: 'nearest' }); // จอเตี้ยอาจตัด QR Code ขาด
    $('[data-qr]', form).textContent = on ? 'ซ่อน QR Code' : 'วาง Key จากมือถือแทน';
  }

  function reset() {
    form.reset();
    input.classList.add('masked');
    say('');
    showQr(false);
  }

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
      reset();
      toast('ติดตั้งแล้ว พิมพ์ชื่อเพลงค้นหาได้เลย');
      onDone?.();
    } catch (err) {
      say(err.message);
    }
    save.disabled = false;
    save.textContent = 'ตรวจและติดตั้ง';
  });
  input.addEventListener('input', () => say(''));
  $('[name=show]', form).addEventListener('change', e => input.classList.toggle('masked', !e.target.checked));
  $('[data-qr]', form)?.addEventListener('click', () => showQr(figure.hidden));

  return { reset, focus: () => input.focus({ preventScroll: true }) };
}

// ส่วน Key ในหน้าจัดการ: ติดตั้งแล้วเห็นสถานะกับจำนวนที่ใช้ กด "เปลี่ยน Key" ถึงจะเห็นฟอร์ม
export function createKeyBox(section, { room, phoneLink, onTv }) {
  section.innerHTML = `
    <h2>API ของ${onTv ? 'เครื่องนี้' : 'ห้องนี้'}</h2>
    <div class="keystate"></div>
    <div class="row">
      <button type="button" class="btn" data-try>${icon('search')} ลองค้นหาเพลง</button>
      <button type="button" class="btn" data-change>เปลี่ยน Key</button>
      <button type="button" class="btn" data-sure="dropKey">ลบ Key</button>
    </div>
    <div class="keyedit">
      <div class="keyhost"></div>
      <details class="list">
        <summary>วิธีขอ API Key ฟรี ${icon('down')}</summary>
        <div style="padding:4px 0 14px">${KEY_STEPS}<p class="fine" style="margin-top:12px">${QUOTA_NOTE}</p></div>
      </details>
    </div>`;

  let editing = false;
  const form = createKeyForm($('.keyhost', section), { room, phoneLink, onDone: () => edit(false) });
  const change = $('[data-change]', section);

  function about({ keyFrom, keyEnd, used }) {
    if (keyFrom === 'room') {
      return `<p>Key ที่ลงท้ายด้วย <b>${esc(keyEnd)}</b><br>วันนี้ค้นหาไปราว ${used} จาก 100 ครั้ง คำที่เพิ่งค้นไปไม่นับซ้ำ โควตาใหม่มาราวบ่าย 2-3 โมง</p>`;
    }
    if (keyFrom === 'site') return '<p>ใช้ Key ที่ตั้งไว้ให้ทั้งเว็บ ถ้าอยากแยกโควตาให้เครื่องนี้ ติดตั้ง Key ของคุณเองได้</p>';
    return '<p>ตอนนี้เพิ่มเพลงได้ด้วยการวางลิงก์เท่านั้น ติดตั้งแล้วทุกคนในห้องพิมพ์ชื่อเพลงค้นหาได้เลย</p>';
  }

  function draw(state) {
    if (!state?.host) return;
    paint($('.keystate', section), `<span class="who" data-c="${state.hasKey ? 1 : 5}">${state.hasKey ? 'ติดตั้งแล้ว' : 'ยังไม่ได้ติดตั้ง'}</span>${about(state)}`);
    $('[data-try]', section).hidden = !state.hasKey;
    $('[data-sure=dropKey]', section).hidden = state.keyFrom !== 'room';
    change.hidden = !state.hasKey;
    change.textContent = editing ? 'ยกเลิก' : state.keyFrom === 'site' ? 'ใช้ Key ของคุณเอง' : 'เปลี่ยน Key';
    $('.keyedit', section).hidden = state.hasKey && !editing;
  }

  function edit(on) {
    editing = on;
    if (!on) form.reset();
    draw(room.state);
  }

  change.addEventListener('click', () => { edit(!editing); if (editing) form.focus(); });
  $('[data-try]', section).addEventListener('click', () => {
    section.dispatchEvent(new CustomEvent('findsong', { bubbles: true }));
  });
  room.watch(draw);

  return {
    open() {
      edit(true);
      section.scrollIntoView({ block: 'start' });
      form.focus();
    },
  };
}
