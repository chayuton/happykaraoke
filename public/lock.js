// หน้าใส่รหัสเปิดห้อง ขึ้นบนจอหลักเมื่อเว็บนี้ตั้งรหัสไว้และเครื่องนี้ยังไม่เคยใส่
// แขกที่สแกน QR Code ไม่เห็นหน้านี้

import { $, forgetCode, memory, secretForm } from './shared.js';
import { title } from './setup.js';

const ABOUT = {
  new: 'เปิดห้องบนเว็บนี้ต้องใช้รหัสจากเจ้าของเว็บ ใส่ครั้งเดียว <span class="nb">เครื่องนี้จะจำไว้</span>',
  closed: 'เจ้าของเว็บปิดให้คนอื่นใช้แล้ว คิวกับเพลย์ลิสต์ของห้องนี้ยังอยู่ครบ ใส่รหัสเปิดห้องเพื่อใช้ต่อ',
};

// job คืองานที่ต้องใช้รหัส ลองด้วยรหัสที่เครื่องนี้จำไว้ก่อน ถ้าไม่ผ่านค่อยถาม แล้วรอจนกว่าจะใส่ถูก
export async function withCode(root, job, why = 'new') {
  const saved = memory.get('code');
  let problem = '';
  try {
    return await job(saved);
  } catch (e) {
    if (e.code !== 'locked' && e.code !== 'wait') throw e;
    if (e.code === 'wait') problem = e.message;
    else if (saved) problem = forgetCode();
  }

  root.innerHTML = `
    <div>
      <h1>${title('ใส่รหัส', 'one')} ${title('แล้วร้องเลย', 'two')}</h1>
      <p class="about">${ABOUT[why]}</p>
      <div class="keyhost"></div>
    </div>
    <div class="how">
      <h2>ไม่มีรหัสก็ร้องได้</h2>
      <p><b>มาร้องกับเพื่อน</b><br>สแกน QR Code บนจอของเพื่อนด้วยมือถือ แล้วเพิ่มเพลงได้เลย <span class="nb">ไม่ต้องใช้รหัส</span></p>
      <p><b>ยืมใช้เว็บนี้</b><br>ขอให้เจ้าของเว็บเปิดให้ทุกคนใช้ชั่วคราว <span class="nb">แล้วกดลองอีกครั้ง</span></p>
      <div class="row"><button type="button" class="btn">ลองอีกครั้ง</button></div>
      <p><b>เปิดเองที่บ้าน</b><br>ติดตั้งแอปนี้บนคอมพิวเตอร์ของคุณได้ฟรี <a class="nb" href="https://github.com/chayuton/happykaraoke#readme" target="_blank" rel="noopener">ดูวิธีใน GitHub</a></p>
    </div>`;
  $('.how .btn', root).addEventListener('click', () => location.reload());

  const show = on => {
    root.hidden = !on;
    root.setAttribute('aria-label', on ? 'ใส่รหัสเปิดห้อง' : 'ติดตั้ง API');
    document.body.classList.toggle('setting', on);
  };
  return new Promise(done => {
    const form = secretForm($('.keyhost', root), {
      name: 'code',
      label: 'รหัสเปิดห้อง',
      show: 'แสดงรหัสที่พิมพ์',
      button: 'เปิดห้อง',
      busy: 'กำลังตรวจรหัส',
      empty: 'ใส่รหัสในช่องก่อน แล้วค่อยกดปุ่มนี้',
      async send(code) {
        const out = await job(code);
        memory.set('code', code);
        show(false);
        done(out);
      },
    });
    show(true);
    form.say(problem);
    form.focus();
  });
}
