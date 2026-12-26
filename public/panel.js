// หน้าจัดการของเจ้าของห้อง ใช้ทั้งบนจอทีวีและมือถือเจ้าของห้อง

import { $, esc, icon, paint, toast } from './shared.js';
import { createKeyBox } from './keybox.js';

export function createPanel(root, { room, singer, phoneLink, onTv = false, extra = '' }) {
  root.classList.add('manage');
  root.innerHTML = `
    <section data-part="key"></section>
    <section>
      <h2>เพลย์ลิสต์ที่บันทึกไว้</h2>
      <ul class="saved"></ul>
      <form data-form="save" style="grid-template-columns:1fr">
        <label class="field">ชื่อเพลย์ลิสต์
          <input type="text" name="name" maxlength="60" placeholder="เช่น ลูกทุ่งคืนวันศุกร์" autocomplete="off"></label>
        <div class="row">
          <button class="btn main" value="queue">บันทึกคิวตอนนี้</button>
          <button class="btn" value="history">บันทึกเพลงที่ร้องไปแล้ว</button>
        </div>
      </form>
      <form data-form="import">
        <label class="field">นำเข้าเพลย์ลิสต์จาก YouTube
          <input type="text" name="url" placeholder="วางลิงก์เพลย์ลิสต์" autocomplete="off" inputmode="url"></label>
        <button class="btn">นำเข้า</button>
      </form>
    </section>
    <section>
      <h2>การเล่นเพลง</h2>
      <div>
        <label class="switch"><span>สลับคิวให้ทุกคนได้ร้อง</span><input type="checkbox" name="fair"><small>คนที่เพิ่มหลายเพลงจะไม่ได้ร้องติดกัน</small></label>
        <label class="switch"><span>ให้แขกกดข้ามเพลงได้</span><input type="checkbox" name="guestSkip"><small>ปกติแขกข้ามได้เฉพาะเพลงของตัวเอง</small></label>
      </div>
      <label class="field">พักระหว่างเพลง
        <select name="gap"><option value="0">ไม่พัก</option><option value="5">5 วินาที</option><option value="10">10 วินาที</option><option value="20">20 วินาที</option></select></label>
    </section>
    ${extra}
    <section data-part="gate" hidden>
      <h2>ใครเปิดห้องบนเว็บนี้ได้</h2>
      <p class="borrowed">ห้องนี้เปิดโดยไม่ได้ใส่รหัส ใช้ได้จนกว่าเจ้าของเว็บจะปิด</p>
      <p>เจ้าของเว็บเปลี่ยนรหัสเปิดห้อง หรือเปิดให้ทุกคนใช้ชั่วคราวได้</p>
      <div class="row"><a class="btn" href="/owner" target="_blank" rel="noopener">ตั้งค่ารหัสเปิดห้อง ${icon('out')}</a></div>
    </section>
    <section>
      <h2>ห้องนี้</h2>
      <div class="row">
        <button class="btn" data-sure="clear">ล้างคิวทั้งหมด</button>
        ${onTv ? '<button class="btn" data-sure="rotate">เปลี่ยนรหัสห้อง</button>' : ''}
      </div>
      ${onTv ? '<p class="fine">เปลี่ยนรหัสห้องแล้ว QR Code เก่าจะใช้ไม่ได้ ทุกคนต้องสแกนใหม่ ส่วนเพลงและเพลย์ลิสต์ยังอยู่ครบ</p>' : ''}
      <p class="fine">แอปนี้ใช้ YouTube API Services ตาม<a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">ข้อกำหนดของ YouTube</a> และ<a href="https://policies.google.com/privacy" target="_blank" rel="noopener">นโยบายความเป็นส่วนตัวของ Google</a></p>
    </section>`;

  const saved = $('.saved', root);
  const keyBox = createKeyBox($('[data-part=key]', root), { room, phoneLink, onTv });

  function draw(state) {
    if (!state.host) return;
    paint(saved, room.book.lists.map(({ id, name, songs }) => `
      <li><div><b>${esc(name)}</b><small>${songs.length} เพลง</small></div>
        <button class="btn" data-play="${esc(id)}" data-k="play-${esc(id)}">เพิ่มเข้าคิว</button>
        <button class="btn icon" data-sure="dropList" data-id="${esc(id)}" data-k="drop-${esc(id)}" aria-label="ลบเพลย์ลิสต์ ${esc(name)}">${icon('trash')}</button></li>`).join('')
      || '<li style="border:0;display:block" class="small">ยังไม่มี ตั้งชื่อด้านล่างเพื่อบันทึกคิวตอนนี้เก็บไว้เปิดครั้งหน้า</li>');
    for (const name of ['fair', 'guestSkip']) root.querySelector(`[name=${name}]`).checked = state.settings[name];
    $('[name=gap]', root).value = state.settings.gap;
    $('[data-part=gate]', root).hidden = !state.coded;
    $('.borrowed', root).hidden = !state.borrowed;
  }

  async function run(button, work) {
    button.disabled = true;
    try {
      const message = await work();
      if (message) toast(message);
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    } finally {
      button.disabled = false;
    }
  }

  const forms = {
    save: (form, from) => async () => {
      const { name, added } = await room.act('saveList', { name: form.name.value, from });
      return added ? `บันทึก ${added} เพลงลง “${name}” แล้ว` : `ทุกเพลงอยู่ใน “${name}” แล้ว`;
    },
    import: form => async () => {
      const { name, added } = await room.act('importList', { url: form.url.value });
      return `นำเข้า “${name}” ${added} เพลงแล้ว`;
    },
  };

  root.addEventListener('submit', async e => {
    const form = e.target;
    if (!forms[form.dataset.form]) return; // ฟอร์ม Key ดูแลตัวเองใน keybox.js
    e.preventDefault();
    const button = e.submitter || $('button', form);
    // form.name เป็นชื่อฟอร์มอยู่แล้ว จึงอ่านช่องกรอกผ่าน elements
    const fields = form.elements;
    const work = forms[form.dataset.form](
      { name: fields.namedItem('name'), url: fields.namedItem('url') }, button.value || 'queue');
    if (await run(button, work)) form.reset();
  });

  root.addEventListener('change', e => {
    const { name, checked, value } = e.target;
    if (name === 'fair' || name === 'guestSkip') run(e.target, () => room.act('settings', { [name]: checked }));
    if (name === 'gap') run(e.target, () => room.act('settings', { gap: Number(value) }));
  });

  // ปุ่มที่ย้อนกลับไม่ได้ ต้องแตะสองครั้ง
  const really = {
    clear: async () => { await room.act('clear'); return 'ล้างคิวแล้ว'; },
    dropKey: async () => { await room.act('settings', { ytKey: '' }); return 'ลบ Key แล้ว'; },
    dropList: async button => { await room.act('dropList', { id: button.dataset.id }); return 'ลบเพลย์ลิสต์แล้ว'; },
    rotate: async () => {
      const next = await room.act('rotate');
      room.moveTo(next);
      root.dispatchEvent(new CustomEvent('moved', { detail: next, bubbles: true }));
      return `รหัสห้องใหม่คือ ${next.id}`;
    },
  };
  root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.play) {
      run(button, async () => `เพิ่ม ${await room.act('addList', { id: button.dataset.play, ...singer() })} เพลงเข้าคิวแล้ว`);
    }
    if (button.dataset.sure) {
      if (button.dataset.armed) return run(button, () => really[button.dataset.sure](button));
      const label = button.innerHTML;
      button.dataset.armed = '1';
      button.textContent = button.classList.contains('icon') ? 'ลบ?' : 'แตะอีกครั้งเพื่อยืนยัน';
      setTimeout(() => { delete button.dataset.armed; button.innerHTML = label; }, 3000);
    }
  });

  room.watch(draw);
  return { openKey: keyBox.open };
}
