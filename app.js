(() => {
  'use strict';

  const SERVICE = '01931c44-3867-7740-9867-c822cb7df308';
  const PREF_KEY = 'lumifur-control-map-v2';
  const DEFAULT_MAP = {
    face: '01931c44-3867-7427-96ab-8d7ac0ae09fe',
    config: '01931c44-3867-7427-96ab-8d7ac0ae09ff',
    temperature: '01931c44-3867-7b5d-9774-18350e3e27db',
    command: '0195eec3-06d2-7fd4-a561-49493be3ee41',
    temperatureLogs: '0195eec2-ae6e-74a1-bcd5-215e2365477c',
    brightness: '01931c44-3867-7427-96ab-8d7ac0ae09ef',
    metadata: 'cba1d466-344c-4be3-ab3f-189f80dd7599'
  };
  const NAMES = {
    face: 'Выражение лица',
    brightness: 'Яркость',
    config: 'Настройки (6 байт)',
    command: 'Команды',
    temperatureLogs: 'История температуры',
    temperature: 'Температура',
    metadata: 'Сведения о прошивке'
  };
  const EXPRESSIONS = [
    { id: 5, name: 'Обычное' },
    { id: 6, name: 'Румянец' },
    { id: 7, name: 'Полукруглые глаза' },
    { id: 8, name: 'X-глаза' },
    { id: 9, name: 'Косые глаза' },
    { id: 10, name: 'Спираль' },
    { id: 12, name: 'UwU' },
    { id: 28, name: 'Альт-лицо' },
    { id: 31, name: 'Матрица' },
    { id: 32, name: 'Сердитое' }
  ];
  const $ = id => document.getElementById(id);
  const els = {
    connectBtn: $('connectBtn'),
    connectLabel: $('connectLabel'),
    disconnectBtn: $('disconnectBtn'),
    statusDot: $('statusDot'),
    statusText: $('statusText'),
    browserHint: $('browserHint'),
    sceneReadout: $('sceneReadout'),
    scenePreview: $('scenePreview'),
    faceStatus: $('faceStatus'),
    expressionButtons: [...document.querySelectorAll('.expression-button')],
    brightness: $('brightness'),
    brightnessValue: $('brightnessValue'),
    autoBrightness: $('autoBrightness'),
    accelerometer: $('accelerometer'),
    sleepMode: $('sleepMode'),
    aurora: $('aurora'),
    staticColor: $('staticColor'),
    micBoost: $('micBoost'),
    mapping: $('mapping'),
    refreshBtn: $('refreshBtn'),
    clearLogBtn: $('clearLogBtn'),
    telemetry: $('telemetry'),
    log: $('log'),
    toast: $('toast')
  };

  let device = null;
  let server = null;
  let characteristics = [];
  let selected = { ...DEFAULT_MAP, ...loadMap() };
  let values = new Map();
  let selectedFace = 5;
  let appliedFace = null;
  let toastTimer = 0;
  let configTimer = 0;
  let brightnessTimer = 0;
  let writeChain = Promise.resolve();
  const notificationIds = new Set();

  function loadMap() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      const safe = {};
      for (const key of Object.keys(DEFAULT_MAP)) {
        if (typeof saved[key] === 'string') safe[key] = saved[key].toLowerCase();
      }
      return safe;
    } catch {
      return {};
    }
  }

  function notify(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('show'), 2600);
  }

  function log(message) {
    const line = document.createElement('div');
    const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    line.textContent = time + '  ' + message;
    els.log.prepend(line);
  }

  function isConnected() {
    return !!(server && server.connected && device && device.gatt && device.gatt.connected);
  }

  function setStatus(mode, message) {
    document.body.dataset.connection = mode;
    els.statusText.textContent = message;
    els.statusDot.classList.toggle('is-connected', mode === 'connected');
    els.statusDot.classList.toggle('is-busy', mode === 'connecting');
    els.connectLabel.textContent = mode === 'connecting'
      ? 'Ищем маску…'
      : mode === 'connected'
        ? 'Подключено'
        : 'Подключить маску';
    els.connectBtn.disabled = mode === 'connecting' || mode === 'connected';
    els.disconnectBtn.disabled = mode !== 'connected';
    els.connectBtn.hidden = mode === 'connected';
    els.disconnectBtn.hidden = mode !== 'connected';
    els.refreshBtn.disabled = mode !== 'connected';

    const controlsEnabled = mode === 'connected';
    for (const button of els.expressionButtons) button.disabled = !controlsEnabled;
    els.autoBrightness.disabled = !controlsEnabled;
    els.accelerometer.disabled = !controlsEnabled;
    els.sleepMode.disabled = !controlsEnabled;
    els.aurora.disabled = !controlsEnabled;
    els.staticColor.disabled = !controlsEnabled;
    els.micBoost.disabled = !controlsEnabled;
    els.brightness.disabled = !controlsEnabled || els.autoBrightness.checked;
    for (const select of els.mapping.querySelectorAll('select')) select.disabled = !controlsEnabled;

    if (mode !== 'connected') {
      appliedFace = null;
      updateFace(selectedFace, false);
    } else {
      updateFace(selectedFace, appliedFace === selectedFace);
    }
  }

  function updateBrowserHint() {
    if (!window.isSecureContext) {
      els.browserHint.textContent = 'Для Bluetooth открой сайт по HTTPS. Адрес GitHub Pages подходит.';
      return;
    }
    if (!navigator.bluetooth) {
      els.browserHint.textContent = 'Этот браузер не поддерживает Web Bluetooth. Открой сайт в Chrome на Android или Chromium-браузере на компьютере.';
      return;
    }
    els.browserHint.textContent = 'Web Bluetooth доступен. Нажми «Подключить маску», чтобы открыть список рядом находящихся BLE-устройств.';
    if (typeof navigator.bluetooth.getAvailability === 'function') {
      navigator.bluetooth.getAvailability().then(available => {
        if (available === false) els.browserHint.textContent = 'Браузер поддерживает Web Bluetooth, но Bluetooth сейчас недоступен. Проверь Bluetooth на телефоне или компьютере.';
      }).catch(() => {});
    }
  }

  const idOf = ch => String(ch.uuid).toLowerCase();

  function valueOf(ch) {
    return values.get(idOf(ch)) || null;
  }

  function copyView(view) {
    return new DataView(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
  }

  function propertySummary(ch) {
    const p = ch.properties;
    return [p.read && 'R', p.write && 'W', p.writeWithoutResponse && 'WNR', p.notify && 'N', p.indicate && 'I'].filter(Boolean).join('/');
  }

  function labelOf(ch, index) {
    const value = valueOf(ch);
    const bytes = value ? [...new Uint8Array(value.buffer, value.byteOffset, Math.min(6, value.byteLength))].join(',') : '';
    return (index + 1) + '. ' + ch.uuid.slice(0, 8) + '… (' + (propertySummary(ch) || '—') + ')' + (bytes ? ' · ' + bytes : '');
  }

  function choicesFor(key) {
    const suitable = ch => {
      const p = ch.properties;
      const value = valueOf(ch);
      const len = value ? value.byteLength : null;
      if (key === 'face') return !!(p.write || p.writeWithoutResponse) && (len === 1 || len === null);
      if (key === 'brightness') return !!(p.write || p.writeWithoutResponse) && (len === 1 || len === null);
      if (key === 'config') return !!(p.write || p.writeWithoutResponse) && (len >= 4 || len === null);
      if (key === 'command') return !!(p.write || p.writeWithoutResponse);
      if (key === 'temperatureLogs') return !!(p.notify || p.indicate);
      if (key === 'temperature') return !!(p.read || p.notify || p.indicate);
      if (key === 'metadata') return !!p.read;
      return false;
    };
    return characteristics.map((ch, index) => ({ ch, index })).filter(item => suitable(item.ch));
  }

  function drawMapping() {
    els.mapping.replaceChildren();
    for (const key of Object.keys(NAMES)) {
      const row = document.createElement('div');
      row.className = 'map-row';
      const label = document.createElement('label');
      label.textContent = NAMES[key];
      label.htmlFor = 'map-' + key;
      const select = document.createElement('select');
      select.id = 'map-' + key;
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Не выбрано';
      select.append(empty);
      for (const item of choicesFor(key)) {
        const option = document.createElement('option');
        option.value = idOf(item.ch);
        option.textContent = labelOf(item.ch, item.index);
        select.append(option);
      }
      const current = characteristics.some(ch => idOf(ch) === String(selected[key] || '').toLowerCase()) ? selected[key] : '';
      select.value = current;
      select.disabled = !isConnected();
      select.addEventListener('change', async () => {
        selected[key] = select.value;
        try { localStorage.setItem(PREF_KEY, JSON.stringify(selected)); } catch {}
        log(NAMES[key] + ': ' + (select.value || 'сброшено'));
        if (key === 'temperature' && select.value) await subscribeTemperature();
        if (key === 'metadata' && select.value) await readMetadata();
      });
      row.append(label, select);
      els.mapping.append(row);
    }
  }

  function getChar(key) {
    return characteristics.find(ch => idOf(ch) === String(selected[key] || '').toLowerCase()) || null;
  }

  function updateFace(id, applied) {
    const number = Number(id);
    const expression = EXPRESSIONS.find(item => item.id === number);
    els.sceneReadout.textContent = 'ID ' + number;
    els.scenePreview.dataset.view = String(number);
    for (const button of els.expressionButtons) {
      button.setAttribute('aria-pressed', String(!!applied && Number(button.dataset.viewId) === number));
    }
    if (!isConnected()) {
      els.faceStatus.textContent = 'Подключи маску, чтобы управлять выражениями.';
    } else if (applied) {
      els.faceStatus.textContent = 'На маске: ' + (expression ? expression.name : 'выражение ' + number);
    } else {
      els.faceStatus.textContent = 'Нажми на выражение, чтобы отправить его на маску.';
    }
  }

  async function write(key, bytes, label) {
    const task = writeChain.then(async () => {
      const ch = getChar(key);
      if (!isConnected()) {
        notify('Сначала подключи маску');
        return false;
      }
      if (!ch) {
        notify('Канал «' + (label || NAMES[key] || key) + '» не найден. Открой диагностику BLE.');
        return false;
      }
      if (!(ch.properties.write || ch.properties.writeWithoutResponse)) {
        notify('Канал «' + (label || NAMES[key] || key) + '» недоступен для записи');
        return false;
      }
      const data = new Uint8Array(bytes);
      try {
        if (ch.properties.write && typeof ch.writeValueWithResponse === 'function') {
          await ch.writeValueWithResponse(data);
        } else if (ch.properties.writeWithoutResponse && typeof ch.writeValueWithoutResponse === 'function') {
          await ch.writeValueWithoutResponse(data);
        } else if (typeof ch.writeValue === 'function') {
          await ch.writeValue(data);
        } else {
          throw new Error('Браузер не поддерживает запись BLE');
        }
        log((label || NAMES[key] || key) + ': ' + [...data].join(', '));
        return true;
      } catch (error) {
        log('Ошибка записи (' + (label || NAMES[key] || key) + '): ' + error.message);
        notify('Не удалось отправить команду. Проверь соединение с маской.');
        return false;
      }
    });
    writeChain = task.catch(() => false);
    return task;
  }

  function configBytes() {
    return [
      els.autoBrightness.checked,
      els.accelerometer.checked,
      els.sleepMode.checked,
      els.aurora.checked,
      els.staticColor.checked,
      els.micBoost.checked
    ].map(Boolean).map(Number);
  }

  function scheduleConfig() {
    window.clearTimeout(configTimer);
    configTimer = window.setTimeout(() => write('config', configBytes(), 'Настройки'), 120);
  }

  async function applyFace(id) {
    const number = Math.max(0, Math.min(255, Number(id) || 0));
    selectedFace = number;
    updateFace(number, false);
    const success = await write('face', [number], 'Выражение лица');
    if (success) {
      appliedFace = number;
      updateFace(number, true);
      notify('Выражение отправлено');
    }
  }

  function updateBrightness() {
    const value = Number(els.brightness.value);
    els.brightnessValue.textContent = String(value);
    document.documentElement.style.setProperty('--brightness-level', String(Math.round(value / 255 * 100)) + '%');
  }

  function scheduleBrightness() {
    updateBrightness();
    window.clearTimeout(brightnessTimer);
    brightnessTimer = window.setTimeout(async () => {
      const success = await write('brightness', [Number(els.brightness.value)], 'Яркость');
      if (success) notify('Яркость обновлена');
    }, 140);
  }

  async function connect() {
    if (!window.isSecureContext) {
      notify('Открой сайт по HTTPS');
      log('Web Bluetooth требует защищённое соединение HTTPS.');
      return;
    }
    if (!navigator.bluetooth) {
      notify('Открой сайт в браузере с поддержкой Web Bluetooth');
      log('Web Bluetooth недоступен. Подойдут Chrome на Android и Chromium-браузеры на компьютере.');
      return;
    }
    setStatus('connecting', 'Ожидаем выбор устройства');
    log('Открылся системный список BLE-устройств. Ищи Astra или LumiFur_Controller.');
    try {
      const chosen = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [SERVICE]
      });
      device = chosen;
      device.addEventListener('gattserverdisconnected', disconnected);
      setStatus('connecting', 'Подключаем ' + (device.name || 'BLE-устройство') + '…');
      if (!device.gatt) throw new Error('У выбранного устройства нет BLE-подключения.');
      server = await device.gatt.connect();
      let service;
      try {
        service = await server.getPrimaryService(SERVICE);
      } catch {
        const selectedName = device.name || 'без имени';
        if (device.gatt.connected) device.gatt.disconnect();
        throw new Error('Устройство «' + selectedName + '» найдено, но служба LumiFur не найдена. Выбери маску с нужной прошивкой.');
      }
      characteristics = await service.getCharacteristics();
      values = new Map();
      for (const ch of characteristics) {
        if (!ch.properties.read) continue;
        try { values.set(idOf(ch), copyView(await ch.readValue())); } catch {}
      }
      drawMapping();
      setStatus('connected', (device.name || 'LumiFur_Controller') + ' · подключено');
      log('Подключено: ' + (device.name || 'LumiFur_Controller') + ' · каналов: ' + characteristics.length);
      notify('Маска подключена');
      await initialRead();
    } catch (error) {
      if (error && error.name === 'NotFoundError') {
        setStatus('disconnected', 'Не подключено');
        log('Выбор устройства отменён или системный список оказался пустым.');
        notify('Список пуст? Открой подсказку ниже и проверь Bluetooth.');
        return;
      }
      if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
      device = null;
      server = null;
      characteristics = [];
      values = new Map();
      els.mapping.replaceChildren();
      setStatus('disconnected', 'Не подключено');
      const message = error && error.message ? error.message : 'Неизвестная ошибка Bluetooth';
      log('Ошибка подключения: ' + message);
      notify(message.length > 54 ? 'Не удалось подключиться. См. диагностику BLE.' : message);
    }
  }

  function disconnected() {
    window.clearTimeout(configTimer);
    window.clearTimeout(brightnessTimer);
    server = null;
    device = null;
    characteristics = [];
    values = new Map();
    notificationIds.clear();
    els.mapping.replaceChildren();
    els.telemetry.textContent = 'Температура: —';
    setStatus('disconnected', 'Не подключено');
    log('Bluetooth отключён');
  }

  function disconnect() {
    if (device && device.gatt && device.gatt.connected) {
      device.gatt.disconnect();
    } else {
      disconnected();
    }
  }

  async function readValue(ch) {
    const value = copyView(await ch.readValue());
    values.set(idOf(ch), value);
    return value;
  }

  async function initialRead() {
    const face = getChar('face');
    if (face && face.properties.read) {
      try {
        const value = await readValue(face);
        if (value.byteLength >= 1) {
          selectedFace = value.getUint8(0);
          appliedFace = selectedFace;
          updateFace(selectedFace, true);
        }
      } catch (error) { log('Выражение не прочитано: ' + error.message); }
    }
    const brightness = getChar('brightness');
    if (brightness && brightness.properties.read) {
      try {
        const value = await readValue(brightness);
        if (value.byteLength >= 1) {
          els.brightness.value = String(value.getUint8(0));
          updateBrightness();
        }
      } catch (error) { log('Яркость не прочитана: ' + error.message); }
    }
    const config = getChar('config');
    if (config && config.properties.read) {
      try {
        const value = new Uint8Array((await readValue(config)).buffer);
        if (value.length >= 4) {
          const inputs = [els.autoBrightness, els.accelerometer, els.sleepMode, els.aurora, els.staticColor, els.micBoost];
          for (let index = 0; index < Math.min(inputs.length, value.length); index++) inputs[index].checked = value[index] !== 0;
          els.brightness.disabled = !isConnected() || els.autoBrightness.checked;
        }
      } catch (error) { log('Настройки не прочитаны: ' + error.message); }
    }
    if (getChar('temperature')) await subscribeTemperature();
    if (getChar('metadata')) await readMetadata();
    drawMapping();
  }

  async function subscribeTemperature() {
    const ch = getChar('temperature');
    if (!ch || !(ch.properties.notify || ch.properties.indicate)) return;
    if (notificationIds.has(idOf(ch))) return;
    try {
      await ch.startNotifications();
      ch.addEventListener('characteristicvaluechanged', event => {
        const value = event.target.value;
        if (value && value.byteLength >= 2) {
          els.telemetry.textContent = 'Температура: ' + (value.getInt16(0, true) / 10).toFixed(1) + ' °C';
        }
      });
      notificationIds.add(idOf(ch));
      log('Получение температуры включено');
    } catch (error) {
      log('Температура: ' + error.message);
    }
  }

  async function readMetadata() {
    const ch = getChar('metadata');
    if (!ch || !ch.properties.read) return;
    try {
      const value = await readValue(ch);
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      const decoded = new TextDecoder().decode(bytes).replace(/\0+$/, '');
      log('Прошивка: ' + decoded.slice(0, 240));
    } catch (error) {
      log('Метаданные: ' + error.message);
    }
  }

  async function refreshValues() {
    if (!isConnected()) return;
    for (const ch of characteristics) {
      if (ch.properties.read) {
        try { await readValue(ch); } catch {}
      }
    }
    drawMapping();
    await initialRead();
    log('Данные обновлены');
    notify('Данные обновлены');
  }

  els.connectBtn.addEventListener('click', connect);
  els.disconnectBtn.addEventListener('click', disconnect);
  els.expressionButtons.forEach(button => {
    button.addEventListener('click', () => applyFace(Number(button.dataset.viewId)));
  });
  els.brightness.addEventListener('input', scheduleBrightness);
  els.autoBrightness.addEventListener('change', () => {
    els.brightness.disabled = !isConnected() || els.autoBrightness.checked;
    scheduleConfig();
  });
  for (const id of ['accelerometer', 'sleepMode', 'aurora', 'staticColor', 'micBoost']) {
    $(id).addEventListener('change', scheduleConfig);
  }
  els.refreshBtn.addEventListener('click', refreshValues);
  els.clearLogBtn.addEventListener('click', () => els.log.replaceChildren());

  setStatus('disconnected', 'Не подключено');
  updateBrowserHint();
  updateBrightness();
  updateFace(selectedFace, false);

  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js?v=5').catch(error => {
      log('Офлайн-кэш недоступен: ' + error.message);
    });
  }
})();

