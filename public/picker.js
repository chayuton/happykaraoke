// ส่วนเลือกเพลง ใช้ทั้งบนมือถือแขกและแท็บเพิ่มเพลงบนจอทีวี

import { $, clock, esc, icon, memory, paint, thumb, toast } from './shared.js';

const GENRES = ['ลูกทุ่ง', 'สตริงยุค 90', 'เพื่อชีวิต', 'อีสาน', 'ลูกกรุง', 'เพลงคู่', 'เพลงสากล'];
const isLink = text => /(youtube\.com|youtu\.be)\//i.test(text);

const row = song => `
  <li class="song">
    <img src="${thumb(esc(song.vid))}" alt="" loading="lazy">
    <div><b>${esc(song.title)}</b><small>${song.dur ? `${clock(song.dur)}&ensp;` : ''}${esc(song.channel)}</small></div>
    <button class="add" data-add="${esc(song.vid)}" data-k="add-${esc(song.vid)}" aria-label="เพิ่ม ${esc(song.title)}"><span>เพิ่ม</span></button>
  </li>`;
const rows = songs => `<ul>${songs.map(row).join('')}</ul>`;

export function createPicker(root, { room, singer }) {
  let q = '';
  let karaoke = memory.get('karaokeMode') !== false; // เปิดไว้ก่อน แต่ละเครื่องจำค่าของตัวเอง
  let found = null; // { loading } | { songs, link } | { error, code }
  let ticket = 0;
  const open = new Set();

  root.innerHTML = `
    <form class="finder" role="search">
      <input type="search" name="q" placeholder="ชื่อเพลง หรือวางลิงก์ YouTube" aria-label="ชื่อเพลง ศิลปิน หรือลิงก์ YouTube" autocomplete="off" enterkeyhint="search">
      <button class="btn main" aria-label="ค้นหา">${icon('search')}</button>
    </form>
    <label class="switch mode"><span>โหมดคาราโอเกะ</span><input type="checkbox" name="karaoke" ${karaoke ? 'checked' : ''}><small></small></label>
    <div class="picks"></div>`;
  const input = $('[name=q]', root);
  const picks = $('.picks', root);

  function inRoom(text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const seen = new Set();
    return [...room.book.lists.flatMap(list => list.songs), ...room.state.history].filter(song => {
      const name = `${song.title} ${song.channel}`.toLowerCase();
      return words.every(word => name.includes(word)) && !seen.has(song.vid) && seen.add(song.vid);
    }).slice(0, 30);
  }

  function byLink(text) {
    const words = karaoke ? `${text} คาราโอเกะ`.trim() : text;
    const find = words ? `https://www.youtube.com/results?search_query=${encodeURIComponent(words)}` : 'https://www.youtube.com/';
    const invite = room.state.host && !room.state.hasKey ? `
      <section class="problem">
        <p style="margin-bottom:10px">อยากพิมพ์ชื่อเพลงแล้วค้นหาได้เลย ติดตั้ง API ครั้งเดียว ใช้ได้ทั้งห้อง</p>
        <button class="btn main" data-setkey>${icon('key')} ติดตั้ง API</button>
      </section>` : '';
    return `${invite}
      <section>
        <h2>เพิ่มเพลงด้วยลิงก์ YouTube</h2>
        <ol class="steps">
          <li>เปิด YouTube ${karaoke ? 'หาเพลงที่มีคำว่าคาราโอเกะ' : 'หาเพลงที่อยากร้อง'}</li>
          <li>กด แชร์ แล้วเลือก คัดลอกลิงก์</li>
          <li>กลับมาวางลิงก์ในช่องด้านบน</li>
        </ol>
        <p style="margin-top:14px"><a class="btn main" target="_blank" rel="noopener" href="${esc(find)}">${text ? `หา “${esc(text)}” ใน YouTube` : 'เปิด YouTube'} ${icon('out')}</a></p>
      </section>`;
  }

  function home() {
    const { lists } = room.book;
    const { history, hasKey } = room.state;
    const book = lists.map(list => `
      <details class="list" data-list="${esc(list.id)}" ${open.has(list.id) ? 'open' : ''}>
        <summary data-k="list-${esc(list.id)}"><span>${esc(list.name)} <small>${list.songs.length} เพลง</small></span>${icon('down')}</summary>
        ${open.has(list.id) ? rows(list.songs) : ''}
      </details>`).join('');
    return [
      hasKey ? `<section><p class="small" style="margin-bottom:12px">พิมพ์ชื่อเพลงหรือศิลปิน หรือเริ่มจากแนวเพลง</p>
        <div class="chips">${GENRES.map(name => `<button class="chip" data-q="${name}">${name}</button>`).join('')}</div></section>` : byLink(''),
      lists.length ? `<section><h2>เพลย์ลิสต์ของห้อง</h2>${book}</section>` : '',
      history.length ? `<section><h2>เคยเปิดในห้องนี้</h2>${rows(history)}</section>` : '',
    ].join('');
  }

  function results() {
    if (found?.link) return `<section><h2>เพลงจากลิงก์</h2>${rows(found.songs)}</section>`;
    const mine = isLink(q) ? [] : inRoom(q);
    const parts = [mine.length ? `<section><h2>มีในห้องนี้แล้ว</h2>${rows(mine)}</section>` : ''];
    if (found?.loading) parts.push('<p role="status">กำลังค้นหาใน YouTube</p>');
    if (found?.error) {
      parts.push(`<p class="problem" role="alert">${esc(found.error)}</p>`);
      if (found.code === 'quota') parts.push(byLink(q));
    }
    if (found?.songs) {
      const list = found.songs.length ? rows(found.songs)
        : `<p class="problem">ไม่พบเพลงนี้ ลองเพิ่มชื่อศิลปิน${karaoke ? ' หรือปิดโหมดคาราโอเกะ' : ''}</p>`;
      parts.push(`<section><h2>ผลจาก YouTube</h2>${list}</section>`);
    }
    if (!found) {
      parts.push(room.state.hasKey
        ? `<button class="btn main" data-search>${icon('search')} ค้นหา “${esc(q)}” ใน YouTube</button>` : byLink(q));
    }
    return parts.join('');
  }

  function draw() {
    if (!room.state) return;
    paint(picks, q ? results() : home());
    mark();
  }

  // ปุ่มเพิ่มบอกลำดับคิวของเราแบบสดๆ
  function mark() {
    root.dataset.c = singer().color;
    const { now, queue } = room.state;
    for (const button of root.querySelectorAll('[data-add]')) {
      if (button.disabled) continue;
      const at = queue.findIndex(song => song.mine && song.vid === button.dataset.add);
      const live = now?.mine && now.vid === button.dataset.add;
      button.classList.toggle('in', live || at >= 0);
      button.firstElementChild.textContent = live ? 'บนจอ' : at >= 0 ? `คิวที่ ${at + 1}` : 'เพิ่ม';
    }
  }

  async function find(text) {
    const turn = ++ticket;
    const link = isLink(text);
    if (!link && !room.state.hasKey) { found = null; return draw(); }
    found = { loading: true };
    draw();
    let answer;
    try {
      const { songs } = await room.get(link
        ? `/video?url=${encodeURIComponent(text)}`
        : `/search?q=${encodeURIComponent(text)}${karaoke ? '' : '&all=1'}`);
      answer = { songs, link };
    } catch (e) {
      answer = { error: e.message, code: e.code };
    }
    if (turn !== ticket) return;
    found = answer;
    draw();
  }

  async function add(button) {
    const vid = button.dataset.add;
    if (button.classList.contains('in')) return toast('เพลงนี้อยู่ในคิวแล้ว ลบได้ที่หน้าคิว');
    button.disabled = true;
    button.classList.add('in');
    try {
      await room.act('add', { vid, ...singer() });
      const at = room.state.queue.findIndex(song => song.mine && song.vid === vid);
      const minutes = at >= 0 ? room.minutesTo(at) : null;
      toast(at < 0 ? 'ขึ้นจอแล้ว ร้องได้เลย' : `เพิ่มแล้ว เป็นคิวที่ ${at + 1}${minutes ? ` อีกประมาณ ${minutes} นาที` : ''}`);
    } catch (e) {
      toast(e.message);
    }
    button.disabled = false;
    mark();
  }

  input.addEventListener('input', () => {
    q = input.value.trim();
    found = null;
    ticket++;
    if (isLink(q)) find(q); else draw();
  });
  $('form', root).addEventListener('submit', e => {
    e.preventDefault();
    if (!q) return input.focus();
    input.blur();
    find(q);
  });
  root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.add) return add(button);
    if (button.dataset.q) { q = input.value = button.dataset.q; find(q); }
    if ('search' in button.dataset) find(q);
    if ('setkey' in button.dataset) root.dispatchEvent(new CustomEvent('setkey', { bubbles: true }));
  });
  const mode = $('[name=karaoke]', root);
  const explain = () => {
    $('.mode small', root).textContent = karaoke
      ? 'เติมคำว่าคาราโอเกะให้ตอนค้นหา' : 'ค้นตามที่พิมพ์ จะเจอคลิปที่มีเสียงร้องด้วย';
  };
  mode.addEventListener('change', () => {
    karaoke = mode.checked;
    memory.set('karaokeMode', karaoke);
    explain();
    if (found && !isLink(q)) find(q); else draw(); // มีผลค้นหาอยู่แล้ว ให้ค้นใหม่ตามโหมดที่เลือก
  });
  explain();
  picks.addEventListener('toggle', e => {
    const { list } = e.target.dataset;
    if (!list || e.target.open === open.has(list)) return;
    if (e.target.open) open.add(list); else open.delete(list);
    draw();
  }, true);

  room.watch(draw);
  return { draw, focus: () => input.focus() };
}
