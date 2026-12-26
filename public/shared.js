// ของใช้ร่วมกันระหว่างจอทีวี (tv.js) กับมือถือ (phone.js)

import qrcode from './vendor/qrcode.mjs';

export const $ = (selector, root = document) => root.querySelector(selector);
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const icon = name => `<svg class="i" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;
export const sleep = ms => new Promise(done => setTimeout(done, ms));
export const thumb = vid => `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`;

export function clock(sec) {
  if (!(sec > 0)) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const s = String(Math.floor(sec % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// จำค่าไว้ในเบราว์เซอร์ ถ้าเบราว์เซอร์ไม่ให้เก็บก็ยังใช้แอปได้ แค่ไม่จำ
export const memory = {
  get(name) { try { return JSON.parse(localStorage.getItem(`karaoke.${name}`)); } catch { return null; } },
  set(name, value) { try { localStorage.setItem(`karaoke.${name}`, JSON.stringify(value)); } catch { /* ไม่จำ */ } },
};

let me = memory.get('device');
if (!me) {
  me = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
  memory.set('device', me);
}

async function request(path, { key, body, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET',
      signal,
      headers: { 'x-me': me, ...(key && { 'x-host': key }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw Object.assign(new Error('เชื่อมต่อไม่ได้ เช็ก Wi-Fi หรืออินเทอร์เน็ต'), { code: 'offline' });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'ระบบขัดข้อง ลองใหม่อีกครั้ง'), { code: data.code });
  return data;
}

export const getInfo = () => request('info');
export const openRoom = code => request('rooms', { body: { code } });
export const askGate = (what, data) => request('gate', { body: { ...data, do: what } });

// รหัสที่เครื่องนี้จำไว้ใช้ไม่ได้แล้ว ลืมไปเลย เปิดหน้าใหม่จะได้ไม่ส่งรหัสผิดซ้ำจนโดนให้รอ
export function forgetCode() {
  memory.set('code', null);
  return 'รหัสที่เครื่องนี้จำไว้ถูกเปลี่ยนไปแล้ว ใส่รหัสใหม่';
}

// ห้องนี้ใช้ต่อไม่ได้แล้ว: เปลี่ยนรหัสห้อง หรือเจ้าของเว็บปิดไม่ให้คนที่ไม่มีรหัสใช้
export const isOver = e => e.code === 'gone' || e.code === 'closed';

// ห้องหนึ่งห้อง: ส่งคำสั่ง และคอยฟังว่ามีอะไรเปลี่ยน
export class Room {
  constructor({ id, key }) {
    this.id = id;
    this.key = key;
    this.state = null;
    this.book = { v: -1, lists: [] };
    this.watchers = [];
  }

  get(part, signal) { return request(`rooms/${this.id}${part}`, { key: this.key, signal }); }

  async act(what, data) {
    const out = await request(`rooms/${this.id}`, { key: this.key, body: { ...data, do: what } });
    if (out.state) this.take(out.state);
    return out.result;
  }

  async refresh() { this.take(await this.get('')); }

  take(state) {
    if (this.state?.id === state.id && state.v < this.state.v) return false;
    this.skew = state.time - Date.now();
    this.state = state;
    if (state.bookV !== this.book.v) this.loadBook(state.bookV);
    for (const fn of this.watchers) fn(state);
    return true;
  }

  async loadBook(v) {
    this.book.v = v;
    try {
      const book = await this.get('/book');
      this.book = { v, lists: book.lists };
      for (const fn of this.watchers) fn(this.state);
    } catch { this.book.v = -1; }
  }

  watch(fn) {
    this.watchers.push(fn);
    if (this.state) fn(this.state);
  }

  moveTo({ id, key }) {
    this.id = id;
    this.key = key;
    this.state = { ...this.state, v: -1 };
    this.poll?.abort();
  }

  // พักการฟัง ใช้กับหน้าที่เปิดทิ้งไว้ จะได้ไม่กินโควตาของโฮสต์ไปเรื่อยๆ
  rest() {
    if (this.resting) return;
    this.resting = new Promise(done => { this.wakeUp = done; });
    this.poll?.abort();
  }

  async wake() {
    if (!this.resting) return;
    await this.refresh();
    this.resting = null;
    this.wakeUp();
  }

  // ถามเซิร์ฟเวอร์ค้างไว้ พอมีอะไรเปลี่ยนจะตอบกลับทันที แล้วถามใหม่ วนไปเรื่อยๆ
  async follow({ restWhenHidden, onLink, onGone }) {
    if (restWhenHidden) {
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.poll?.abort(); });
    }
    let pause = 1000;
    let linked = true;
    const link = ok => { if (ok !== linked) onLink?.(linked = ok); };
    for (;;) {
      if (this.resting) await this.resting;
      while (restWhenHidden && document.hidden) {
        await new Promise(done => document.addEventListener('visibilitychange', done, { once: true }));
      }
      this.poll = new AbortController();
      const { id } = this;
      try {
        const state = await this.get(this.state ? `?v=${this.state.v}` : '', this.poll.signal);
        link(true);
        pause = 1000;
        if (state && !this.take(state)) await sleep(1000);
      } catch (e) {
        if (e.name === 'AbortError') continue;
        if (isOver(e)) {
          if (this.state) await sleep(1500); // อาจเพิ่งกดเปลี่ยนรหัสห้องจากหน้านี้เอง
          if (this.id !== id) continue;
          onGone?.();
          return;
        }
        link(false);
        await sleep(pause);
        pause = Math.min(pause * 2, 15_000);
      }
    }
  }

  // ตอนนี้เพลงบนจอเล่นถึงวินาทีที่เท่าไร
  position() {
    const { play } = this.state;
    if (!play) return 0;
    return Math.max(0, play.paused ? play.pos : play.pos + (Date.now() + this.skew - play.at) / 1000);
  }

  // อีกกี่นาทีถึงคิวลำดับนี้ (0 = คิวถัดไป) ถ้าไม่รู้ความยาวบางเพลงจะคืน null
  minutesTo(index) {
    const { now, queue, settings } = this.state;
    const before = [now, ...queue.slice(0, index)].filter(Boolean);
    if (before.some(song => !song.dur)) return null;
    const total = before.reduce((sum, song) => sum + song.dur + settings.gap, 0) - Math.min(this.position(), now?.dur || 0);
    return Math.max(1, Math.round(total / 60));
  }
}

// วาดใหม่เฉพาะเมื่อเนื้อหาเปลี่ยน และคืนโฟกัสให้ปุ่มเดิม
export function paint(el, html) {
  if (el.lastHtml === html) return;
  const active = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  el.lastHtml = html;
  el.innerHTML = html;
  if (active) [...el.querySelectorAll('[data-k]')].find(item => item.dataset.k === active)?.focus();
}

export function lyric(el, text, progress = 0) {
  if (el.dataset.text !== text) {
    el.textContent = text;
    el.dataset.text = text;
    el.title = text;
  }
  // ช่วงต้นบรรทัดมีแต่ขอบตัวหนังสือ รอให้ถึงตัวอักษรก่อนค่อยปาดสี
  el.style.setProperty('--p', progress < .03 ? 0 : Math.min(1, progress).toFixed(4));
}

// จำนวนตัวอักษรที่กินที่จริง ไม่นับสระบนล่างและวรรณยุกต์ ใช้ย่อชื่อยาวให้พอดีจอ
export const width = text => Math.max(4, text.replace(/\p{M}/gu, '').length);

export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="QR Code ไปที่ ${esc(text)}" shape-rendering="crispEdges">`
    + `<path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#0a0f5e" d="${path}"/></svg>`;
}

// ฟอร์มกรอกของที่ไม่อยากให้คนอื่นเห็น เช่น API Key ตัวที่พิมพ์ซ่อนไว้จนกว่าจะติ๊กให้แสดง
// ถ้าไม่ใส่ show จะเห็นตัวที่พิมพ์ตลอด ส่วน send โยน error มาเมื่อไร ข้อความจะขึ้นใต้ช่อง
export function secretForm(root, { name, label, placeholder = '', show = '', button, busy, empty, send }) {
  root.innerHTML = `
    <form class="keyform">
      <label class="field">${label}
        <input type="text" class="${show && 'masked'}" name="${name}" placeholder="${placeholder}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      ${show && `<label class="tick"><input type="checkbox" name="show"> ${show}</label>`}
      <p class="problem" role="alert" hidden></p>
      <div class="row"><button class="btn main">${button}</button></div>
    </form>`;

  const form = $('form', root);
  const input = $(`[name=${name}]`, form);
  const save = $('.btn.main', form);
  const problem = $('.problem', form);
  const say = message => { problem.textContent = message; problem.hidden = !message; };
  const focus = () => input.focus({ preventScroll: true });

  function reset() {
    form.reset();
    input.classList.toggle('masked', !!show);
    say('');
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) { say(empty); return focus(); }
    say('');
    save.disabled = true;
    save.textContent = busy;
    try {
      await send(value);
      reset();
    } catch (err) {
      say(err.message);
    }
    save.disabled = false;
    save.textContent = button;
  });
  input.addEventListener('input', () => say(''));
  $('[name=show]', form)?.addEventListener('change', e => input.classList.toggle('masked', !e.target.checked));

  return { form, reset, focus, say };
}

let toastTimer;
export function toast(message) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2500 + message.length * 45);
}

export function colorOf(name) {
  let sum = 0;
  for (const c of name) sum = (sum * 31 + c.codePointAt(0)) % 9973;
  return sum % 6;
}
