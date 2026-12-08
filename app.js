(() => {
  'use strict';
  const SERVICE = '01931c44-3867-7740-9867-c822cb7df308';
  const PREF_KEY = 'lumifur-control-map-v1';
  const DEFAULT_MAP = {
    face: '01931c44-3867-7427-96ab-8d7ac0ae09fe',
    config: '01931c44-3867-7427-96ab-8d7ac0ae09ff',
    temperature: '01931c44-3867-7b5d-9774-18350e3e27db',
    command: '0195eec3-06d2-7fd4-a561-49493be3ee41',
    temperatureLogs: '0195eec2-ae6e-74a1-bcd5-215e2365477c',
    brightness: '01931c44-3867-7427-96ab-8d7ac0ae09ef',
    metadata: 'cba1d466-344c-4be3-ab3f-189f80dd7599'
  };
  const names = {
    face: 'Выражение лица', brightness: 'Яркость', config: 'Настройки (6 байт)',
    command: 'Команды', temperatureLogs: 'История температуры', temperature: 'Температура', metadata: 'Сведения о прошивке'
  };
  const els = Object.fromEntries(['connectBtn','statusDot','statusText','sceneInput','sceneReadout','scenePreview','prevScene','nextScene','applyScene','brightness','brightnessValue','autoBrightness','accelerometer','sleepMode','aurora','staticColor','micBoost','mapping','log','refreshBtn','disconnectBtn','toast'].map(id => [id, document.getElementById(id)]));
  let device = null, server = null, chars = [], toastTimer = 0, configTimer = 0;
  let selected = { ...DEFAULT_MAP, ...loadMap() };
  const log = message => { const line = document.createElement('div'); line.textContent = `${new Date().toLocaleTimeString()}  ${message}`; els.log.prepend(line); };
  function notify(message) { els.toast.textContent = message; els.toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200); }
  function setStatus(connected, message) { els.statusDot.classList.toggle('on', connected); els.statusText.textContent = message; els.connectBtn.disabled = connected; els.refreshBtn.disabled = !connected; els.disconnectBtn.disabled = !connected; }
  function loadMap() { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } }
  const idOf = ch => ch.uuid.toLowerCase();
  function propertySummary(ch) { const p = ch.properties; return [p.read && 'R', p.write && 'W', p.writeWithoutResponse && 'WNR', p.notify && 'N', p.indicate && 'I'].filter(Boolean).join('/'); }
  function labelOf(ch, index) { const val = ch.lastValue ? ` · ${[...new Uint8Array(ch.lastValue.buffer)].slice(0, 6).join(',')}` : ''; return `${index + 1}. ${ch.uuid.slice(0, 8)}… (${propertySummary(ch) || '—'})${val}`; }
  function choicesFor(key) {
    const suitable = ch => {
      const p = ch.properties, len = ch.lastValue?.byteLength;
      if (key === 'face') return !!(p.write || p.writeWithoutResponse) && (len === 1 || len == null);
      if (key === 'brightness') return !!(p.write || p.writeWithoutResponse) && (len === 1 || len == null);
      if (key === 'config') return !!(p.write || p.writeWithoutResponse) && (len >= 4 || len == null);
      if (key === 'command') return !!(p.write || p.writeWithoutResponse);
      if (key === 'temperatureLogs') return !!(p.notify || p.indicate);
      if (key === 'temperature') return !!(p.read || p.notify || p.indicate);
      if (key === 'metadata') return !!p.read;
      return false;
    };
    return chars.map((ch,index) => ({ch,index})).filter(x => suitable(x.ch));
  }
  function drawMapping() {
    els.mapping.replaceChildren();
    for (const key of Object.keys(names)) {
      const row = document.createElement('div'); row.className = 'map-row';
      const label = document.createElement('label'); label.textContent = names[key]; label.htmlFor = `map-${key}`;
      const select = document.createElement('select'); select.id = `map-${key}`;
      const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Не выбрано'; select.append(empty);
      for (const {ch,index} of choicesFor(key)) { const option = document.createElement('option'); option.value = idOf(ch); option.textContent = labelOf(ch,index); select.append(option); }
      select.value = chars.some(c => idOf(c) === selected[key]) ? selected[key] : '';
      select.addEventListener('change', async () => { selected[key] = select.value; localStorage.setItem(PREF_KEY, JSON.stringify(selected)); log(`${names[key]}: ${select.value || 'сброшено'}`); if (key === 'temperature' && select.value) await subscribeTemperature(); if (key === 'metadata' && select.value) await readMetadata(); });
      row.append(label, select); els.mapping.append(row);
    }
  }
  function getChar(key) { return chars.find(c => idOf(c) === selected[key]); }
  async function connect() {
    if (!navigator.bluetooth) { notify('Нужен браузер с поддержкой Web Bluetooth'); log('Web Bluetooth недоступен. Попробуйте Chrome или Edge на Android/компьютере.'); return; }
    try {
      // Firmware builds may advertise a user-chosen name (for example, "Astra").
      // Let the browser show nearby BLE devices, then validate the LumiFur GATT service.
      device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [SERVICE] });
      device.addEventListener('gattserverdisconnected', disconnected);
      setStatus(false, 'Подключение…'); server = await device.gatt.connect();
      let service;
      try { service = await server.getPrimaryService(SERVICE); }
      catch { device.gatt.disconnect(); throw new Error(`Устройство «${device.name || 'без имени'}» видно по Bluetooth, но служба LumiFur не найдена. Проверьте прошивку.`); }
      chars = await service.getCharacteristics();
      for (const ch of chars) { if (ch.properties.read) { try { ch.lastValue = await ch.readValue(); } catch { /* характеристика могла отключить чтение */ } } }
      drawMapping(); setStatus(true, device.name || 'LumiFur подключён'); log(`Подключено: ${device.name || 'LumiFur_Controller'} · обнаружено каналов: ${chars.length}`); notify('Маска подключена');
      await initialRead();
    } catch (error) { setStatus(false, 'Не подключено'); if (error.name !== 'NotFoundError') { log(`Ошибка: ${error.message}`); notify('Не удалось подключиться'); } }
  }
  function disconnected() { server = null; chars = []; setStatus(false, 'Не подключено'); log('Bluetooth отключён'); }
  async function disconnect() { if (device?.gatt?.connected) device.gatt.disconnect(); else disconnected(); }
  async function write(key, bytes, label = names[key] || key) {
    const ch = getChar(key); if (!ch) { notify(`Сначала укажи канал «${label}» в диагностике`); document.querySelector('.diagnostics').open = true; return false; }
    if (!(ch.properties.write || ch.properties.writeWithoutResponse)) { notify(`Канал «${label}» недоступен для записи`); return false; }
    try { await ch.writeValue(new Uint8Array(bytes)); log(`${label}: ${[...bytes].join(', ')}`); return true; }
    catch (error) { log(`Ошибка записи (${label}): ${error.message}`); notify('Не удалось отправить команду'); return false; }
  }
  function configBytes() { return [els.autoBrightness.checked, els.accelerometer.checked, els.sleepMode.checked, els.aurora.checked, els.staticColor.checked, els.micBoost.checked].map(Boolean).map(Number); }
  function sendConfig() { clearTimeout(configTimer); configTimer = setTimeout(() => write('config', configBytes(), 'Настройки'), 100); }
  async function initialRead() {
    const face = getChar('face'); if (face?.properties.read) try { els.sceneInput.value = (await face.readValue()).getUint8(0); updateFace(); } catch {}
    const bright = getChar('brightness'); if (bright?.properties.read) try { els.brightness.value = (await bright.readValue()).getUint8(0); updateBrightness(); } catch {}
    const config = getChar('config'); if (config?.properties.read) try {
      const value = new Uint8Array((await config.readValue()).buffer);
      if (value.length >= 4) {
        [els.autoBrightness, els.accelerometer, els.sleepMode, els.aurora, els.staticColor, els.micBoost].forEach((input, i) => { if (i < value.length) input.checked = value[i] !== 0; });
      }
    } catch (error) { log(`Настройки не прочитаны: ${error.message}`); }
    if (getChar('temperature')) await subscribeTemperature(); if (getChar('metadata')) await readMetadata();
  }
  function updateFace() { els.sceneReadout.textContent = `ID ${els.sceneInput.value || 0}`; const phase = (+els.sceneInput.value || 0) % 4; els.scenePreview.dataset.face = String(phase); }
  async function applyFace() { const n = Math.min(255, Math.max(0, Number(els.sceneInput.value) || 0)); els.sceneInput.value = n; if (await write('face', [n], 'Выражение лица')) notify(`Отправлен ID ${n}`); updateFace(); }
  function updateBrightness() { const n = Number(els.brightness.value); els.brightnessValue.textContent = n; document.documentElement.style.setProperty('--brightness', `${Math.round(n/255*100)}%`); }
  async function sendBrightness() { await write('brightness', [Number(els.brightness.value)], 'Яркость'); }
  let brightnessTimer = 0;
  els.connectBtn.addEventListener('click', connect); els.disconnectBtn.addEventListener('click', disconnect);
  els.applyScene.addEventListener('click', applyFace); els.sceneInput.addEventListener('input', updateFace);
  els.prevScene.addEventListener('click', () => { els.sceneInput.value = Math.max(0, Number(els.sceneInput.value)-1); updateFace(); applyFace(); });
  els.nextScene.addEventListener('click', () => { els.sceneInput.value = Math.min(255, Number(els.sceneInput.value)+1); updateFace(); applyFace(); });
  els.brightness.addEventListener('input', () => { updateBrightness(); clearTimeout(brightnessTimer); brightnessTimer = setTimeout(sendBrightness, 160); });
  for (const id of ['autoBrightness','accelerometer','sleepMode','aurora','staticColor','micBoost']) document.getElementById(id).addEventListener('change', sendConfig);
  els.refreshBtn.addEventListener('click', async () => { for (const ch of chars) if (ch.properties.read) try { ch.lastValue = await ch.readValue(); } catch {} drawMapping(); await initialRead(); log('Данные обновлены'); });
  async function subscribeTemperature() { const ch = getChar('temperature'); if (!ch || !(ch.properties.notify || ch.properties.indicate)) return; try { await ch.startNotifications(); ch.addEventListener('characteristicvaluechanged', e => { const value = e.target.value; log(`Температура · ${(value.getInt16(0, true) / 10).toFixed(1)} °C`); }); } catch (error) { log(`Температура: ${error.message}`); } }
  async function readMetadata() { const ch = getChar('metadata'); if (!ch?.properties.read) return; try { const bytes = new Uint8Array((await ch.readValue()).buffer); const decoded = new TextDecoder().decode(bytes).replace(/\0+$/,''); log(`Прошивка: ${decoded.slice(0,240)}`); } catch (error) { log(`Метаданные: ${error.message}`); } }
  if (!window.isSecureContext) { els.statusText.textContent = 'Нужен HTTPS'; log('Откройте страницу по HTTPS. GitHub Pages обеспечивает защищённое соединение.'); }
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(error => log(`Офлайн-кэш недоступен: ${error.message}`));
  updateFace(); updateBrightness();
})();

