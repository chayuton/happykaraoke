// จอหลัก: เล่นวิดีโอ YouTube ตามคิว แสดง QR Code และนับถอยหลังให้คนร้องเตรียมตัว
//
// data-phase บน <body> บอกว่าจออยู่ช่วงไหน
//   idle    ยังไม่มีเพลง แสดง QR Code ใหญ่
//   ready   พักก่อนเพลงถัดไป แสดงชื่อคนร้อง
//   playing กำลังเล่นวิดีโอ

import {
  $, Room, clock, colorOf, esc, getInfo, icon, isOver, lyric, memory, openRoom, paint, qrSvg, sleep, toast, width,
} from './shared.js';
import { createPicker } from './picker.js';
import { createPanel } from './panel.js';
import { createSetup } from './setup.js';
import { withCode } from './lock.js';

const { body } = document;
const stacked = matchMedia('(orientation: portrait), (max-width: 600px) and (min-height: 401px)'); // ตรงกับใน tv.css
const touch = matchMedia('(pointer: coarse)');
let room;
let shown = null; // qid ของเพลงที่จอกำลังแสดงอยู่
let player = null;
let wanted = null; // วิดีโอที่ต้องเล่นตอนนี้
let begun = false; // วิดีโอนี้เริ่มเล่นไปแล้วหรือยัง
let clicked = false;
let failures = 0; // เปิดไม่ได้ติดกันกี่เพลง
let lastCommand = null;
let countdown;
let settle;
let lastNews = Date.now(); // ครั้งล่าสุดที่มีความเคลื่อนไหว
let lastVersion = 0;
let over = false; // ห้องนี้ใช้ต่อไม่ได้แล้ว รอเพลงบนจอจบก่อนค่อยโหลดหน้าใหม่

// ---------- YouTube ----------

const youtube = new Promise((done, fail) => {
  window.onYouTubeIframeAPIReady = done;
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.onerror = () => fail(new Error('โหลดเครื่องเล่นของ YouTube ไม่ได้ เช็กอินเทอร์เน็ตแล้วโหลดหน้านี้ใหม่'));
  document.head.append(script);
});
youtube.catch(() => {}); // แจ้งตอนจะเล่นเพลงจริง

const REASONS = {
  2: 'ลิงก์วิดีโอไม่ถูกต้อง',
  5: 'เบราว์เซอร์นี้เล่นวิดีโอนี้ไม่ได้',
  100: 'วิดีโอถูกลบหรือตั้งเป็นส่วนตัว',
  // 101 กับ 150 เป็นเหตุเดียวกัน YouTube ไม่บอกว่าเพราะเจ้าของปิดไว้หรือเพราะอยากให้ล็อกอิน
  101: 'เจ้าของวิดีโออาจไม่ให้เปิดนอก YouTube หรือ YouTube อยากให้ล็อกอินบนเครื่องนี้ก่อน',
  150: 'เจ้าของวิดีโออาจไม่ให้เปิดนอก YouTube หรือ YouTube อยากให้ล็อกอินบนเครื่องนี้ก่อน',
};

// มือถือและแท็บเล็ตอาจไม่ยอมเล่นเสียงจนกว่าจะแตะที่ตัววิดีโอเอง ปุ่มของแอปแตะแทนให้ไม่ได้
// YouTube ไม่ได้แจ้งทุกครั้งที่ถูกกัน จึงดูเองด้วยว่าผ่านไป 6 วินาทีแล้วยังไม่เริ่มหรือเปล่า
let stuck;
function askTap(on) {
  clearTimeout(stuck);
  if (on && $('#tap').hidden && stacked.matches) scrollTo(0, 0);
  $('#tap').hidden = !on;
}
function watchStart() {
  askTap(false);
  stuck = setTimeout(() => {
    if (body.dataset.phase !== 'playing' || begun) return;
    const state = player?.getPlayerState?.();
    if (state === undefined || state === 3) watchStart(); else askTap(true); // 3 คือกำลังโหลด
  }, 6000);
}

function load(vid) {
  wanted = vid;
  begun = false;
  watchStart();
  if (player) {
    if (player.loadVideoById) player.loadVideoById(vid); // ถ้ายังไม่พร้อม onReady จะเล่นให้
    return;
  }
  player = new window.YT.Player('player', {
    width: '100%',
    height: '100%',
    videoId: vid,
    playerVars: { autoplay: 1, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3, hl: 'th', origin: location.origin },
    events: {
      onReady() {
        if (body.dataset.phase !== 'playing') return;
        if (wanted === vid) player.playVideo(); else player.loadVideoById(wanted);
      },
      onStateChange: onPlayer,
      onError: onProblem,
      onAutoplayBlocked: () => { if (body.dataset.phase === 'playing') askTap(true); },
    },
  });
}

function onPlayer({ data }) {
  if (body.dataset.phase !== 'playing') return;
  clearTimeout(settle);
  if (data === 0) { if (begun) advance(); return; } // ตอนสั่งหยุดเพลงเก่า YouTube อาจแจ้งว่าจบตามมาทีหลัง
  if (data === 1) { begun = true; failures = 0; askTap(false); }
  drawButtons();
  if (data === 1 || data === 2) settle = setTimeout(report, 800);
}

function onProblem({ data: code }) {
  if (body.dataset.phase !== 'playing') return;
  const song = room.state.now;
  if (code === 153) { // YouTube ไม่รู้ว่าใครเปิด ข้ามไปเพลงอื่นก็ไม่หาย
    return pauseScreen(song, 'YouTube ไม่รับหน้านี้ เปิดแอปผ่าน http://localhost:3000 หรือที่อยู่ https แล้วลองใหม่', 'ลองใหม่');
  }
  failures += 1;
  const reason = `เปิดเพลงนี้ไม่ได้: ${REASONS[code] || 'YouTube แจ้งข้อผิดพลาด'}`;
  if (failures >= 3) {
    return pauseScreen(song, 'เปิดไม่ได้ 3 เพลงติดกัน เช็กอินเทอร์เน็ต หรือเปิด youtube.com ในเบราว์เซอร์นี้แล้วล็อกอิน จากนั้นกดลองใหม่', 'ลองใหม่');
  }
  pauseScreen(song, `${reason} กำลังข้ามไปเพลงถัดไป`, 'ลองใหม่');
  countdown = setTimeout(() => advance(code), 6000);
}

// ---------- ลำดับการเล่น ----------

function phase(name) {
  body.dataset.phase = name;
  if (name !== 'playing') askTap(false);
  drawButtons();
}

function stop() {
  clearTimeout(countdown);
  clearTimeout(settle);
  if (player?.stopVideo) player.stopVideo();
}

function onState(state) {
  if (state.v !== lastVersion) { lastVersion = state.v; lastNews = Date.now(); }
  if (state.cmd.n !== lastCommand) {
    if (lastCommand !== null) obey(state.cmd.what);
    lastCommand = state.cmd.n;
  }
  const next = state.now?.qid || null;
  if (next !== shown) {
    shown = next;
    stop();
    if (next) prepare(state.now); else phase('idle');
  }
  $('#setkey').hidden = state.hasKey;
  if (next || state.hasKey) setup.close(); // มีเพลงขึ้นจอ หรือติดตั้งจากมือถือเสร็จแล้ว
  drawQueue(state);
  drawStrip(state);
}

// ขึ้นชื่อคนร้องก่อนเริ่มเพลง ให้เวลาส่งไมค์
function prepare(song) {
  const { gap } = room.state.settings;
  const allowed = navigator.userActivation ? navigator.userActivation.hasBeenActive : clicked;
  if (!allowed) return pauseScreen(song, 'กดเริ่มเพลงหนึ่งครั้งเพื่อเปิดเสียง เพลงต่อๆ ไปจะเล่นเอง', 'เริ่มเพลง');
  if (!gap) return play();
  pauseScreen(song, '', 'เริ่มเลย');
  const dots = [...$('#card .dots').children];
  $('#card-one').style.setProperty('--gap', `${gap}s`);
  requestAnimationFrame(() => requestAnimationFrame(() => lyric($('#card-one'), song.by, 1)));
  let left = dots.length;
  const tick = () => {
    if (left === 0) return play();
    left -= 1;
    dots[left].className = 'off';
    countdown = setTimeout(tick, (gap * 1000) / dots.length);
  };
  countdown = setTimeout(tick, (gap * 1000) / dots.length);
}

function pauseScreen(song, note, label) {
  stop();
  phase('ready');
  const card = $('#card');
  card.dataset.c = song.color;
  card.style.setProperty('--n', width(song.by));
  $('.dots', card).hidden = !!note;
  for (const dot of $('.dots', card).children) dot.className = '';
  $('#card-one').style.setProperty('--gap', '0s');
  lyric($('#card-one'), song.by, 0);
  lyric($('#card-two'), song.title, 0);
  $('#card-note').textContent = note;
  $('[data-do=begin]', card).textContent = label;
}

async function play() {
  clearTimeout(countdown);
  const song = room.state.now;
  if (!song) return;
  try {
    await youtube;
  } catch (e) {
    return pauseScreen(song, e.message, 'ลองใหม่');
  }
  if (shown !== song.qid) return;
  phase('playing');
  load(song.vid);
  stayAwake();
}

// จบเพลงหรือข้าม ถ้าเน็ตหลุดจะลองใหม่จนกว่าจะไปต่อได้
async function advance(failed) {
  const qid = shown;
  stop();
  while (qid && shown === qid) {
    if (over) return location.reload();
    try {
      await room.act('next', { qid, failed });
      return;
    } catch (e) {
      if (isOver(e)) return location.reload();
      toast(e.message);
      await sleep(3000);
    }
  }
}

// บอกมือถือเฉพาะเมื่อเวลาจริงต่างจากที่มือถือคำนวณเองได้
function report() {
  const state = player.getPlayerState();
  if (shown === null || (state !== 1 && state !== 2)) return;
  const pos = player.getCurrentTime();
  const dur = player.getDuration();
  const paused = state === 2;
  const { now, play: known } = room.state;
  if (now.dur && known.paused === paused && Math.abs(room.position() - pos) < 5) return;
  room.act('report', { qid: shown, pos, dur, paused }).catch(() => {});
}

function obey(what) {
  if (body.dataset.phase === 'ready') { if (what === 'play' || what === 'restart') play(); return; }
  if (body.dataset.phase !== 'playing' || !player?.playVideo) return;
  if (what === 'pause') return player.pauseVideo();
  if (what === 'restart') { player.seekTo(0, true); settle = setTimeout(report, 1200); }
  player.playVideo();
}

let awake;
async function stayAwake() {
  try { if (!awake || awake.released) awake = await navigator.wakeLock.request('screen'); } catch { /* บางเครื่องไม่รองรับ */ }
}
// มือถือและแท็บเล็ตดับจอเร็ว ระหว่างรอแขกสแกนจึงต้องกันจอดับด้วย ไม่ใช่เฉพาะตอนเล่นเพลง
const needAwake = () => body.dataset.phase === 'playing' || (touch.matches && body.dataset.phase !== 'resting');

// บนเว็บออนไลน์ ถ้าไม่มีใครขยับ 2 ชั่วโมง จอจะพักจนกว่าจะมีคนแตะ
// เปิดทิ้งไว้ข้ามวันจะได้ไม่ใช้โควตาฟรีของโฮสต์จนหมด ส่วนบนคอมพิวเตอร์ของตัวเองไม่ต้องพัก
const REST_AFTER = 2 * 60 * 60 * 1000;
if (location.protocol === 'https:') {
  setInterval(() => {
    const state = player?.getPlayerState?.();
    if (body.dataset.phase === 'playing' && (state === 1 || state === 3)) lastNews = Date.now();
    if (!room?.state || room.resting || Date.now() - lastNews < REST_AFTER) return;
    stop();
    phase('resting');
    awake?.release().catch(() => {});
    room.rest();
  }, 60_000);
}

async function resume() {
  try {
    await room.wake();
  } catch (e) {
    if (isOver(e)) return location.reload();
    return toast(e.message);
  }
  lastNews = Date.now();
  if (touch.matches) stayAwake();
  shown = null;
  phase('idle');
  onState(room.state);
}

// ---------- วาดหน้าจอ ----------

function drawQueue({ queue }) {
  $('#count').textContent = queue.length ? `${queue.length} เพลง` : '';
  paint($('#queue'), queue.map((song, i) => `
    <li data-c="${song.color}"><span class="n">${i + 1}</span><span><span class="who">${esc(song.by)}</span></span>
      <p>${esc(song.title)}</p>
      <span class="tools">
        ${i ? `<button class="btn icon" data-top="${song.qid}" data-k="top-${song.qid}" aria-label="ให้ ${esc(song.title)} เป็นคิวถัดไป" title="เลื่อนเป็นคิวถัดไป">${icon('top')}</button>` : ''}
        <button class="btn icon" data-drop="${song.qid}" data-k="drop-${song.qid}" aria-label="ลบ ${esc(song.title)}" title="ลบออกจากคิว">${icon('trash')}</button>
      </span></li>`).join('') || '<li class="empty">ยังไม่มีเพลงต่อไป สแกน QR Code ด้านบนเพื่อเพิ่ม</li>');
}

function drawStrip({ now, queue }) {
  if (!now) return;
  $('#strip').dataset.c = now.color;
  $('#now-who').textContent = now.by;
  $('#now-who').dataset.c = now.color;
  const [next] = queue;
  $('#next-label').textContent = next ? 'ถัดไป' : 'ยังไม่มีเพลงถัดไป สแกน QR Code เพื่อเพิ่ม';
  for (const id of ['#next-title', '#next-who']) $(id).hidden = !next;
  if (next) {
    lyric($('#next-title'), next.title);
    $('#next-who').textContent = next.by;
    $('#next-who').dataset.c = next.color;
  }
  drawTime();
}

function drawTime() {
  const now = room?.state?.now;
  if (!now) return;
  const live = body.dataset.phase === 'playing' && player?.getCurrentTime;
  const at = live ? player.getCurrentTime() || 0 : 0;
  const total = (live && player.getDuration()) || now.dur || 0;
  lyric($('#now-title'), now.title, total ? at / total : 0);
  $('#time').textContent = total ? `${clock(at)} / ${clock(total)}` : '';
}
setInterval(drawTime, 300);

function drawButtons() {
  const paused = body.dataset.phase === 'ready' || player?.getPlayerState?.() === 2;
  $('[data-do=toggle] use').setAttribute('href', `/icons.svg#${paused ? 'play' : 'pause'}`);
}

let panel;
let setup;

function showTab(name) {
  body.dataset.side = name;
  for (const pane of document.querySelectorAll('.pane')) pane.hidden = pane.dataset.pane !== name;
  for (const tab of document.querySelectorAll('#tabs button')) tab.setAttribute('aria-pressed', tab.dataset.tab === name);
  // จำนวนที่ค้นไปอาจเปลี่ยนโดยห้องไม่เปลี่ยน ขอตัวเลขล่าสุดตอนเปิดดู
  if (name === 'manage') room.refresh().catch(() => {});
  // จอสัมผัสไม่ต้องโฟกัสให้ แป้นพิมพ์จะเด้งมาบังเพลงที่เลือกได้โดยไม่ต้องพิมพ์
  if (name === 'add' && !touch.matches) $('#picker input').focus({ preventScroll: true });
  // วิดีโอค้างอยู่บนสุดของจอ เลื่อนแค่ให้แถบที่เลือกมาต่อใต้วิดีโอพอดี
  if (stacked.matches) requestAnimationFrame(() => scrollTo(0, name === 'queue' ? 0 : $('#side').offsetTop - $('#stage').offsetHeight));
}

// ไม่มีใครแตะแถบข้าง 90 วินาที ให้กลับไปโชว์ QR Code กับคิว แขกจะได้สแกนต่อ
let resting;
for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
  $('#side').addEventListener(type, () => {
    clearTimeout(resting);
    resting = setTimeout(() => { if (body.dataset.side !== 'queue') showTab('queue'); }, 90_000);
  }, { passive: true });
}

// ---------- QR Code ----------

let addresses = [];
let online = false;
function baseUrl() {
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  if (!local) return addresses.find(url => url.startsWith('https://')) || location.origin;
  const chosen = memory.get('address');
  return addresses.includes(chosen) ? chosen : addresses[0] || location.origin;
}

function drawQr() {
  const link = `${baseUrl()}/${room.id}`;
  for (const figure of document.querySelectorAll('.qr:not([data-private])')) {
    $('.code', figure).innerHTML = qrSvg(link);
    const a = $('a', figure);
    a.href = link;
    // ถ้าที่อยู่ยาวจนต้องขึ้นบรรทัดใหม่ ให้ตัดก่อนรหัสห้องเสมอ
    a.innerHTML = `${esc(baseUrl().replace(/^https?:\/\//, ''))}<wbr><b>/${esc(room.id)}</b>`;
  }
  for (const figure of document.querySelectorAll('.qr[data-private]')) {
    figure.hidden = true;
    $('.code', figure).innerHTML = '';
  }
}

// ลิงก์ที่ให้สิทธิ์คุมห้อง ใช้กับมือถือของเจ้าของห้องเท่านั้น
const hostLink = (go = '') => `${baseUrl()}/${room.id}#host=${room.key}${go && `&go=${go}`}`;

function extraPanel() {
  const choices = addresses.length > 1
    ? `<label class="field">ที่อยู่ใน QR Code
        <select name="address">${addresses.map(url => `<option ${url === baseUrl() ? 'selected' : ''}>${esc(url)}</option>`).join('')}</select>
        <span class="fine">ถ้าสแกนแล้วเปิดไม่ขึ้น ลองเปลี่ยนเป็นที่อยู่อื่น</span></label>` : '';
  return `<section><h2>คุมห้องจากมือถือ</h2>
    <p>สแกนด้วยมือถือของคุณ เพื่อข้ามเพลง จัดคิว และตั้งค่าจากที่นั่งได้ อย่าให้แขกสแกนอันนี้</p>
    <figure class="qr" id="remoteqr" data-private hidden><div class="code"></div></figure>
    <div class="row"><button class="btn" data-do="remote">แสดง QR Code ของเจ้าของห้อง</button></div>${choices}</section>`;
}

// ---------- เต็มจอ ----------

// iPhone เปิดทั้งหน้าเว็บเต็มจอไม่ได้ ปุ่มนี้จึงซ่อนคิวให้วิดีโอใหญ่ขึ้นตอนวางแนวนอนแทน (body.wide ใน tv.css)
const page = document.documentElement;
const goFull = page.requestFullscreen || page.webkitRequestFullscreen; // iPad รุ่นเก่ามีแต่ชื่อ webkit
const canFull = !!goFull && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) !== false;
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
$('.full-label').parentElement.hidden = !canFull;

function widen(on) {
  body.classList.toggle('wide', on);
  if (on && room?.state?.now) showTab('queue');
}

// ---------- เริ่มทำงาน ----------

const actions = {
  begin: play,
  resume,
  skip: () => advance(),
  restart: () => obey('restart'),
  toggle() {
    if (body.dataset.phase === 'ready') return play();
    if (player?.getPlayerState?.() === 2) player.playVideo(); else player?.pauseVideo?.();
  },
  setkey() {
    if (body.dataset.phase === 'idle' && !room.state.hasKey) {
      showTab('queue');
      return setup.open();
    }
    showTab('manage');
    requestAnimationFrame(() => requestAnimationFrame(panel.openKey));
  },
  full() {
    if (!canFull) {
      widen(!body.classList.contains('wide'));
      if (stacked.matches) toast('หมุนเครื่องเป็นแนวนอน วิดีโอจะเต็มความกว้างจอ');
      return;
    }
    if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else Promise.resolve(goFull.call(page)).catch(() => toast('เบราว์เซอร์นี้เปิดเต็มจอไม่ได้'));
  },
  remote() {
    const figure = $('#remoteqr');
    figure.hidden = !figure.hidden;
    $('.code', figure).innerHTML = figure.hidden ? '' : qrSvg(hostLink());
    $('[data-do=remote]').textContent = figure.hidden ? 'แสดง QR Code ของเจ้าของห้อง' : 'ซ่อน';
  },
};

document.addEventListener('pointerdown', () => {
  clicked = true;
  lastNews = Date.now();
  if (needAwake()) stayAwake();
}, { capture: true, passive: true });
document.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  const { tab, top, drop } = button.dataset;
  if (tab) showTab(tab);
  if (top) room.act('top', { qid: top }).catch(err => toast(err.message));
  if (drop) room.act('remove', { qid: drop }).catch(err => toast(err.message));
  actions[button.dataset.do]?.();
});
document.addEventListener('keydown', e => {
  clicked = true;
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, button, a, summary')) return;
  const key = { ' ': 'toggle', n: 'skip', r: 'restart', f: 'full' }[e.key.toLowerCase()];
  if (key && (room?.state?.now || key === 'full')) { e.preventDefault(); actions[key](); }
});
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
  document.addEventListener(type, () => {
    $('.full-label').textContent = isFull() ? 'ออกจากเต็มจอ' : 'เปิดเต็มจอ';
    widen(isFull());
  });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && needAwake()) stayAwake(); });

const nameBox = $('#singer');
nameBox.value = memory.get('singer') || 'เจ้าของห้อง';
nameBox.addEventListener('change', () => memory.set('singer', nameBox.value.trim()));
const singer = () => {
  const name = nameBox.value.trim() || 'เจ้าของห้อง';
  return { name, color: colorOf(name) };
};

async function enter() {
  const saved = memory.get('room');
  if (saved) {
    room = new Room(saved);
    try {
      await room.refresh();
      if (room.state.host) return;
    } catch (e) {
      if (e.code === 'closed') return withCode($('#setup'), code => room.act('keep', { code }), 'closed');
      if (e.code !== 'gone') throw e;
    }
  }
  const fresh = await withCode($('#setup'), openRoom);
  memory.set('room', fresh);
  room = new Room(fresh);
  await room.refresh();
}

async function start() {
  for (;;) {
    try {
      ({ urls: addresses, online } = await getInfo());
      await enter();
      break;
    } catch (e) {
      toast(e.message);
      await sleep(4000);
    }
  }
  createPicker($('#picker'), { room, singer });
  panel = createPanel($('#panel'), { room, singer, onTv: true, extra: extraPanel(), phoneLink: () => hostLink('key') });
  setup = createSetup($('#setup'), {
    room, online, phoneLink: () => hostLink('key'), onSkip: () => memory.set('skipSetup', true),
  });
  document.addEventListener('setkey', actions.setkey);
  document.addEventListener('findsong', () => showTab('add'));
  $('#panel').addEventListener('moved', e => { memory.set('room', e.detail); drawQr(); });
  $('#panel').addEventListener('change', e => {
    if (e.target.name === 'address') { memory.set('address', e.target.value); drawQr(); }
  });
  drawQr();
  showTab('queue');
  if (!room.state.hasKey && !memory.get('skipSetup')) setup.open();
  room.watch(onState);
  room.follow({
    onLink: ok => toast(ok ? 'กลับมาเชื่อมต่อแล้ว' : 'การเชื่อมต่อหลุด กำลังต่อใหม่'),
    onGone() { if (body.dataset.phase === 'playing') over = true; else location.reload(); },
  });
}
start();
