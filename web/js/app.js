import { GAMES, getGame } from './games/registry.js';
import { HostNet, GuestNet } from './net.js';

const COLORS = ['#e5484d', '#3b82f6', '#22c55e', '#f59e0b'];
const $ = (id) => document.getElementById(id);

let ws = null;
let wantReconnect = false;
let reconnectTimer = null;
let me = { pid: null, name: '' };
let code = null;
let room = null;
let tunnelUrl = null;
let lanUrl = null;
let directUrls = [];
let screen = 'home';
let game = null;
let players = [];
let mySeat = -1;
let gameState = null;
let over = null;
let net = null;
let stateSeq = 0;
let lastSeq = 0;
let peerModes = new Map();
let myMode = 'relay';
let pickGame = null;
let toastTimer = null;
let cloudMode = false;

const urlRoom = (new URLSearchParams(location.search).get('room') || '')
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '')
  .slice(0, 4);

async function fetchApi(url, options, tries = 3) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, options);
      if ([502, 503, 504].includes(r.status) && i < tries - 1) {
        await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
        continue;
      }
      return r;
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
    }
  }
  throw lastErr || new Error('network error');
}

function applyRoom(r) {
  if (!r) return;
  room = r;
  if (r.public_url) tunnelUrl = r.public_url;
  if (r.direct_urls) directUrls = r.direct_urls;
}

function isHost() {
  return !!(room && room.host === me.pid);
}

function isCaptain() {
  return !!(room && room.host_only && room.captain === me.pid);
}

function canManage() {
  if (!room) return false;
  if (room.host_only) return room.captain ? room.captain === me.pid : isHost();
  return isHost();
}

function rosterPlayers() {
  const list = room && room.players ? room.players : [];
  return list.filter((p) => p.playing !== false && (!room.host_only || p.pid !== room.host));
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function homeHint(text, bad = false) {
  const el = $('home-hint');
  el.textContent = text || '';
  el.classList.toggle('bad', !!bad);
}

function badge(text, cls = '') {
  const b = document.createElement('span');
  b.className = 'badge ' + cls;
  b.textContent = text;
  return b;
}

function toggleScreens() {
  $('screen-home').classList.toggle('hidden', screen !== 'home');
  $('screen-room').classList.toggle('hidden', screen !== 'room');
  $('screen-game').classList.toggle('hidden', screen !== 'game');
}

function cleanName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Игрок';
}

async function onCreate() {
  const name = cleanName($('name-input').value);
  localStorage.setItem('mg_name', name);
  $('name-input').value = name;
  homeHint('');
  const btn = $('btn-create');
  btn.disabled = true;
  try {
    const r = await fetchApi('/api/rooms', { method: 'POST' });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!r.ok || !data || !data.code) throw new Error('HTTP ' + r.status + ' ' + text.slice(0, 80));
    startSession(data.code, name);
  } catch (e) {
    homeHint('Не удалось создать комнату: ' + (e && e.message ? e.message : e), true);
  } finally {
    btn.disabled = false;
  }
}

async function onJoin() {
  const roomCode = $('code-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (roomCode.length !== 4) {
    homeHint('Введите код комнаты из 4 символов.', true);
    return;
  }
  const nameInput = $('name-input');
  const name = cleanName(nameInput.value);
  localStorage.setItem('mg_name', name);
  nameInput.value = name;
  homeHint('');
  const btn = $('btn-join');
  btn.disabled = true;
  try {
    const r = await fetchApi('/api/rooms/' + roomCode);
    const text = await r.text();
    if (r.status === 404) {
      homeHint('Комната не найдена. Проверьте код.', true);
      return;
    }
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!r.ok || !data) throw new Error('HTTP ' + r.status + ' ' + text.slice(0, 80));
    const savedPid = sessionStorage.getItem('mg_pid_' + roomCode);
    if (data.exists && data.status === 'playing' && !savedPid) {
      homeHint('В этой комнате уже идёт игра. Дождитесь окончания или попросите хоста вернуться в лобби.', true);
      return;
    }
    startSession(roomCode, name);
  } catch (e) {
    homeHint('Не удалось подключиться к серверу: ' + (e && e.message ? e.message : e), true);
  } finally {
    btn.disabled = false;
  }
}

function startSession(roomCode, name) {
  code = roomCode.toUpperCase();
  me.name = name;
  let pid = sessionStorage.getItem('mg_pid_' + code);
  if (!pid) {
    pid =
      globalThis.crypto && crypto.randomUUID
        ? crypto.randomUUID()
        : 'p' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem('mg_pid_' + code, pid);
  }
  me.pid = pid;
  history.replaceState(null, '', '/?room=' + code);
  wantReconnect = true;
  lastSeq = 0;
  stateSeq = 0;
  cleanupGame();
  room = null;
  pickGame = null;
  connectWS();
  if (screen === 'home') homeHint('Подключаюсь к комнате…');
}

function connectWS() {
  clearTimeout(reconnectTimer);
  if (!code || !wantReconnect) return;
  let sock;
  try {
    sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  } catch (e) {
    scheduleReconnect();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    wsSend({ type: 'hello', code, pid: me.pid, name: me.name });
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    handleServer(msg);
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    scheduleReconnect();
    if (wantReconnect && screen === 'home') {
      homeHint('Не удалось подключиться к серверу. Повторяю попытку…', true);
    }
  };
  sock.onerror = () => {};
}

function scheduleReconnect() {
  if (!wantReconnect) return;
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectWS, 1500);
}

function wsSend(obj) {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {}
  }
  return false;
}

function sendSignal(to, data) {
  wsSend({ type: 'signal', to, data });
}

function sendRelay(to, data) {
  wsSend({ type: 'relay', to, data });
}

function handleServer(msg) {
  const t = msg && msg.type;
  if (t === 'welcome') {
    applyRoom(msg.room);
    const host = isHost();
    if (room.status === 'playing') {
      if (host) {
        if (!gameState) {
          wsSend({ type: 'toLobby' });
        } else {
          toggleScreens();
          renderSide();
        }
      } else if (!game && !gameState) {
        const g = getGame(room.game);
        if (g) {
          cleanupGame();
          game = g;
          players = rosterPlayers().map((p) => ({ pid: p.pid, name: p.name }));
          mySeat = players.findIndex((p) => p.pid === me.pid);
          lastSeq = 0;
          setupGuestNet();
          showGame();
        }
      } else {
        toggleScreens();
        renderSide();
      }
    } else {
      cleanupGame();
      showRoom();
    }
    return;
  }
  if (t === 'room') {
    applyRoom(msg.room);
    if (pickGame && room.game === pickGame) pickGame = null;
    if (room.status === 'lobby') {
      if (screen !== 'room') {
        cleanupGame();
        showRoom();
      } else {
        renderRoom();
        updateTunnelUI();
      }
    } else if (screen === 'game') {
      if (game && gameState) renderGame();
      else renderSide();
    }
    return;
  }
  if (t === 'started') {
    if (msg.room) applyRoom(msg.room);
    onStarted(msg);
    return;
  }
  if (t === 'lobby') {
    applyRoom(msg.room);
    cleanupGame();
    showRoom();
    return;
  }
  if (t === 'signal') {
    if (!net) return;
    if (net instanceof HostNet) net.handleSignal(msg.from, msg.data);
    else if (msg.from === (room && room.host)) net.handleSignal(msg.data);
    return;
  }
  if (t === 'relay') {
    if (screen !== 'game') return;
    if (net instanceof HostNet) onHostMessage(msg.from, msg.data);
    else if (msg.from === (room && room.host)) onGuestMessage(msg.data);
    return;
  }
  if (t === 'tunnel') {
    const prev = tunnelUrl;
    tunnelUrl = msg.url;
    if (isHost() && prev && msg.url && prev !== msg.url) {
      toast('Ссылка обновилась — отправьте друзьям новую');
    }
    if (screen === 'room') {
      renderRoom();
      updateTunnelUI();
    }
    return;
  }
  if (t === 'roomClosed') {
    const reason = msg.reason || 'Комната закрыта';
    goHome();
    homeHint(reason, true);
    toast(reason);
    return;
  }
  if (t === 'left') {
    goHome();
    return;
  }
  if (t === 'error') {
    const message = msg.message || 'Ошибка';
    if (!room || screen === 'home') {
      wantReconnect = false;
      goHome();
      homeHint(message, true);
    } else {
      toast(message);
    }
    return;
  }
}

function onStarted(msg) {
  const g = getGame(msg.game);
  if (!g) {
    toast('Неизвестная игра');
    return;
  }
  cleanupGame();
  game = g;
  players = (msg.players || []).map((p) => ({ pid: p.pid, name: p.name }));
  mySeat = players.findIndex((p) => p.pid === me.pid);
  over = null;
  stateSeq = 0;
  lastSeq = 0;
  if (isHost()) {
    gameState = game.createState(players.length);
    setupHostNet();
    showGame();
    hostBroadcastState();
  } else {
    gameState = null;
    setupGuestNet();
    showGame();
  }
}

function cleanupGame() {
  if (net) {
    try {
      net.destroy();
    } catch {}
    net = null;
  }
  game = null;
  gameState = null;
  over = null;
  players = [];
  mySeat = -1;
  stateSeq = 0;
  lastSeq = 0;
  peerModes = new Map();
  myMode = 'relay';
  const board = $('game-board');
  if (board) board.replaceChildren();
}

function setupHostNet() {
  net = new HostNet({
    sendSignal,
    sendRelay,
    onMessage: onHostMessage,
    onStateChange: (pid, mode) => {
      peerModes.set(pid, mode);
      if (screen === 'game') renderSide();
    },
    onPeerOffer: (pid) => {
      if (screen === 'game' && gameState) hostSendStateTo(pid);
    },
  });
  for (const p of players) {
    if (p.pid !== me.pid) net.ensurePeer(p.pid);
  }
}

function setupGuestNet() {
  myMode = 'relay';
  net = new GuestNet({
    hostPid: room ? room.host : null,
    sendSignal,
    sendRelay,
    onMessage: (from, data) => onGuestMessage(data),
    onStateChange: (pid, mode) => {
      myMode = mode;
      if (screen === 'game') renderSide();
    },
  });
  net.connect();
}

function stateMessage() {
  return { t: 'state', seq: stateSeq, state: gameState, over };
}

function hostSendStateTo(pid) {
  if (!(net instanceof HostNet) || !game || !gameState) return;
  net.send(pid, stateMessage());
}

function hostBroadcastState() {
  if (!game || !gameState) return;
  over = game.isOver(gameState);
  stateSeq++;
  if (net instanceof HostNet) {
    for (const p of players) {
      if (p.pid === me.pid) continue;
      net.send(p.pid, stateMessage());
    }
  }
  if (screen === 'game') renderGame();
}

function hostApply(seat, action) {
  if (!game || !gameState || over) return;
  if (seat < 0) return;
  const next = game.applyAction(gameState, seat, action);
  if (!next) return;
  gameState = next;
  hostBroadcastState();
}

function onHostMessage(pid, data) {
  if (!(net instanceof HostNet) || screen !== 'game') return;
  if (!data) return;
  if (data.t === 'control') {
    if (data.action === 'restart' && room && room.host_only && room.captain === pid) {
      restartGame();
    }
    return;
  }
  if (data.t !== 'action') return;
  const seat = players.findIndex((p) => p.pid === pid);
  if (seat < 0) return;
  hostApply(seat, data.action);
}

function onGuestMessage(data) {
  if (!data || data.t !== 'state') return;
  if (data.seq <= lastSeq) return;
  lastSeq = data.seq;
  gameState = data.state;
  over = data.over || null;
  if (screen === 'game') renderGame();
}

function sendAction(action) {
  if (!game || over) return;
  if (isHost()) {
    hostApply(mySeat, action);
    return;
  }
  if (net instanceof GuestNet) net.send({ t: 'action', action });
}

function restartGame() {
  if (!isHost() || !game || !gameState) return;
  gameState = game.createState(players.length);
  over = null;
  hostBroadcastState();
}

function requestRestart() {
  if (!canManage() || !game) return;
  if (isHost()) {
    restartGame();
    return;
  }
  if (net instanceof GuestNet) net.send({ t: 'control', action: 'restart' });
}

function inviteLink() {
  const base = tunnelUrl || lanUrl || location.origin;
  return base.replace(/\/+$/, '') + '/?room=' + code;
}

function updateTunnelUI() {
  const statusEl = $('tunnel-status');
  const btn = $('btn-tunnel');
  const hint = $('tunnel-hint');
  if (!statusEl) return;
  const host = isHost();
  hint.classList.remove('bad');
  const refreshBtn = $('btn-tunnel-refresh');
  if (refreshBtn) refreshBtn.classList.toggle('hidden', !(host && tunnelUrl));
  if (cloudMode) {
    statusEl.textContent = 'через интернет';
    statusEl.classList.add('ok');
    btn.classList.add('hidden');
    if (refreshBtn) refreshBtn.classList.add('hidden');
    hint.classList.remove('bad');
    hint.textContent = 'Сервер доступен в интернете — просто отправьте другу ссылку. Ему нужен только браузер.';
    const cloudBlock = $('direct-block');
    if (cloudBlock) cloudBlock.classList.add('hidden');
    const cloudLink = $('invite-link');
    if (cloudLink) cloudLink.textContent = inviteLink();
    return;
  }
  if (tunnelUrl) {
    statusEl.textContent = 'активен';
    statusEl.classList.add('ok');
    btn.classList.add('hidden');
    hint.textContent = 'Ссылка «Пригласить» работает через интернет. Бесплатный туннель иногда меняет адрес: если у друга «no tunnel here» — нажмите «Обновить ссылку» или используйте прямую ссылку ниже.';
  } else {
    statusEl.textContent = 'не включён';
    statusEl.classList.remove('ok');
    btn.disabled = false;
    btn.textContent = 'Включить туннель';
    btn.classList.toggle('hidden', !host);
    hint.textContent = host
      ? 'Для игры через интернет нажмите «Включить туннель» — ссылка появится через несколько секунд. Если друг в Radmin VPN или с вами в одной Wi‑Fi, можно играть по прямой ссылке ниже.'
      : 'Хост ещё не включил туннель. Если вы с ним в Radmin VPN или одной Wi‑Fi, откройте прямую ссылку.';
  }
  const linkEl = $('invite-link');
  if (linkEl) linkEl.textContent = inviteLink();
  const block = $('direct-block');
  const list = $('direct-links');
  if (block && list) {
    list.replaceChildren();
    const urls = directUrls.length ? directUrls : lanUrl && code ? [lanUrl.replace(/\/+$/, '') + '/?room=' + code] : [];
    block.classList.toggle('hidden', !urls.length || !code);
    for (const url of urls) {
      const row = document.createElement('div');
      row.className = 'invite-row';
      let hostName = '';
      try {
        hostName = new URL(url).hostname;
      } catch {}
      const label = document.createElement('span');
      label.className = 'muted';
      label.textContent = hostName.startsWith('26.') ? 'Radmin VPN:' : 'Локальная сеть:';
      const codeEl = document.createElement('code');
      codeEl.textContent = url;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghost';
      btn.textContent = 'Копировать';
      btn.addEventListener('click', () => copyText(url));
      row.append(label, codeEl, btn);
      list.appendChild(row);
    }
  }
}

async function startTunnel() {
  if (cloudMode || tunnelUrl) return;
  const btn = $('btn-tunnel');
  const hint = $('tunnel-hint');
  btn.disabled = true;
  hint.classList.remove('bad');
  hint.textContent = 'Запускаем туннель…';
  try {
    for (let i = 0; i < 80; i++) {
      let data;
      try {
        const r = await fetch('/api/tunnel', { method: 'POST' });
        data = await r.json();
      } catch (e) {
        await new Promise((res) => setTimeout(res, 1500));
        continue;
      }
      if (data.url) {
        tunnelUrl = data.url;
        renderRoom();
        updateTunnelUI();
        return;
      }
      if (data.error) {
        hint.textContent = data.error;
        hint.classList.add('bad');
        btn.disabled = false;
        return;
      }
      if (data.stage === 'download') {
        hint.textContent = 'Первый запуск: скачиваем cloudflared.exe (около 40 МБ)…';
      } else {
        hint.textContent = 'Запускаем туннель… это может занять несколько секунд.';
      }
      await new Promise((res) => setTimeout(res, 1500));
    }
    hint.textContent = 'Туннель не ответил. Проверьте интернет и попробуйте ещё раз.';
    hint.classList.add('bad');
    btn.disabled = false;
  } catch (e) {
    hint.textContent = 'Ошибка сети при запуске туннеля.';
    hint.classList.add('bad');
    btn.disabled = false;
  }
}

async function restartTunnelLink() {
  if (cloudMode) return;
  const btn = $('btn-tunnel-refresh');
  const hint = $('tunnel-hint');
  const old = tunnelUrl;
  if (btn) btn.disabled = true;
  hint.classList.remove('bad');
  hint.textContent = 'Пересоздаём туннель…';
  try {
    await fetch('/api/tunnel/restart', { method: 'POST' });
  } catch {}
  tunnelUrl = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    try {
      const r = await fetch('/api/tunnel', { method: 'POST' });
      const data = await r.json();
      if (data.url && data.url !== old) {
        tunnelUrl = data.url;
        renderRoom();
        updateTunnelUI();
        toast('Новая ссылка готова');
        if (btn) btn.disabled = false;
        return;
      }
      if (data.url && data.url === old) {
        tunnelUrl = data.url;
        renderRoom();
        updateTunnelUI();
        if (btn) btn.disabled = false;
        return;
      }
      if (data.error) {
        hint.textContent = data.error;
        hint.classList.add('bad');
        if (btn) btn.disabled = false;
        return;
      }
    } catch {}
  }
  hint.textContent = 'Не удалось обновить туннель. Попробуйте ещё раз или используйте прямую ссылку.';
  hint.classList.add('bad');
  if (btn) btn.disabled = false;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Скопировано');
    return;
  } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast('Скопировано');
  } catch {
    toast('Не удалось скопировать');
  }
  ta.remove();
}

function showHome() {
  screen = 'home';
  toggleScreens();
}

function showRoom() {
  screen = 'room';
  toggleScreens();
  renderRoom();
  updateTunnelUI();
}

function showGame() {
  screen = 'game';
  toggleScreens();
  $('game-title').textContent = game ? game.title : '';
  $('game-code').textContent = code || (room && room.code) || '';
  renderGame();
}

function goHome() {
  wantReconnect = false;
  clearTimeout(reconnectTimer);
  if (net) {
    try {
      net.destroy();
    } catch {}
    net = null;
  }
  if (ws) {
    const old = ws;
    ws = null;
    try {
      old.close();
    } catch {}
  }
  cleanupGame();
  room = null;
  code = null;
  pickGame = null;
  screen = 'home';
  history.replaceState(null, '', location.pathname);
  toggleScreens();
}

function leaveRoom() {
  if (!code) {
    goHome();
    return;
  }
  wantReconnect = false;
  if (ws && ws.readyState === 1) {
    wsSend({ type: 'leave' });
    setTimeout(() => {
      if (screen !== 'home') goHome();
    }, 700);
  } else {
    goHome();
  }
}

function renderRoom() {
  if (!room) return;
  $('room-code').textContent = room.code;
  $('invite-code').textContent = room.code;
  const roster = rosterPlayers();
  const seatIndex = new Map(roster.map((p, i) => [p.pid, i]));
  const list = $('room-players');
  list.replaceChildren();
  room.players.forEach((p) => {
    const observer = !!room.host_only && p.pid === room.host;
    const row = document.createElement('div');
    row.className = 'player-chip' + (p.online ? '' : ' offline') + (observer ? ' observer' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = observer
      ? '#64748b'
      : COLORS[(seatIndex.has(p.pid) ? seatIndex.get(p.pid) : 0) % COLORS.length];
    row.appendChild(dot);
    const name = document.createElement('span');
    name.className = 'pname';
    name.textContent = p.name + (p.pid === me.pid ? ' (вы)' : '');
    row.appendChild(name);
    if (p.host) row.appendChild(badge(observer ? 'хост · наблюдает' : 'хост'));
    if (room.host_only && p.pid === room.captain) row.appendChild(badge('капитан', 'captain'));
    if (!p.online) row.appendChild(badge('не в сети', 'bad'));
    list.appendChild(row);
  });
  $('player-count').textContent = roster.length + '/4';

  const hostOnlyWrap = $('host-only-wrap');
  if (hostOnlyWrap) {
    const showToggle = isHost() && room.status === 'lobby';
    hostOnlyWrap.classList.toggle('hidden', !showToggle);
    if (showToggle) {
      const toggle = $('host-only-toggle');
      const onlyHint = $('host-only-hint');
      const guests = room.players.filter((p) => p.pid !== room.host).length;
      const captainPlayer = room.host_only && room.captain
        ? room.players.find((p) => p.pid === room.captain)
        : null;
      toggle.checked = !!room.host_only;
      toggle.disabled = !!room.host_only && guests >= 4;
      if (toggle.disabled) {
        onlyHint.textContent = 'Нельзя вернуться в игру: уже 4 игрока.';
      } else if (room.host_only) {
        onlyHint.textContent = captainPlayer
          ? `Вы наблюдатель. Капитан: ${captainPlayer.name} — он выбирает игру и запускает партии.`
          : 'Вы наблюдатель. Капитан назначается, как только подключится первый игрок.';
      } else {
        onlyHint.textContent = 'Не участвовать в играх — только наблюдать за ними.';
      }
    }
  }


  const manager = canManage();
  const selId = manager && pickGame ? pickGame : room.game;
  const picker = $('game-picker');
  picker.replaceChildren();
  for (const g of GAMES) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'game-card' + (selId === g.id ? ' selected' : '') + (manager ? '' : ' locked');
    card.disabled = !manager;
    const glyph = document.createElement('span');
    glyph.className = 'game-glyph';
    glyph.textContent = g.glyph;
    const box = document.createElement('span');
    box.className = 'game-box';
    const nm = document.createElement('span');
    nm.className = 'game-name';
    nm.textContent = g.title;
    const ds = document.createElement('span');
    ds.className = 'game-desc';
    ds.textContent = g.tagline;
    const meta = document.createElement('span');
    meta.className = 'game-meta';
    meta.textContent = (g.min === g.max ? g.min : g.min + '–' + g.max) + ' игрока';
    box.append(nm, ds, meta);
    card.append(glyph, box);
    card.addEventListener('click', () => {
      if (!manager || selId === g.id) return;
      pickGame = g.id;
      wsSend({ type: 'setGame', game: g.id });
      renderRoom();
    });
    picker.appendChild(card);
  }

  const startBtn = $('btn-start');
  const hint = $('room-pick-hint');
  const selected = getGame(selId);
  if (!manager) {
    startBtn.classList.add('hidden');
    const leader = room.host_only ? 'Капитан' : 'Хост';
    hint.textContent = selected
      ? `${leader} выбрал: ${selected.title}. ${selected.tagline}.`
      : `${leader} ещё выбирает игру…`;
  } else {
    startBtn.classList.remove('hidden');
    const n = roster.length;
    const allOnline = roster.every((p) => p.online);
    if (!selected) {
      hint.textContent = 'Выберите игру.';
      startBtn.disabled = true;
    } else if (n < selected.min || n > selected.max) {
      hint.textContent = `«${selected.title}»: нужно ${selected.min === selected.max ? selected.min : selected.min + '–' + selected.max} игроков, сейчас ${n}. Пригласите друзей.`;
      startBtn.disabled = true;
    } else if (!allOnline) {
      hint.textContent = 'Ждём, пока все игроки подключатся.';
      startBtn.disabled = true;
    } else {
      hint.textContent = `«${selected.title}»: ${selected.tagline}.`;
      startBtn.disabled = false;
    }
  }
  updateTunnelUI();
}

function renderGame() {
  if (screen !== 'game' || !game) return;
  const boardEl = $('game-board');
  if (!gameState) {
    const w = document.createElement('div');
    w.className = 'waiting';
    w.textContent = 'Хост начинает партию…';
    boardEl.replaceChildren(w);
  } else {
    game.render(boardEl, gameState, {
      seat: mySeat,
      players,
      canAct: !over && (game.canAct ? game.canAct(gameState, mySeat) : gameState.turn === mySeat),
      over,
      sendAction,
    });
  }
  renderSide();
}

function renderSide() {
  if (screen !== 'game' || !game) return;
  const list = $('game-players');
  list.replaceChildren();
  const activeSeats = new Set(
    gameState && !over ? (game.activeSeats ? game.activeSeats(gameState) : [gameState.turn]) : []
  );
  players.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'player-row' + (activeSeats.has(i) ? ' active' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = COLORS[i % COLORS.length];
    row.appendChild(dot);
    const nm = document.createElement('span');
    nm.className = 'pname';
    nm.textContent = p.name + (p.pid === me.pid ? ' (вы)' : '');
    row.appendChild(nm);
    if (room && room.host_only && p.pid === room.captain) {
      row.appendChild(badge('капитан', 'captain'));
    }
    const label = game.seatLabel ? game.seatLabel(i) : null;
    if (label) row.appendChild(badge(label));
    const rp = room && room.players ? room.players.find((x) => x.pid === p.pid) : null;
    if (rp && !rp.online) {
      row.classList.add('offline');
      row.appendChild(badge('нет связи', 'bad'));
    } else if (gameState) {
      let mode = '';
      if (p.pid === me.pid) mode = isHost() ? 'хост' : myMode === 'direct' ? 'P2P' : 'сервер';
      else if (isHost() && net instanceof HostNet) mode = peerModes.get(p.pid) === 'direct' ? 'P2P' : 'сервер';
      if (mode) {
        const m = document.createElement('span');
        m.className = 'mode';
        m.textContent = mode;
        row.appendChild(m);
      }
    }
    list.appendChild(row);
  });

  if (room && room.host_only) {
    const hp = room.players.find((p) => p.pid === room.host);
    if (hp && !players.some((p) => p.pid === hp.pid)) {
      const row = document.createElement('div');
      row.className = 'player-row observer' + (hp.online ? '' : ' offline');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = '#64748b';
      row.appendChild(dot);
      const nm = document.createElement('span');
      nm.className = 'pname';
      nm.textContent = hp.name + (hp.pid === me.pid ? ' (вы)' : '');
      row.appendChild(nm);
      row.appendChild(badge('наблюдатель'));
      list.appendChild(row);
    }
  }

  const tb = $('turn-banner');
  tb.replaceChildren();
  tb.style.borderLeftColor =
    gameState && players[gameState.turn] ? COLORS[gameState.turn % COLORS.length] : '#334155';
  const go = $('game-over');
  if (over) {
    go.classList.remove('hidden');
    let text;
    if (over.winner === null || over.winner === undefined) {
      text = 'Ничья' + (over.reason ? ': ' + over.reason : '');
    } else {
      text = 'Победа: ' + ((players[over.winner] && players[over.winner].name) || '?') + (over.reason ? ' (' + over.reason + ')' : '');
    }
    go.textContent = text;
    tb.textContent = 'Игра окончена';
  } else {
    go.classList.add('hidden');
    if (!gameState) {
      tb.textContent = 'Ожидание партии…';
    } else if (game.turnText) {
      tb.textContent = game.turnText(gameState, players, mySeat) || '';
    } else if (gameState.turn === mySeat) {
      const b = document.createElement('b');
      b.textContent = 'Ваш ход';
      tb.appendChild(b);
    } else {
      tb.appendChild(document.createTextNode('Ходит: '));
      const b = document.createElement('b');
      b.textContent = (players[gameState.turn] && players[gameState.turn].name) || '?';
      tb.appendChild(b);
    }
  }

  $('game-info').textContent =
    gameState && game.info ? game.info(gameState, mySeat, players) || '' : '';

  const hc = $('host-controls');
  hc.replaceChildren();
  if (canManage()) {
    const again = document.createElement('button');
    again.className = 'ghost';
    again.textContent = 'Заново';
    again.addEventListener('click', requestRestart);
    const lobby = document.createElement('button');
    lobby.className = 'ghost';
    lobby.textContent = 'В лобби';
    lobby.addEventListener('click', () => wsSend({ type: 'toLobby' }));
    hc.append(again, lobby);
  }

  const cm = $('conn-mode');
  if (!isHost()) {
    cm.textContent = myMode === 'direct' ? 'P2P' : 'через сервер';
  } else {
    let direct = 0;
    let total = 0;
    if (net instanceof HostNet) {
      for (const p of players) {
        if (p.pid === me.pid) continue;
        total++;
        if (peerModes.get(p.pid) === 'direct') direct++;
      }
    }
    cm.textContent = total === 0 ? '' : direct === total ? 'P2P' : direct > 0 ? `P2P ${direct}/${total}` : 'через сервер';
  }
}

function init() {
  const nameInput = $('name-input');
  const codeInput = $('code-input');
  nameInput.value = localStorage.getItem('mg_name') || '';
  fetch('/api/status')
    .then((r) => r.json())
    .then((s) => {
      cloudMode = !!s.cloud;
      if (s.lan_url) lanUrl = s.lan_url;
      if (s.lan_urls) directUrls = s.lan_urls;
      if (screen === 'room') {
        renderRoom();
        updateTunnelUI();
      }
    })
    .catch(() => {});

  if (urlRoom.length === 4) {
    codeInput.value = urlRoom;
    homeHint('Введите имя и нажмите «Войти по коду», чтобы подключиться к комнате.');
    if (!nameInput.value) nameInput.focus();
  } else {
    nameInput.focus();
  }

  $('btn-create').addEventListener('click', onCreate);
  $('btn-join').addEventListener('click', onJoin);
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  });
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onJoin();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && codeInput.value.length === 4) onJoin();
  });
  $('btn-leave').addEventListener('click', leaveRoom);
  $('btn-game-leave').addEventListener('click', leaveRoom);
  $('btn-copy-code').addEventListener('click', () => copyText(code || ''));
  $('btn-copy-link').addEventListener('click', () => copyText(inviteLink()));
  $('btn-tunnel').addEventListener('click', startTunnel);
  $('btn-tunnel-refresh').addEventListener('click', restartTunnelLink);
  $('host-only-toggle').addEventListener('change', (e) => {
    if (!room || !isHost()) return;
    wsSend({ type: 'setHostOnly', enabled: e.target.checked });
    setTimeout(() => {
      if (room) renderRoom();
    }, 1200);
  });
  $('btn-start').addEventListener('click', () => {
    if (!room) return;
    const g = pickGame || room.game;
    if (g) wsSend({ type: 'start', game: g });
  });

  toggleScreens();
}

init();
