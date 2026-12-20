const DIRS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];
const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З', 'И'];
const PENGUIN_CLASSES = ['p0', 'p1', 'p2', 'p3'];
const INTACT = 0;
const CRACKED = 1;
const GONE = 2;
const FISH_COUNT = 5;

function rndInt(max) {
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return a[0] % max;
  }
  return Math.floor(Math.random() * max);
}

const idx = (size, r, c) => r * size + c;
const rc = (size, i) => [Math.floor(i / size), i % size];
const inB = (size, r, c) => r >= 0 && r < size && c >= 0 && c < size;
const cellLabel = (state, i) => {
  const [r, c] = rc(state.size, i);
  return (LETTERS[c] || String(c + 1)) + (r + 1);
};
const aliveCount = (state) => state.alive.filter(Boolean).length;
const aliveSeats = (state) => state.alive.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);

function occupiedSet(state) {
  const set = new Set();
  state.penguins.forEach((cell, seat) => {
    if (state.alive[seat] && cell >= 0) set.add(cell);
  });
  return set;
}

function cornerCells(size, n) {
  const last = size * size - 1;
  return [0, last, size - 1, (size - 1) * size].slice(0, n);
}

function stepsForState(state, seat) {
  if (!state || state.phase !== 'play' || seat < 0 || seat >= state.alive.length) return [];
  if (!state.alive[seat]) return [];
  const from = state.penguins[seat];
  if (from < 0) return [];
  const [r, c] = rc(state.size, from);
  const occ = occupiedSet(state);
  const out = [];
  for (const [dr, dc] of DIRS) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inB(state.size, nr, nc)) continue;
    const to = idx(state.size, nr, nc);
    if (state.board[to] === GONE || occ.has(to)) continue;
    out.push({ type: 'step', to });
  }
  return out;
}

function breakableCells(state) {
  const occ = occupiedSet(state);
  const out = [];
  for (let i = 0; i < state.board.length; i++) {
    if (state.board[i] !== GONE && !occ.has(i)) out.push(i);
  }
  return out;
}

function nextAlive(state, from) {
  const n = state.alive.length;
  for (let k = 1; k <= n; k++) {
    const seat = (from + k) % n;
    if (state.alive[seat]) return seat;
  }
  return from;
}

function declareWinner(state) {
  const alive = aliveSeats(state);
  const winner = alive.length === 1 ? alive[0] : null;
  return { ...state, phase: 'over', winner, turn: winner === null ? state.turn : winner, pending: null };
}

function eliminate(state, seat) {
  const board = state.board.slice();
  const cell = state.penguins[seat];
  if (cell >= 0) board[cell] = GONE;
  const fishCells = state.fishCells.filter((c) => c !== cell);
  const alive = state.alive.slice();
  alive[seat] = false;
  const next = {
    ...state,
    board,
    fishCells,
    alive,
    lastEliminated: { seat, cell },
  };
  if (aliveCount(next) <= 1) return declareWinner(next);
  return next;
}

function finishTurn(state) {
  let next = { ...state, pending: null };
  if (aliveCount(next) <= 1) return declareWinner(next);
  let turn = nextAlive(next, next.turn);
  while (aliveCount(next) > 1 && stepsForState(next, turn).length === 0) {
    next = eliminate(next, turn);
    if (next.phase === 'over') return next;
    turn = nextAlive(next, turn);
  }
  if (aliveCount(next) <= 1) return declareWinner(next);
  return { ...next, turn, pending: null };
}

function afterBreaks(state) {
  if (!state.pending || state.pending.breaksLeft <= 0) return finishTurn(state);
  return breakableCells(state).length ? state : finishTurn(state);
}

function startGame(state) {
  const size = state.size === 9 && state.alive.length === 4 ? 9 : 7;
  const n = state.alive.length;
  const board = new Array(size * size).fill(INTACT);
  const penguins = cornerCells(size, n);
  let fishCells = [];
  if (state.fishMode) {
    const forbidden = new Set([0, size - 1, (size - 1) * size, size * size - 1, ...penguins]);
    const available = [];
    for (let i = 0; i < board.length; i++) if (!forbidden.has(i)) available.push(i);
    for (let k = 0; k < FISH_COUNT && available.length; k++) {
      const pick = rndInt(available.length);
      fishCells.push(available[pick]);
      available.splice(pick, 1);
    }
  }
  const first = rndInt(n);
  return {
    ...state,
    phase: 'play',
    size,
    board,
    penguins,
    alive: new Array(n).fill(true),
    fishCells,
    turn: first,
    first,
    winner: null,
    pending: null,
    lastEvent: null,
    lastEliminated: null,
    moveNo: 0,
  };
}

function createState(playerCount) {
  const n = Math.max(2, Math.min(4, playerCount | 0));
  return {
    phase: 'setup',
    size: 7,
    quickIce: false,
    fishMode: false,
    board: [],
    penguins: [],
    alive: new Array(n).fill(true),
    fishCells: [],
    turn: 0,
    first: null,
    winner: null,
    pending: null,
    lastEvent: null,
    lastEliminated: null,
    moveNo: 0,
  };
}

function legalMoves(state, seat) {
  if (!state || state.phase !== 'play' || state.turn !== seat) return [];
  if (state.pending) return breakableCells(state).map((cell) => ({ type: 'break', cell }));
  return stepsForState(state, seat);
}

function applyAction(state, seat, action) {
  if (!state || !action || !Number.isInteger(seat) || seat < 0 || seat >= state.alive.length) return null;
  if (state.phase === 'over' || state.winner !== null) return null;

  if (state.phase === 'setup') {
    if (seat !== 0) return null;
    if (action.type === 'setup') {
      let size = state.size;
      if (action.size === 7) size = 7;
      if (action.size === 9 && state.alive.length === 4) size = 9;
      return {
        ...state,
        size,
        quickIce: action.quickIce === undefined ? state.quickIce : !!action.quickIce,
        fishMode: action.fishMode === undefined ? state.fishMode : !!action.fishMode,
      };
    }
    if (action.type === 'start') return startGame(state);
    return null;
  }

  if (state.phase !== 'play' || state.turn !== seat || !state.alive[seat]) return null;

  if (state.pending) {
    if (action.type !== 'break') return null;
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= state.board.length) return null;
    if (!breakableCells(state).includes(cell)) return null;
    const board = state.board.slice();
    const was = board[cell];
    board[cell] = state.quickIce || was === CRACKED ? GONE : CRACKED;
    let fishCells = state.fishCells;
    if (board[cell] === GONE) fishCells = fishCells.filter((c) => c !== cell);
    const breaksLeft = state.pending.breaksLeft - 1;
    const next = {
      ...state,
      board,
      fishCells,
      pending: { ...state.pending, breaksLeft },
      lastEvent: { type: 'break', seat, cell, became: board[cell] === GONE ? 'gone' : 'cracked' },
      lastEliminated: null,
      moveNo: (state.moveNo || 0) + 1,
    };
    return afterBreaks(next);
  }

  if (action.type !== 'step') return null;
  const to = action.to;
  if (!Number.isInteger(to)) return null;
  const steps = stepsForState(state, seat);
  if (!steps.some((m) => m.to === to)) return null;
  const penguins = state.penguins.slice();
  const from = penguins[seat];
  penguins[seat] = to;
  const ate = state.fishCells.includes(to);
  const fishCells = ate ? state.fishCells.filter((c) => c !== to) : state.fishCells;
  const pending = { seat, from, to, breaksLeft: ate ? 2 : 1, ate };
  const next = {
    ...state,
    penguins,
    fishCells,
    pending,
    lastEvent: { type: 'step', seat, from, to, ate },
    lastEliminated: null,
    moveNo: (state.moveNo || 0) + 1,
  };
  return afterBreaks(next);
}

function isOver(state) {
  if (!state || state.phase !== 'over' || state.winner === null || state.winner === undefined) return null;
  return { winner: state.winner, reason: 'последний пингвин на льду' };
}

function pname(players, i) {
  return (players && players[i] && players[i].name) || 'Игрок ' + (i + 1);
}

function optionsText(state) {
  return [
    `поле ${state.size}×${state.size}`,
    state.quickIce ? 'быстрый лёд' : 'трещины',
    state.fishMode ? 'рыбки' : 'без рыбок',
  ].join(' · ');
}

function info(state, seat, players) {
  if (!state) return '';
  if (state.phase === 'setup') {
    return 'Настройка: ' + optionsText(state) + (state.alive.length === 4 ? ' · доступно поле 9×9' : '');
  }
  const parts = [optionsText(state)];
  if (state.fishMode) parts.push(`рыбок на льду: ${state.fishCells.length}`);
  if (state.pending) {
    parts.push(`осталось сломать: ${state.pending.breaksLeft}`);
  } else if (state.lastEliminated) {
    parts.push(`${pname(players, state.lastEliminated.seat)} выбыл(а)`);
  } else if (state.lastEvent && state.lastEvent.type === 'step') {
    parts.push(`${pname(players, state.lastEvent.seat)}: ${cellLabel(state, state.lastEvent.from)} → ${cellLabel(state, state.lastEvent.to)}`);
  } else if (state.lastEvent && state.lastEvent.type === 'break') {
    const what = state.lastEvent.became === 'gone' ? 'пропал' : 'треснул';
    parts.push(`${cellLabel(state, state.lastEvent.cell)} ${what}`);
  }
  return parts.join(' · ');
}

function turnText(state, players, mySeat) {
  if (!state) return null;
  if (state.phase === 'setup') {
    return mySeat === 0 ? 'Настройте партию и начните игру' : 'Хозяин настраивает партию…';
  }
  if (state.phase !== 'play') return null;
  if (state.pending) {
    if (state.turn === mySeat) return `Ваш ход: сломайте лёд (${state.pending.breaksLeft})`;
    return `${pname(players, state.turn)} ломает лёд`;
  }
  if (state.turn === mySeat) return 'Ваш ход: шагните на соседнюю клетку';
  return 'Ходит: ' + pname(players, state.turn);
}

function activeSeats(state) {
  if (!state) return [];
  if (state.phase === 'setup') return [0];
  if (state.phase === 'play' && state.turn !== null && state.turn !== undefined) return [state.turn];
  return [];
}

function canAct(state, seat) {
  if (!state || seat < 0) return false;
  if (state.phase === 'setup') return seat === 0;
  if (state.phase === 'play') return state.turn === seat && state.alive[seat];
  return false;
}

const ui = {
  pending: false,
  timer: null,
  lastState: null,
  container: null,
  state: null,
  view: null,
};

function rerender() {
  if (ui.container) render(ui.container, ui.state, ui.view);
}

function send(action) {
  if (!ui.view || ui.pending) return;
  ui.pending = true;
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    ui.pending = false;
    ui.timer = null;
    rerender();
  }, 4000);
  rerender();
  ui.view.sendAction(action);
}

function makeButton(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function renderSetup(state, view) {
  const root = document.createElement('div');
  root.className = 'ice-area ice-setup-area';
  const panel = document.createElement('div');
  panel.className = 'ice-setup';

  const title = document.createElement('div');
  title.className = 'ice-setup-title';
  title.textContent = 'Ледоход: настройка партии';
  panel.appendChild(title);

  const desc = document.createElement('div');
  desc.className = 'muted small';
  desc.textContent =
    'Пингвины шагают по льду и ломают клетку после каждого шага. Нельзя остаться на месте. Последний пингвин побеждает.';
  panel.appendChild(desc);

  const opts = document.createElement('div');
  opts.className = 'ice-options';
  const host = view.seat === 0 && !ui.pending;

  const sizeLabel = document.createElement('div');
  sizeLabel.className = 'ice-option-label';
  sizeLabel.textContent = 'Поле';
  opts.appendChild(sizeLabel);
  const sizeRow = document.createElement('div');
  sizeRow.className = 'ice-option-row';
  const sizes = state.alive.length === 4 ? [7, 9] : [7];
  for (const size of sizes) {
    const b = makeButton(`${size}×${size}`, 'ghost ice-toggle' + (state.size === size ? ' active' : ''), () => {
      if (!host || state.size === size) return;
      send({ type: 'setup', size });
    });
    b.disabled = !host || state.size === size;
    sizeRow.appendChild(b);
  }
  opts.appendChild(sizeRow);

  const variantLabel = document.createElement('div');
  variantLabel.className = 'ice-option-label';
  variantLabel.textContent = 'Варианты';
  opts.appendChild(variantLabel);
  const variantRow = document.createElement('div');
  variantRow.className = 'ice-option-row';
  const quick = makeButton(
    state.quickIce ? 'Быстрый лёд: вкл' : 'Быстрый лёд: выкл',
    'ghost ice-toggle' + (state.quickIce ? ' active' : ''),
    () => {
      if (!host) return;
      send({ type: 'setup', quickIce: !state.quickIce });
    }
  );
  quick.disabled = !host;
  quick.title = 'Сломанная клетка пропадает сразу, без стадии трещины';
  const fish = makeButton(
    state.fishMode ? 'Рыбка: вкл' : 'Рыбка: выкл',
    'ghost ice-toggle' + (state.fishMode ? ' active' : ''),
    () => {
      if (!host) return;
      send({ type: 'setup', fishMode: !state.fishMode });
    }
  );
  fish.disabled = !host;
  fish.title = '5 рыбок на поле: съев рыбку, игрок ломает две клетки';
  variantRow.append(quick, fish);
  opts.appendChild(variantRow);
  panel.appendChild(opts);

  if (state.alive.length === 4) {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = 'Поле 9×9 доступно только для четверых игроков.';
    panel.appendChild(note);
  }

  if (view.seat === 0) {
    const start = makeButton(ui.pending ? 'Отправка…' : 'Начать игру', 'primary', () => send({ type: 'start' }));
    start.disabled = ui.pending;
    panel.appendChild(start);
  } else {
    const wait = document.createElement('div');
    wait.className = 'ice-wait';
    wait.textContent = 'Ждём, пока хозяин настроит партию…';
    panel.appendChild(wait);
    const current = document.createElement('div');
    current.className = 'muted small';
    current.textContent = 'Сейчас выбрано: ' + optionsText(state);
    panel.appendChild(current);
  }

  root.appendChild(panel);
  return root;
}

function renderBoard(state, view) {
  const seat = view.seat;
  const myTurn = seat >= 0 && state.phase === 'play' && state.turn === seat && !ui.pending && !view.over;
  const steps = myTurn && !state.pending ? new Set(stepsForState(state, seat).map((m) => m.to)) : new Set();
  const breaks = myTurn && state.pending ? new Set(breakableCells(state)) : new Set();
  const penguins = new Map();
  state.penguins.forEach((cell, i) => {
    if (state.alive[i] && cell >= 0) penguins.set(cell, i);
  });
  const fish = new Set(state.fishCells);
  const last = state.lastEvent;

  const board = document.createElement('div');
  board.className = 'ice-board';
  board.style.gridTemplateColumns = `repeat(${state.size}, 1fr)`;
  board.style.gridTemplateRows = `repeat(${state.size}, 1fr)`;

  for (let i = 0; i < state.board.length; i++) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'ice-cell';
    el.dataset.cell = String(i);
    el.title = cellLabel(state, i) + (state.board[i] === GONE ? ' — провал' : '');
    if (state.board[i] === CRACKED) el.classList.add('cracked');
    if (state.board[i] === GONE) {
      el.classList.add('gone');
      el.disabled = true;
    }
    if (last && last.type === 'step' && (i === last.from || i === last.to)) el.classList.add('last-step');
    if (last && last.type === 'break' && i === last.cell) el.classList.add('last-break');

    if (penguins.has(i)) {
      const owner = penguins.get(i);
      const p = document.createElement('span');
      p.className = 'ice-penguin ' + PENGUIN_CLASSES[owner % PENGUIN_CLASSES.length];
      p.setAttribute('role', 'img');
      p.setAttribute('aria-label', pname(view.players, owner));
      p.title = pname(view.players, owner);
      el.appendChild(p);
      el.classList.add('has-penguin');
    }
    if (fish.has(i)) {
      const f = document.createElement('span');
      f.className = 'ice-fish';
      f.textContent = '🐟';
      f.title = 'Рыбка';
      el.appendChild(f);
    }

    if (steps.has(i)) {
      el.classList.add('can-step');
      el.addEventListener('click', () => {
        if (steps.has(i)) send({ type: 'step', to: i });
      });
    } else if (breaks.has(i)) {
      el.classList.add('can-break');
      el.addEventListener('click', () => {
        if (breaks.has(i)) send({ type: 'break', cell: i });
      });
    }
    board.appendChild(el);
  }
  return board;
}

function renderLegend(state) {
  const wrap = document.createElement('div');
  wrap.className = 'ice-legend';
  const item = (cls, text) => {
    const row = document.createElement('span');
    row.className = 'ice-legend-item';
    const sw = document.createElement('i');
    sw.className = 'ice-swatch ' + cls;
    row.append(sw, document.createTextNode(text));
    wrap.appendChild(row);
  };
  item('intact', 'лёд');
  item('cracked', 'трещина');
  item('gone', 'провал');
  if (state.fishMode) item('fish', 'рыбка (две ломки)');
  if (state.quickIce) {
    const row = document.createElement('span');
    row.className = 'ice-legend-item muted';
    row.textContent = 'быстрый лёд: трещин нет';
    wrap.appendChild(row);
  }
  return wrap;
}

function render(container, state, view) {
  ui.container = container;
  ui.state = state;
  ui.view = view;
  if (state !== ui.lastState) {
    ui.lastState = state;
    ui.pending = false;
    if (ui.timer) {
      clearTimeout(ui.timer);
      ui.timer = null;
    }
  }

  const root = state.phase === 'setup' ? renderSetup(state, view) : document.createElement('div');
  if (state.phase !== 'setup') {
    root.className = 'ice-area';
    const top = document.createElement('div');
    top.className = 'ice-top';
    const badge = document.createElement('span');
    badge.className = 'ice-badge';
    badge.textContent = `Ледоход · ${state.size}×${state.size}`;
    top.appendChild(badge);
    if (state.fishMode) {
      const f = document.createElement('span');
      f.className = 'ice-fish-count';
      f.textContent = `🐟 ${state.fishCells.length}`;
      top.appendChild(f);
    }
    root.appendChild(top);
    root.appendChild(renderBoard(state, view));
    root.appendChild(renderLegend(state));
    if (state.phase === 'play' && view.seat >= 0) {
      const hint = document.createElement('div');
      hint.className = 'ice-hint muted small';
      if (state.turn === view.seat) {
        hint.textContent = state.pending
          ? 'Выберите клетку, которую нужно сломать. Клик по клетке с трещиной уберёт её с поля.'
          : 'Шагните на подсвеченную соседнюю клетку, затем сломайте любую свободную клетку.';
      } else {
        hint.textContent = state.pending
          ? `${pname(view.players, state.turn)} ломает лёд.`
          : `${pname(view.players, state.turn)} выбирает шаг.`;
      }
      root.appendChild(hint);
    }
  }
  container.replaceChildren(root);
}

export default {
  id: 'iceflow',
  title: 'Ледоход',
  tagline: 'Пингвины шагают по льдинам и ломают лёд: последний на льду побеждает',
  glyph: '🐧',
  min: 2,
  max: 4,
  seatLabel: (seat) => 'пингвин ' + (seat + 1),
  createState,
  legalMoves,
  applyAction,
  isOver,
  info,
  turnText,
  activeSeats,
  canAct,
  render,
};
