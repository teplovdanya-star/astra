/* Astra — Web Bluetooth controller.
   The BLE service UUIDs below must match the installed firmware. */
'use strict';

const U = {
  service:     '01931c44-3867-7740-9867-c822cb7df308',
  face:        '01931c44-3867-7427-96ab-8d7ac0ae09fe',
  config:      '01931c44-3867-7427-96ab-8d7ac0ae09ff',
  brightness:  '01931c44-3867-7427-96ab-8d7ac0ae09ef',
  floor:       'beb5483e-36e1-4688-b7f5-ea07361b26a9',
  temperature: '01931c44-3867-7b5d-9774-18350e3e27db',
  tempLogs:    '0195eec2-ae6e-74a1-bcd5-215e2365477c',
  command:     '0195eec3-06d2-7fd4-a561-49493be3ee41',
  lux:         '01931c44-3867-7427-96ab-8d7ac0ae09f0',
  scroll:      '7f9b8b12-1234-4c55-9b77-a19d55aa0011',
  staticColor: '7f9b8b12-1234-4c55-9b77-a19d55aa0022',
  strobe:      '7f9b8b12-1234-4c55-9b77-a19d55aa0033',
  ota:         '01931c44-3867-7427-96ab-8d7ac0ae09ee',
  info:        'cba1d466-344c-4be3-ab3f-189f80dd7599',
};

/* View order from src/app/main.h — the ID is the array index. */
const VIEWS = [
  ['Debug grid', '🧪', 'misc'],
  ['Loading bar',    '⏳', 'misc'],
  ['Plasma',             '🌈', 'fx'],
  ['Trans flag',         '🏳️‍⚧️', 'flag'],
  ['Pride flag',          '🏳️‍🌈', 'flag'],
  ['Default face',      '🙂', 'face'],
  ['Blush',           '☺️', 'face'],
  ['Half-circle eyes',  '😊', 'face'],
  ['X eyes',            '😵', 'face'],
  ['Squint',             '😏', 'face'],
  ['Spiral eyes',   '😵‍💫', 'face'],
  ['Plasma face',       '🌀', 'face'],
  ['UwU',                '🥺', 'face'],
  ['Starfield',      '✨', 'fx'],
  ['Blue screen',        '💙', 'misc'],
  ['DVD logo',        '📀', 'misc'],
  ['Fire',              '🔥', 'fx'],
  ['Liquid',           '💧', 'fx'],
  ['Round eyes',      '⭕', 'face'],
  ['Spiral (palette)',  '🌀', 'fx'],
  ['Spiral (white)',    '⚪', 'fx'],
  ['Scrolling text',     '🔤', 'misc'],
  ['Dino game',          '🦖', 'misc'],
  ['Strobe',         '⚡', 'fx'],
  ['Pixel dust',    '🌌', 'fx'],
  ['Static color',     '🎨', 'misc'],
  ['Rainbow gradient',  '🌈', 'fx'],
  ['Rainbow stripe',    '🌈', 'fx'],
  ['Alt face',         '😼', 'face'],
  ['Video player',         '🎬', 'misc'],
  ['Matrix rain',       '🟩', 'fx'],
  ['Matrix face',       '🕶️', 'face'],
  ['Angry face',         '😠', 'face'],
];
const CATS = [['face','Faces'],['fx','Effects'],['flag','Flags'],['misc','Other']];

const CFG_LABELS = [
  'Auto brightness (light sensor)',
  'Accelerometer (shakes, gestures, PixelDust)',
  'Sleep mode (dim when idle)',
  'Aurora overlay on faces',
  'Static color instead of animations',
  'Microphone: mouth at full brightness',
  'Disable BLE indicator (NeoPixel)',
  'Hide the BLE icon on the display',
  'Brightness boost (Waveshare panels)',
  'Matrix rain instead of plasma on faces',
];

const $ = id => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();

let device = null, chars = {}, intentionalDisconnect = false, reconnecting = false;
let configBytes = new Uint8Array([1,1,1,1,0,0,0,0,0,0,0]);
let currentView = -1;
let liveTemp = [], histPoints = [], histMeta = null, histExpected = 0;
let otaFile = null, otaBusy = false, otaAbort = false;
let brightnessTimer = null, brightnessPending = null;

/* ───────────────────────── log / toast ───────────────────────── */
function log(msg, cls = '') {
  const box = $('logBox');
  const t = new Date().toTimeString().slice(0, 8);
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.innerHTML = `<span class="t">${t}</span> `;
  line.appendChild(document.createTextNode(msg));
  box.appendChild(line);
  while (box.childNodes.length > 250) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}
let toastTimer = null;
function toast(msg, err = false) {
  const el = $('toast');
  el.textContent = msg;
  el.className = err ? 'err' : '';
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ───────────────────────── status ───────────────────────── */
function setStatus(state, text) {
  const pill = $('statusPill');
  pill.className = 'pill ' + (state === 'on' ? 'on' : state === 'connecting' ? 'connecting' : 'off');
  $('statusText').textContent = text;
  $('connectBtn').textContent = state === 'on' ? 'Disconnect' : 'Connect';
  document.body.classList.toggle('connected', state === 'on');
}

/* ───────────────────────── environment ───────────────────────── */
function checkEnv() {
  const msgs = [];
  if (window.self !== window.top) {
    msgs.push('This page is open in an in-app browser, where Bluetooth is blocked. <a href="' + location.href + '" target="_blank" rel="noopener">Open in a separate tab ↗</a>');
  }
  if (!navigator.bluetooth) {
    msgs.push('This browser does not support Web Bluetooth. Use Chrome or Edge on Windows, Android, or Linux; on iOS, use Bluefy.');
  } else if (!window.isSecureContext) {
    msgs.push('A secure context is required. Open this site over HTTPS.');
  }
  if (msgs.length) { const b = $('envBanner'); b.innerHTML = msgs.join('<br>'); b.hidden = false; }
}

/* ───────────────────────── connection ───────────────────────── */
async function connect(scanAll = false) {
  if (!navigator.bluetooth) { toast('Web Bluetooth is unavailable in this browser', true); return; }
  if (device?.gatt?.connected) { intentionalDisconnect = true; device.gatt.disconnect(); return; }
  setStatus('connecting', 'Choose a device…');
  try {
    const opts = scanAll
      ? { acceptAllDevices: true, optionalServices: [U.service] }
      : { filters: [{ services: [U.service] }, { namePrefix: 'Astra' }, { name: 'Astra' }, { namePrefix: 'Astra' }],
          optionalServices: [U.service] };
    device = await navigator.bluetooth.requestDevice(opts);
    device.addEventListener('gattserverdisconnected', onDisconnected);
    intentionalDisconnect = false;
    log(`Selected device: ${device.name || '(unnamed)'}`);
    await connectGatt();
  } catch (e) {
    if (e.name === 'NotFoundError') { setStatus('off', 'Disconnected'); log('Device selection cancelled'); return; }
    setStatus('off', 'Error');
    log(`Connection error: ${e.message}`, 'err');
    toast('Could not connect: ' + e.message, true);
    if (/connect|GATT/i.test(e.message)) $('pairDialog').showModal();
  }
}

async function connectGatt() {
  setStatus('connecting', 'Connecting…');
  const server = await device.gatt.connect();
  chars = {};
  let services = [];
  try { services = await server.getPrimaryServices(); } catch (e) { log('getPrimaryServices: ' + e.message, 'err'); }
  for (const s of services) {
    let list = [];
    try { list = await s.getCharacteristics(); } catch (e) { continue; }
    for (const c of list) chars[c.uuid.toLowerCase()] = c;
  }
  const found = Object.keys(U).filter(k => k !== 'service' && chars[U[k]]);
  const missing = Object.keys(U).filter(k => k !== 'service' && !chars[U[k]]);
  log(`Services: ${services.length}. Astra controls found: ${found.length}/14`, found.length ? 'ok' : 'err');
  if (missing.length) log('Missing characteristics: ' + missing.join(', '));
  if (!chars[U.face]) {
    toast('Astra BLE controls were not found. This firmware may use a different BLE protocol.', true);
    log('This device does not expose the BLE controls expected by Astra. Check that its firmware supports the Astra controller protocol.', 'err');
  }
  markAvailability();
  await subscribeAll();
  await readInitialState();
  setStatus('on', device.name || 'Astra');
  log('Connected ✔', 'ok');
  toast('Connected to ' + (device.name || 'device'));
  $('quickReconnect').hidden = true;
}

function markAvailability() {
  document.querySelectorAll('[data-need]').forEach(el => {
    const keys = el.dataset.need.split(',');
    el.classList.toggle('unavailable', !keys.some(k => chars[U[k]]));
  });
}

async function subscribeAll() {
  const handlers = {
    face:        dv => setActiveFace(dv.getUint8(0), false),
    config:      dv => { const b = new Uint8Array(dv.buffer); for (let i = 0; i < Math.min(b.length, 11); i++) configBytes[i] = b[i]; renderConfig(); },
    temperature: dv => { const t = dv.getInt16(0, true) / 10; $('tempNow').textContent = t.toFixed(1); liveTemp.push(t); if (liveTemp.length > 120) liveTemp.shift(); drawChart($('tempSpark'), liveTemp, '#22d3ee'); },
    lux:         dv => { const lx = dv.getUint16(0, true); $('luxNow').textContent = lx; $('luxBar').style.width = Math.min(100, Math.round(Math.log10(lx + 1) / 4 * 100)) + '%'; },
    tempLogs:    dv => handleHistoryPacket(dv),
    scroll:      dv => { const t = dec.decode(dv); if (document.activeElement !== $('scrollText')) { $('scrollText').value = t; updateByteCount(); } },
    staticColor: dv => { const h = normalizeHex(dec.decode(dv)); if (h) $('staticColor').value = h; },
    strobe:      dv => { try { const j = JSON.parse(dec.decode(dv)); if (j.color) $('strobeColor').value = normalizeHex(j.color) || '#ffffff'; if (j.speedMs) { $('strobeSpeed').value = Math.min(1000, Math.max(20, j.speedMs)); $('strobeSpeedVal').textContent = j.speedMs + ' ms'; } } catch (e) {} },
    info:        dv => renderInfo(dec.decode(dv)),
    ota:         dv => handleOtaNotify(dv),
  };
  for (const [key, fn] of Object.entries(handlers)) {
    const c = chars[U[key]];
    if (!c || !c.properties.notify) continue;
    try {
      await c.startNotifications();
      c.addEventListener('characteristicvaluechanged', e => fn(e.target.value));
    } catch (e) { log(`Subscription ${key}: ${e.message}`); }
  }
}

async function readInitialState() {
  const readers = {
    face:        dv => setActiveFace(dv.getUint8(0), false),
    config:      dv => { const b = new Uint8Array(dv.buffer); for (let i = 0; i < Math.min(b.length, 11); i++) configBytes[i] = b[i]; renderConfig(); },
    brightness:  dv => { $('brightness').value = dv.getUint8(0); $('brightnessVal').textContent = dv.getUint8(0); },
    floor:       dv => { $('floor').value = dv.getUint8(0); $('floorVal').textContent = dv.getUint8(0); },
    scroll:      dv => { $('scrollText').value = dec.decode(dv); updateByteCount(); },
    staticColor: dv => { const h = normalizeHex(dec.decode(dv)); if (h) $('staticColor').value = h; },
    strobe:      dv => { try { const j = JSON.parse(dec.decode(dv)); if (j.color) $('strobeColor').value = normalizeHex(j.color) || '#ffffff'; if (j.speedMs) { $('strobeSpeed').value = Math.min(1000, Math.max(20, j.speedMs)); $('strobeSpeedVal').textContent = j.speedMs + ' ms'; } } catch (e) {} },
    info:        dv => renderInfo(dec.decode(dv)),
    lux:         dv => { const lx = dv.getUint16(0, true); $('luxNow').textContent = lx; $('luxBar').style.width = Math.min(100, Math.round(Math.log10(lx + 1) / 4 * 100)) + '%'; },
  };
  for (const [key, fn] of Object.entries(readers)) {
    const c = chars[U[key]];
    if (!c || !c.properties.read) continue;
    try { fn(await c.readValue()); } catch (e) { log(`Read ${key}: ${e.message}`); }
  }
}

function onDisconnected() {
  chars = {};
  markAvailability();
  if (intentionalDisconnect) { setStatus('off', 'Disconnected'); log('Disconnected by user'); return; }
  log('Connection lost — trying to reconnect…', 'err');
  autoReconnect();
}

async function autoReconnect() {
  if (reconnecting || !device) return;
  reconnecting = true;
  for (let i = 1; i <= 4; i++) {
    if (intentionalDisconnect) break;
    setStatus('connecting', `Reconnecting ${i}/4…`);
    await new Promise(r => setTimeout(r, i * 1500));
    try { await connectGatt(); reconnecting = false; return; }
    catch (e) { log(`Attempt ${i}: ${e.message}`); }
  }
  reconnecting = false;
  setStatus('off', 'Disconnected');
  toast('Could not reconnect', true);
}

async function offerQuickReconnect() {
  try {
    if (!navigator.bluetooth?.getDevices) return;
    const known = await navigator.bluetooth.getDevices();
    if (!known.length) return;
    const d = known[0];
    const chip = $('quickReconnect');
    chip.textContent = `↻ Reconnect to “${d.name || 'Astra'}”`;
    chip.hidden = false;
    chip.onclick = async () => {
      device = d;
      device.addEventListener('gattserverdisconnected', onDisconnected);
      intentionalDisconnect = false;
      try { await connectGatt(); }
      catch (e) { setStatus('off', 'Disconnected'); toast('Device is not responding. Turn it on and hold UP for 3 seconds.', true); }
    };
  } catch (e) { /* getDevices is not supported — that is okay. */ }
}

/* ───────────────────────── writes ───────────────────────── */
async function write(key, bytes, withoutResponse = false) {
  const c = chars[U[key]];
  if (!c) { toast('Characteristic unavailable — connect Astra first', true); throw new Error('no characteristic ' + key); }
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    if (withoutResponse && c.properties.writeWithoutResponse) await c.writeValueWithoutResponse(data);
    else await c.writeValueWithResponse(data);
  } catch (e) {
    log(`Write ${key}: ${e.message}`, 'err');
    toast('Write error: ' + e.message, true);
    if (/encrypt|auth|security|insufficient/i.test(e.message)) $('pairDialog').showModal();
    throw e;
  }
}

/* ───────────────────────── faces ───────────────────────── */
function buildFaceGrid() {
  const grid = $('faceGrid');
  grid.innerHTML = '';
  const q = $('faceSearch').value.trim().toLowerCase();
  for (const [cat, title] of CATS) {
    const items = VIEWS.map((v, i) => ({ v, i })).filter(({ v }) => v[2] === cat && (!q || v[0].toLowerCase().includes(q) || String(v[1]).includes(q)));
    if (!items.length) continue;
    const h = document.createElement('div'); h.className = 'face-cat'; h.textContent = title; grid.appendChild(h);
    const g = document.createElement('div'); g.className = 'face-grid';
    for (const { v, i } of items) {
      const b = document.createElement('button');
      b.className = 'face' + (i === currentView ? ' active' : '');
      b.dataset.view = i;
      b.innerHTML = `<span class="vid">${i}</span><span class="emoji">${v[1]}</span><span class="name">${v[0]}</span>`;
      b.onclick = () => setView(i);
      g.appendChild(b);
    }
    grid.appendChild(g);
  }
}

async function setView(i) {
  try {
    await write('face', [i]);
    setActiveFace(i, true);
    log(`Face → ${VIEWS[i][0]} (ID ${i})`, 'ok');
  } catch (e) {}
}

function setActiveFace(i, fromWrite) {
  currentView = i;
  const name = VIEWS[i] ? `${VIEWS[i][1]} ${VIEWS[i][0]}` : `ID ${i}`;
  $('currentFaceName').textContent = name;
  document.querySelectorAll('.face').forEach(el => el.classList.toggle('active', +el.dataset.view === i));
  if (!fromWrite) log(`Device changed face: ${name}`);
}

/* ───────────────────────── configuration ───────────────────────── */
function buildConfigToggles() {
  const box = $('configToggles');
  CFG_LABELS.forEach((label, i) => {
    const row = document.createElement('label');
    row.className = 'switch-row';
    row.innerHTML = `<span>${label}</span>`;
    const inp = document.createElement('input');
    inp.type = 'checkbox'; inp.className = 'switch'; inp.dataset.cfg = i;
    inp.checked = !!configBytes[i];
    row.appendChild(inp);
    box.appendChild(row);
  });
  box.addEventListener('change', e => {
    const i = +e.target.dataset.cfg;
    if (Number.isNaN(i)) return;
    configBytes[i] = e.target.checked ? 1 : 0;
    pushConfig();
  });
}

function renderConfig() {
  document.querySelectorAll('input[data-cfg]').forEach(inp => { inp.checked = !!configBytes[+inp.dataset.cfg]; });
  $('boopMode').value = String(Math.min(3, configBytes[10]));
}

async function pushConfig() {
  try { await write('config', configBytes); log('Configuration sent (11 bytes)', 'ok'); } catch (e) {}
}

/* ───────────────────────── brightness ───────────────────────── */
function queueBrightness(v) {
  brightnessPending = v;
  if (brightnessTimer) return;
  brightnessTimer = setTimeout(async () => {
    brightnessTimer = null;
    const val = brightnessPending; brightnessPending = null;
    try { await write('brightness', [val], true); } catch (e) {}
  }, 90);
}

/* ───────────────────────── text ───────────────────────── */
function updateByteCount() {
  const n = enc.encode($('scrollText').value).length;
  const el = $('textBytes');
  el.textContent = `${n}/63 bytes`;
  el.classList.toggle('over', n > 63);
}

function trimToBytes(text, max) {
  let out = '';
  let n = 0;
  for (const ch of text) { const b = enc.encode(ch).length; if (n + b > max) break; out += ch; n += b; }
  return out;
}

async function sendText() {
  const text = trimToBytes($('scrollText').value, 63);
  const bytes = enc.encode(text);
  const packet = new Uint8Array(bytes.length + 1);
  packet[0] = 0x01; packet.set(bytes, 1);
  try {
    await write('scroll', packet);
    log(`Text sent: "${text}" (${bytes.length} bytes)`, 'ok');
    toast('Text sent');
    localStorage.setItem('lf_text', text);
    if ($('switchToScroll').checked) await setView(21);
  } catch (e) {}
}

async function sendScrollSpeed() {
  const v = +$('scrollSpeed').value;
  try {
    await write('scroll', [0x02, v & 0xff, (v >> 8) & 0xff]);
    log(`Scroll speed: ${v}`, 'ok');
    localStorage.setItem('lf_scrollSpeed', v);
  } catch (e) {}
}

/* ───────────────────────── colors ───────────────────────── */
function normalizeHex(s) {
  const m = String(s).trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(m) ? '#' + m.toLowerCase() : null;
}

async function sendStaticColor() {
  const hex = $('staticColor').value.toUpperCase();
  try {
    await write('staticColor', enc.encode(hex));
    log(`Static color: ${hex}`, 'ok');
    toast('Color applied: ' + hex);
    localStorage.setItem('lf_staticColor', hex);
  } catch (e) {}
}

async function sendStrobe() {
  const hex = $('strobeColor').value.toUpperCase();
  const ms = +$('strobeSpeed').value;
  try {
    const colorPkt = new Uint8Array(1 + 7);
    colorPkt[0] = 0x01; colorPkt.set(enc.encode(hex), 1);
    await write('strobe', colorPkt);
    const speedBytes = enc.encode(String(ms));
    const speedPkt = new Uint8Array(1 + speedBytes.length);
    speedPkt[0] = 0x02; speedPkt.set(speedBytes, 1);
    await write('strobe', speedPkt);
    log(`Strobe: color ${hex}, interval ${ms} ms`, 'ok');
    toast('Strobe settings applied');
    localStorage.setItem('lf_strobeColor', hex);
    localStorage.setItem('lf_strobeSpeed', ms);
  } catch (e) {}
}

/* ───────────────────────── temperature history ───────────────────────── */
function handleHistoryPacket(dv) {
  const tag = dv.getUint8(0);
  if (tag === 0xA0 && dv.byteLength >= 8) {
    histMeta = { interval: dv.getUint8(2), total: dv.getUint16(4, true), ageMin: dv.getUint16(6, true) };
    histPoints = []; histExpected = histMeta.total;
    $('histStatus').textContent = `Receiving history: 0/${histExpected}…`;
    log(`History started: ${histExpected} readings, interval ${histMeta.interval} s`);
  } else if (tag === 0xA1 && dv.byteLength >= 4) {
    const n = dv.getUint8(3);
    for (let i = 0; i < n && 4 + i * 2 + 1 < dv.byteLength; i++) histPoints.push(dv.getInt16(4 + i * 2, true) / 10);
    $('histStatus').textContent = `Receiving history: ${histPoints.length}/${histExpected}…`;
    drawChart($('histChart'), histPoints, '#a78bfa', true);
  } else if (tag === 0xA2) {
    const min = Math.min(...histPoints), max = Math.max(...histPoints);
    $('histStatus').textContent = `${histPoints.length} readings · interval ${histMeta?.interval ?? 1}s · min ${min.toFixed(1)}°C · max ${max.toFixed(1)}°C`;
    drawChart($('histChart'), histPoints, '#a78bfa', true);
    log(`History received: ${histPoints.length} readings`, 'ok');
  }
}

/* ───────────────────────── charts ───────────────────────── */
function drawChart(canvas, data, color, axes = false) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300, h = +canvas.getAttribute('height') || 80;
  canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  if (!data.length) {
    ctx.fillStyle = '#5b6c8f'; ctx.font = '12px system-ui';
    ctx.fillText('No data', 10, h / 2);
    return;
  }
  let min = Math.min(...data), max = Math.max(...data);
  if (max - min < 1) { min -= .5; max += .5; }
  const padL = axes ? 34 : 4, padR = 6, padT = 8, padB = axes ? 16 : 4;
  const iw = w - padL - padR, ih = h - padT - padB;
  if (axes) {
    ctx.strokeStyle = 'rgba(34,48,79,.8)'; ctx.fillStyle = '#5b6c8f'; ctx.font = '10px ui-monospace,monospace';
    for (let i = 0; i <= 2; i++) {
      const y = padT + ih * i / 2;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText((max - (max - min) * i / 2).toFixed(1), 2, y + 3);
    }
    ctx.fillText(`← ${data.length} readings`, padL, h - 4);
  }
  const px = i => padL + (data.length === 1 ? iw / 2 : iw * i / (data.length - 1));
  const py = v => padT + ih * (1 - (v - min) / (max - min));
  const grad = ctx.createLinearGradient(0, padT, 0, h);
  grad.addColorStop(0, color + '55'); grad.addColorStop(1, color + '00');
  ctx.beginPath(); ctx.moveTo(px(0), py(data[0]));
  data.forEach((v, i) => ctx.lineTo(px(i), py(v)));
  ctx.lineTo(px(data.length - 1), h - padB); ctx.lineTo(px(0), h - padB); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); ctx.moveTo(px(0), py(data[0]));
  data.forEach((v, i) => ctx.lineTo(px(i), py(v)));
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(px(data.length - 1), py(data[data.length - 1]), 3, 0, 7); ctx.fill();
}

/* ───────────────────────── device info / OTA ───────────────────────── */
function renderInfo(json) {
  try {
    const j = JSON.parse(json);
    $('infoFw').textContent = j.fw ?? '—';
    $('infoCommit').textContent = j.commit ?? '—';
    $('infoBranch').textContent = j.branch ?? '—';
    $('infoBuild').textContent = j.build ?? '—';
    $('infoModel').textContent = j.model ?? '—';
    $('infoCompat').textContent = j.compat ?? '—';
    $('infoId').textContent = j.id ?? '—';
    log(`Firmware: v${j.fw} (${j.branch}/${j.commit}), build ${j.build}`);
  } catch (e) { log('Info is not JSON — ' + json.slice(0, 60)); }
}

function handleOtaNotify(dv) {
  const code = dv.getUint8(0), detail = dv.byteLength > 1 ? dv.getUint8(1) : 0;
  if (code === 0x01 && detail === 0x00) { log('OTA: session started', 'ok'); }
  else if (code === 0x03 && detail === 0x00) {
    log('OTA: complete! The device is restarting…', 'ok');
    $('otaBar').style.width = '100%'; $('otaLabel').textContent = 'Done — restarting';
    otaBusy = false; $('otaUpload').disabled = false;
    toast('Firmware updated! 🎉');
  }
  else if (code === 0x04) { log('OTA: aborted by device', 'err'); otaAbort = true; }
  else if (code === 0xFF) {
    log(`OTA: device error 0x${detail.toString(16).padStart(2, '0')}`, 'err');
    otaAbort = true;
    if (detail === 0x0F) { toast('OTA requires pairing (encryption)', true); $('pairDialog').showModal(); }
  }
}

async function uploadOta() {
  if (!otaFile || otaBusy) return;
  const c = chars[U.ota];
  if (!c) { toast('OTA characteristic unavailable', true); return; }
  otaBusy = true; otaAbort = false;
  $('otaUpload').disabled = true;
  try {
    const data = new Uint8Array(await otaFile.arrayBuffer());
    const start = new ArrayBuffer(5);
    const sv = new DataView(start);
    sv.setUint8(0, 0x01); sv.setUint32(1, data.length, true);
    $('otaLabel').textContent = 'Starting OTA…';
    await c.writeValueWithResponse(start);
    const CHUNK = 180;
    for (let off = 0; off < data.length; off += CHUNK) {
      if (otaAbort) throw new Error('aborted by device');
      const len = Math.min(CHUNK, data.length - off);
      const pkt = new Uint8Array(len + 1);
      pkt[0] = 0x02; pkt.set(data.subarray(off, off + len), 1);
      await c.writeValueWithResponse(pkt);
      const pct = Math.min(99, Math.round((off + len) / data.length * 100));
      $('otaBar').style.width = pct + '%';
      $('otaLabel').textContent = `Transferring… ${pct}% (${(off + len) / 1024 | 0}/${data.length / 1024 | 0} KB)`;
    }
    $('otaLabel').textContent = 'Finalizing…';
    await c.writeValueWithResponse(Uint8Array.of(0x03));
    log('OTA: END sent; waiting for the device to restart');
  } catch (e) {
    log('OTA: ' + e.message, 'err');
    $('otaLabel').textContent = 'Error: ' + e.message;
    otaBusy = false; $('otaUpload').disabled = false;
  }
}

/* ───────────────────────── tabs / UI ───────────────────────── */
function initTabs() {
  document.querySelectorAll('#tabBar button').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('#tabBar button').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + btn.dataset.tab));
      localStorage.setItem('lf_tab', btn.dataset.tab);
      if (btn.dataset.tab === 'sensors') { drawChart($('tempSpark'), liveTemp, '#22d3ee'); drawChart($('histChart'), histPoints, '#a78bfa', true); }
    };
  });
  const saved = localStorage.getItem('lf_tab');
  if (saved) document.querySelector(`#tabBar button[data-tab="${saved}"]`)?.click();
}

function initUI() {
  buildFaceGrid();
  buildConfigToggles();
  initTabs();

  $('connectBtn').onclick = () => connect(true);
  $('pairHelpBtn').onclick = () => $('pairDialog').showModal();
  $('closePair').onclick = () => $('pairDialog').close();
  $('scanAllBtn').onclick = () => { $('pairDialog').close(); connect(true); };

  $('faceSearch').oninput = buildFaceGrid;
  $('randomFace').onclick = () => setView(Math.floor(Math.random() * VIEWS.length));

  $('brightness').oninput = e => { $('brightnessVal').textContent = e.target.value; queueBrightness(+e.target.value); };
  $('floor').oninput = e => { $('floorVal').textContent = e.target.value; };
  $('floor').onchange = async e => { try { await write('floor', [+e.target.value]); log('Auto-brightness minimum: ' + e.target.value, 'ok'); } catch (err) {} };
  $('autoBrightness').onchange = e => { configBytes[0] = e.target.checked ? 1 : 0; pushConfig(); renderConfig(); };
  $('staticColorMode').onchange = e => { configBytes[4] = e.target.checked ? 1 : 0; pushConfig(); renderConfig(); };

  const presets = ['#22d3ee', '#f472b6', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#ffffff', '#ff6600'];
  presets.forEach(hex => {
    const b = document.createElement('button');
    b.className = 'swatch'; b.style.background = hex; b.title = hex;
    b.onclick = () => { $('staticColor').value = hex; };
    $('staticSwatches').appendChild(b);
  });
  $('applyStaticColor').onclick = sendStaticColor;
  $('showStaticColor').onclick = () => setView(25);
  $('applyStrobe').onclick = sendStrobe;
  $('showStrobe').onclick = () => setView(23);
  $('strobeSpeed').oninput = e => { $('strobeSpeedVal').textContent = e.target.value + ' ms'; };

  $('scrollText').oninput = () => {
    const v = $('scrollText').value;
    if (enc.encode(v).length > 63) $('scrollText').value = trimToBytes(v, 63);
    updateByteCount();
  };
  $('scrollSpeed').oninput = e => { $('scrollSpeedVal').textContent = e.target.value; };
  $('sendText').onclick = sendText;
  $('sendSpeed').onclick = sendScrollSpeed;

  $('reloadConfig').onclick = async () => {
    const c = chars[U.config];
    if (!c) { toast('Connect Astra first', true); return; }
    try {
      const dv = await c.readValue();
      const b = new Uint8Array(dv.buffer);
      for (let i = 0; i < Math.min(b.length, 11); i++) configBytes[i] = b[i];
      renderConfig(); toast('Configuration loaded');
    } catch (e) { toast(e.message, true); }
  };
  $('boopMode').onchange = e => { configBytes[10] = +e.target.value; pushConfig(); };

  $('getHistory').onclick = async () => { try { await write('command', [0x01]); log('Temperature history requested'); } catch (e) {} };
  $('clearHistory').onclick = async () => {
    try { await write('command', [0x02]); histPoints = []; drawChart($('histChart'), [], '#a78bfa', true);
      $('histStatus').textContent = 'History buffer cleared.'; log('History buffer cleared', 'ok'); } catch (e) {}
  };

  $('refreshInfo').onclick = async () => {
    const c = chars[U.info];
    if (!c) { toast('Connect Astra first', true); return; }
    try { renderInfo(dec.decode(await c.readValue())); toast('Data refreshed'); } catch (e) { toast(e.message, true); }
  };
  $('otaFile').onchange = e => {
    otaFile = e.target.files[0] || null;
    $('otaFileName').textContent = otaFile ? `${otaFile.name} (${(otaFile.size / 1024) | 0} KB)` : 'Choose .bin…';
    $('otaUpload').disabled = !otaFile;
    $('otaLabel').textContent = otaFile ? 'File selected — ready to flash' : 'Waiting for a file…';
    $('otaBar').style.width = '0%';
  };
  $('otaUpload').onclick = uploadOta;

  $('clearLog').onclick = () => { $('logBox').innerHTML = ''; };
  $('copyLog').onclick = async () => {
    try { await navigator.clipboard.writeText($('logBox').innerText); toast('Log copied'); }
    catch (e) { toast('Could not copy the log', true); }
  };

  /* saved settings */
  const savedText = localStorage.getItem('lf_text');
  if (savedText) { $('scrollText').value = savedText; }
  const savedSpeed = localStorage.getItem('lf_scrollSpeed');
  if (savedSpeed) { $('scrollSpeed').value = savedSpeed; $('scrollSpeedVal').textContent = savedSpeed; }
  const savedColor = localStorage.getItem('lf_staticColor');
  if (savedColor && normalizeHex(savedColor)) $('staticColor').value = normalizeHex(savedColor);
  const savedStrobe = localStorage.getItem('lf_strobeColor');
  if (savedStrobe && normalizeHex(savedStrobe)) $('strobeColor').value = normalizeHex(savedStrobe);
  const savedStrobeSpeed = localStorage.getItem('lf_strobeSpeed');
  if (savedStrobeSpeed) { $('strobeSpeed').value = savedStrobeSpeed; $('strobeSpeedVal').textContent = savedStrobeSpeed + ' ms'; }
  updateByteCount();

  window.addEventListener('resize', () => {
    drawChart($('tempSpark'), liveTemp, '#22d3ee');
    drawChart($('histChart'), histPoints, '#a78bfa', true);
  });
  window.addEventListener('beforeunload', () => {
    if (device?.gatt?.connected) { intentionalDisconnect = true; device.gatt.disconnect(); }
  });
}

/* ───────────────────────── startup ───────────────────────── */
checkEnv();
initUI();
markAvailability();
setStatus('off', 'Disconnected');
offerQuickReconnect();
drawChart($('tempSpark'), [], '#22d3ee');
drawChart($('histChart'), [], '#a78bfa', true);
log('Astra controller is ready.');
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js?v=7').catch(e => log('SW: ' + e.message));
}
