// มือถือแขก: ใส่ชื่อ เลือกเพลงเข้าคิว ดูว่าอีกกี่เพลงถึงตัวเอง
// ถ้าเปิดด้วย QR Code ของเจ้าของห้อง จะมีหน้าจัดการเพิ่มขึ้นมา

import { $, Room, esc, icon, lyric, memory, paint, toast, width } from './shared.js';
import { createPicker } from './picker.js';
import { createPanel } from './panel.js';

const COLORS = ['ชมพู', 'เขียว', 'ส้ม', 'ม่วง', 'เขียวน้ำทะเล', 'แดง'];
const { body } = document;
const id = location.pathname.slice(1).toUpperCase();

// กุญแจเจ้าของห้องอยู่หลัง # จึงไม่ถูกส่งไปที่เซิร์ฟเวอร์ตอนเปิดหน้า
const hash = new URLSearchParams(location.hash.slice(1));
const given = hash.get('host');
const goKey = !!given && hash.get('go') === 'key'; // สแกนมาเพื่อวาง API Key โดยเฉพาะ
if (given) {
  memory.set(`host.${id}`, given);
  history.replaceState(null, '', location.pathname);
}

const room = new Room({ id, key: given || memory.get(`host.${id}`) });
let profile = memory.get('me');
let dismissed = 0;
let started = false;
let panel;
if (goKey && !profile) memory.set('me', profile = { name: 'เจ้าของห้อง', color: 5 });

// ---------- เข้าห้อง ----------

const draft = { name: profile?.name || '', color: profile?.color ?? Math.floor(Math.random() * 6) };

function preview(sweep) {
  const lines = [$('#try-one'), $('#try-two')];
  $('.pair').dataset.c = draft.color;
  if (sweep) {
    for (const line of lines) { line.style.setProperty('--t', '0s'); line.style.setProperty('--p', 0); }
    lines[0].getBoundingClientRect(); // เริ่มปาดสีใหม่จากต้นบรรทัด
    lines[0].style.setProperty('--t', '.9s');
    lines[1].style.setProperty('--t', '.9s');
  }
  const name = draft.name.trim() || 'ชื่อคุณ';
  $('.pair').style.setProperty('--n', width(name));
  lyric(lines[0], name, 1);
  setTimeout(() => lyric(lines[1], 'ขึ้นร้องได้เลย', 1), sweep ? 700 : 0);
}

function showEntry() {
  body.dataset.view = 'entry';
  $('#name').value = draft.name;
  $('.colors').innerHTML = COLORS.map((name, i) =>
    `<input type="radio" name="color" value="${i}" data-c="${i}" aria-label="${name}" ${i === draft.color ? 'checked' : ''}>`).join('');
  lyric($('#try-two'), 'ขึ้นร้องได้เลย', 0);
  preview(true);
}

$('#entry').addEventListener('input', e => {
  if (e.target.id === 'name') { draft.name = e.target.value; preview(false); }
  if (e.target.name === 'color') { draft.color = Number(e.target.value); preview(true); }
});
$('#entry').addEventListener('submit', e => {
  e.preventDefault();
  draft.name = draft.name.trim();
  if (!draft.name) {
    toast('ใส่ชื่อก่อน เพื่อให้รู้ว่าถึงคิวใคร');
    return $('#name').focus();
  }
  profile = { ...draft };
  memory.set('me', profile);
  $('#name').blur();
  showRoom();
});

function showRoom() {
  if (!started) {
    started = true;
    createPicker($('#picker'), { room, singer: () => profile });
    room.watch(draw);
  }
  $('#whoami').dataset.c = profile.color;
  $('#whoami').textContent = profile.name;
  showTab('pick');
  draw(room.state);
}

// ---------- วาดหน้าจอ ----------

function showTab(name) {
  body.dataset.view = name;
  for (const tab of document.querySelectorAll('#tabs button')) tab.setAttribute('aria-pressed', tab.dataset.tab === name);
  if (name === 'manage' && !panel) panel = createPanel($('#panel'), { room, singer: () => profile });
  if (name === 'manage') room.refresh().catch(() => {}); // ขอจำนวนที่ค้นไปล่าสุด
  scrollTo(0, 0);
}

const label = song => `<span class="who" data-c="${song.color}">${esc(song.by)}</span>`;

function draw(state) {
  if (!state || !profile) return;
  const { now, queue, host, settings, play } = state;
  $('#code').textContent = state.id;
  $('#count').textContent = queue.length || '';
  $('[data-tab=manage]').hidden = !host;
  if (!host && body.dataset.view === 'manage') showTab('pick');
  drawTop(now, queue[0]);

  const canSkip = now && (host || settings.guestSkip || now.mine);
  paint($('#onstage'), now ? `<div><div><small>กำลังร้อง</small><p>${label(now)}</p><b>${esc(now.title)}</b></div>
    ${canSkip ? `<button class="btn" data-do="skip" data-k="skip">${icon('skip')} ข้าม</button>` : ''}</div>` : '');
  paint($('#queue'), queue.map((song, i) => {
    const minutes = room.minutesTo(i);
    return `<li class="${song.mine ? 'mine' : ''}"><span class="n">${i + 1}</span>
      <div><div class="by">${label(song)}${minutes ? `<small>อีกประมาณ ${minutes} นาที</small>` : ''}</div><p>${esc(song.title)}</p></div>
      <span class="tools">${host && i ? `<button class="btn icon" data-top="${song.qid}" data-k="top-${song.qid}" aria-label="ให้เป็นคิวถัดไป">${icon('top')}</button>` : ''}
      ${host || song.mine ? `<button class="btn icon" data-drop="${song.qid}" data-k="drop-${song.qid}" aria-label="ลบ ${esc(song.title)}">${icon('trash')}</button>` : ''}</span></li>`;
  }).join('') || `<li class="empty">${now ? 'ยังไม่มีเพลงต่อไป' : 'ยังไม่มีเพลงในคิว'} แตะเลือกเพลงเพื่อเพิ่มเพลงแรกของคุณ</li>`);

  const notes = [];
  if (now?.mine) notes.push(`<div data-c="${now.color}">ถึงคิวคุณแล้ว ขึ้นร้องได้เลย</div>`);
  else if (queue[0]?.mine) notes.push(`<div data-c="${queue[0].color}">คิวต่อไปเป็นของคุณ เตรียมตัวได้เลย</div>`);
  if (state.notice && state.notice.at > dismissed) {
    notes.push(`<div><span>เปิด “${esc(state.notice.title)}” ไม่ได้ เจ้าของวิดีโออาจไม่ให้เปิดนอก YouTube ลองเลือกเวอร์ชันอื่น</span><button class="btn" data-seen="${state.notice.at}">ปิด</button></div>`);
  }
  paint($('#notice'), notes.join(''));

  const paused = play?.paused;
  paint($('[data-do=toggle]'), `${icon(paused ? 'play' : 'pause')}${paused ? 'เล่นต่อ' : 'หยุด'}`);
  for (const button of $('#remote').children) button.disabled = !now;
}

function drawTop(now, next) {
  $('#live').firstElementChild.dataset.c = now?.color ?? 0;
  $('#now-who').hidden = !now;
  if (now) $('#now-who').textContent = now.by;
  lyric($('#now-title'), now ? now.title : 'เวทีว่างอยู่', now?.dur ? room.position() / now.dur : 0);
  $('#next-who').hidden = !next;
  if (next) { $('#next-who').textContent = next.by; $('#next-who').dataset.c = next.color; }
  lyric($('#next-title'), next ? next.title : now ? 'คิวต่อไปยังว่าง' : 'เลือกเพลงแรกได้เลย');
}
setInterval(() => {
  if (!document.hidden && room.state?.now?.dur) lyric($('#now-title'), room.state.now.title, room.position() / room.state.now.dur);
}, 1000);

// ---------- ปุ่มต่างๆ ----------

function openKey() {
  showTab('manage');
  requestAnimationFrame(panel.openKey);
}
document.addEventListener('setkey', openKey);
document.addEventListener('findsong', () => showTab('pick'));

const send = (what, data) => room.act(what, data).catch(e => toast(e.message));
const actions = {
  skip: () => send('next', { qid: room.state.now?.qid }),
  restart: () => send('command', { what: 'restart' }),
  toggle: () => send('command', { what: room.state.play?.paused ? 'play' : 'pause' }),
};
document.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const { tab, top, drop, seen } = button.dataset;
  if (button.id === 'whoami') showEntry();
  if (tab) showTab(tab);
  if (top) send('top', { qid: top });
  if (drop) send('remove', { qid: drop });
  if (seen) { dismissed = Number(seen); draw(room.state); }
  actions[button.dataset.do]?.();
});

// ---------- เริ่มทำงาน ----------

room.follow({
  restWhenHidden: true,
  onLink: ok => toast(ok ? 'กลับมาเชื่อมต่อแล้ว'
    : `การเชื่อมต่อหลุด กำลังต่อใหม่${location.protocol === 'http:' ? ' เช็กว่ามือถือต่อ Wi-Fi เดียวกับจอ' : ''}`),
  onGone: () => { body.dataset.view = 'gone'; },
});
if (profile) showRoom(); else showEntry();
if (goKey) room.refresh().then(openKey).catch(e => toast(e.message));
