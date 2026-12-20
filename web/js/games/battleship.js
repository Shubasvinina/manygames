const SIZE = 10;
const LETTERS = ['А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З', 'И', 'К'];
const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
const TOTAL_SHIPS = FLEET.length;
const TOTAL_CELLS = SIZE * SIZE;

const rcOf = (i) => [Math.floor(i / SIZE), i % SIZE];
const inB = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const cellLabel = (i) => LETTERS[i % SIZE] + (Math.floor(i / SIZE) + 1);

function cellsFor(start, len, horiz) {
  const [r, c] = rcOf(start);
  const dr = horiz ? 0 : 1;
  const dc = horiz ? 1 : 0;
  if (!inB(r, c)) return null;
  if (horiz && c + len > SIZE) return null;
  if (!horiz && r + len > SIZE) return null;
  const cells = [];
  for (let k = 0; k < len; k++) cells.push((r + dr * k) * SIZE + (c + dc * k));
  return cells;
}

function validShipCells(cells) {
  if (!Array.isArray(cells) || cells.length < 1 || cells.length > 4) return false;
  const seen = new Set();
  for (const v of cells) {
    if (!Number.isInteger(v) || v < 0 || v >= TOTAL_CELLS || seen.has(v)) return false;
    seen.add(v);
  }
  const pts = cells.map(rcOf).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const sameRow = pts.every((p) => p[0] === pts[0][0]);
  const sameCol = pts.every((p) => p[1] === pts[0][1]);
  if (!sameRow && !sameCol) return false;
  for (let k = 1; k < pts.length; k++) {
    const d = sameRow ? pts[k][1] - pts[k - 1][1] : pts[k][0] - pts[k - 1][0];
    if (d !== 1) return false;
  }
  return true;
}

function canPlace(fleet, cells) {
  for (const ship of fleet) {
    for (const a of ship.cells) {
      const [ar, ac] = rcOf(a);
      for (const b of cells) {
        const [br, bc] = rcOf(b);
        if (Math.abs(ar - br) <= 1 && Math.abs(ac - bc) <= 1) return false;
      }
    }
  }
  return true;
}

function remainingCounts(fleet) {
  const counts = { 4: 0, 3: 0, 2: 0, 1: 0 };
  const total = { 4: 1, 3: 2, 2: 3, 1: 4 };
  for (const ship of fleet || []) if (counts[ship.cells.length] !== undefined) counts[ship.cells.length]++;
  for (const k of [4, 3, 2, 1]) counts[k] = Math.max(0, total[k] - counts[k]);
  return counts;
}

function fleetComplete(fleet) {
  if (!Array.isArray(fleet) || fleet.length !== TOTAL_SHIPS) return false;
  const rem = remainingCounts(fleet);
  return rem[4] === 0 && rem[3] === 0 && rem[2] === 0 && rem[1] === 0;
}

function randomFleet() {
  for (let attempt = 0; attempt < 300; attempt++) {
    const fleet = [];
    let ok = true;
    for (const len of FLEET) {
      let placed = false;
      for (let t = 0; t < 400; t++) {
        const horiz = Math.random() < 0.5;
        const start = Math.floor(Math.random() * TOTAL_CELLS);
        const cells = cellsFor(start, len, horiz);
        if (cells && canPlace(fleet, cells)) {
          fleet.push({ cells });
          placed = true;
          break;
        }
      }
      if (!placed) {
        ok = false;
        break;
      }
    }
    if (ok) return fleet;
  }
  return [];
}

function createState() {
  return {
    phase: 'place',
    fleets: [[], []],
    ready: [false, false],
    shots: [new Array(TOTAL_CELLS).fill(null), new Array(TOTAL_CELLS).fill(null)],
    turn: 0,
    winner: null,
    first: null,
    lastShot: null,
  };
}

function legalMoves(state, seat) {
  if (!state || seat < 0 || seat > 1) return [];
  if (state.phase === 'place') {
    if (state.ready[seat]) return [];
    return remainingCounts(state.fleets[seat])
      .filter(Boolean)
      .flatMap((len) => {
        const out = [];
        for (let i = 0; i < TOTAL_CELLS; i++) {
          for (const horiz of [true, false]) {
            const cells = cellsFor(i, len, horiz);
            if (cells && canPlace(state.fleets[seat], cells)) out.push({ type: 'place', cells });
          }
        }
        return out;
      });
  }
  if (state.phase === 'battle' && state.turn === seat) {
    const out = [];
    for (let i = 0; i < TOTAL_CELLS; i++) if (state.shots[seat][i] === null) out.push({ type: 'shoot', cell: i });
    return out;
  }
  return [];
}

function applyAction(state, seat, action) {
  if (!state || !action || seat < 0 || seat > 1) return null;
  if (state.phase === 'over' || state.winner !== null) return null;
  const other = 1 - seat;

  if (state.phase === 'place') {
    if (state.ready[seat]) return null;
    const fleet = state.fleets[seat] || [];
    if (action.type === 'place') {
      const cells = action.cells;
      if (!validShipCells(cells)) return null;
      const len = cells.length;
      if (!remainingCounts(fleet)[len]) return null;
      if (!canPlace(fleet, cells)) return null;
      const fleets = [state.fleets[0].slice(), state.fleets[1].slice()];
      fleets[seat] = [...fleet, { cells: cells.slice().sort((a, b) => a - b) }];
      return { ...state, fleets };
    }
    if (action.type === 'remove') {
      const ship = fleet.find((sh) => sh.cells.includes(action.cell));
      if (!ship) return null;
      const fleets = [state.fleets[0].slice(), state.fleets[1].slice()];
      fleets[seat] = fleet.filter((sh) => sh !== ship);
      return { ...state, fleets };
    }
    if (action.type === 'clear') {
      const fleets = [state.fleets[0].slice(), state.fleets[1].slice()];
      fleets[seat] = [];
      return { ...state, fleets };
    }
    if (action.type === 'random') {
      const placed = randomFleet();
      if (!fleetComplete(placed)) return null;
      const fleets = [state.fleets[0].slice(), state.fleets[1].slice()];
      fleets[seat] = placed;
      return { ...state, fleets };
    }
    if (action.type === 'unready') {
      const ready = state.ready.slice();
      ready[seat] = false;
      return { ...state, ready };
    }
    if (action.type === 'ready') {
      if (!fleetComplete(fleet)) return null;
      const ready = state.ready.slice();
      ready[seat] = true;
      if (ready[other]) {
        const first = Math.floor(Math.random() * 2);
        return { ...state, ready, phase: 'battle', turn: first, first, lastShot: null };
      }
      return { ...state, ready };
    }
    return null;
  }

  if (state.phase === 'battle') {
    if (action.type !== 'shoot') return null;
    if (state.turn !== seat) return null;
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= TOTAL_CELLS) return null;
    const shots = [state.shots[0].slice(), state.shots[1].slice()];
    if (shots[seat][cell] !== null) return null;
    const targetFleet = state.fleets[other] || [];
    const ship = targetFleet.find((sh) => sh.cells.includes(cell));
    if (!ship) {
      shots[seat][cell] = 'miss';
      return { ...state, shots, turn: other, lastShot: { by: seat, cell, result: 'miss' } };
    }
    shots[seat][cell] = 'hit';
    const sunk = ship.cells.every((c) => shots[seat][c] === 'hit');
    if (!sunk) {
      return { ...state, shots, lastShot: { by: seat, cell, result: 'hit' } };
    }
    for (const c of ship.cells) shots[seat][c] = 'sunk';
    for (const c of ship.cells) {
      const [r, col] = rcOf(c);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = col + dc;
          if (!inB(nr, nc)) continue;
          const n = nr * SIZE + nc;
          if (shots[seat][n] === null) shots[seat][n] = 'miss';
        }
      }
    }
    const won =
      targetFleet.length === TOTAL_SHIPS &&
      targetFleet.every((sh) => sh.cells.every((c) => shots[seat][c] === 'sunk'));
    return {
      ...state,
      shots,
      turn: won ? seat : seat,
      phase: won ? 'over' : state.phase,
      winner: won ? seat : null,
      lastShot: { by: seat, cell, result: 'sunk' },
    };
  }
  return null;
}

function isOver(state) {
  if (state && state.phase === 'over' && state.winner !== null && state.winner !== undefined) {
    return { winner: state.winner, reason: 'флот соперника потоплен' };
  }
  return null;
}

function shipsSunkBy(state, seat) {
  const fleet = (state.fleets && state.fleets[1 - seat]) || [];
  const shots = (state.shots && state.shots[seat]) || [];
  return fleet.filter((sh) => sh.cells.length && sh.cells.every((c) => shots[c] === 'sunk')).length;
}

function info(state, seat) {
  if (!state) return '';
  if (state.phase === 'place') {
    if (seat < 0) {
      const readyCount = (state.ready || []).filter(Boolean).length;
      return `Готовы: ${readyCount}/2`;
    }
    const rem = remainingCounts(state.fleets[seat] || []);
    if (!rem[4] && !rem[3] && !rem[2] && !rem[1]) return 'Все корабли расставлены. Нажмите «Готов».';
    return `Осталось расставить: 4×${rem[4]} · 3×${rem[3]} · 2×${rem[2]} · 1×${rem[1]}`;
  }
  const parts = [];
  if (state.lastShot) {
    const res = { miss: 'мимо', hit: 'ранил', sunk: 'потопил' }[state.lastShot.result] || '';
    parts.push(`Выстрел ${cellLabel(state.lastShot.cell)} — ${res}`);
  }
  if (seat >= 0) parts.push(`Потоплено кораблей соперника: ${shipsSunkBy(state, seat)}/${TOTAL_SHIPS}`);
  return parts.join(' · ');
}

function turnText(state, players, mySeat) {
  if (!state) return null;
  if (state.phase === 'place') {
    if (state.ready[mySeat]) return 'Вы готовы. Ждём соперника…';
    return mySeat >= 0 ? 'Расставьте корабли' : 'Расстановка кораблей';
  }
  if (state.phase === 'battle') {
    if (state.turn === mySeat) return 'Ваш ход';
    const name = (players && players[state.turn] && players[state.turn].name) || 'соперник';
    return 'Ходит: ' + name;
  }
  return null;
}

function activeSeats(state) {
  if (!state) return [];
  if (state.phase === 'battle' && state.turn !== null && state.turn !== undefined) return [state.turn];
  return [];
}

function canAct(state, seat) {
  if (!state || seat < 0) return false;
  if (state.phase === 'place') return !state.ready[seat];
  if (state.phase === 'battle') return state.turn === seat;
  return false;
}

const ui = {
  pending: false,
  timer: null,
  lastState: null,
  container: null,
  state: null,
  view: null,
  selected: 4,
  horiz: true,
  hint: '',
};

function rerender() {
  if (ui.container) render(ui.container, ui.state, ui.view);
}

function clearPending() {
  ui.pending = false;
  if (ui.timer) {
    clearTimeout(ui.timer);
    ui.timer = null;
  }
}

function send(action) {
  const v = ui.view;
  if (!v || ui.pending) return;
  ui.pending = true;
  ui.hint = '';
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    ui.pending = false;
    ui.timer = null;
    rerender();
  }, 4000);
  rerender();
  v.sendAction(action);
}

function onClickOwn(i) {
  const s = ui.state;
  const v = ui.view;
  if (!s || !v || v.over || v.seat < 0 || s.phase !== 'place' || s.ready[v.seat] || ui.pending) return;
  const fleet = s.fleets[v.seat] || [];
  const ship = fleet.find((sh) => sh.cells.includes(i));
  if (ship) {
    send({ type: 'remove', cell: i });
    return;
  }
  const len = ui.selected;
  const rem = remainingCounts(fleet);
  if (!rem[len]) {
    ui.hint = 'Корабли этой длины уже расставлены.';
    rerender();
    return;
  }
  const cells = cellsFor(i, len, ui.horiz);
  if (!cells) {
    ui.hint = 'Корабль не помещается. Выберите другую клетку или поверните корабль.';
    rerender();
    return;
  }
  if (!canPlace(fleet, cells)) {
    ui.hint = 'Нельзя: корабли не должны касаться друг друга даже углами.';
    rerender();
    return;
  }
  send({ type: 'place', cells });
}

function onClickEnemy(i) {
  const s = ui.state;
  const v = ui.view;
  if (
    !s ||
    !v ||
    v.over ||
    v.seat < 0 ||
    s.phase !== 'battle' ||
    s.turn !== v.seat ||
    ui.pending ||
    s.shots[v.seat][i] !== null
  ) {
    return;
  }
  send({ type: 'shoot', cell: i });
}

function labelCell(text, cls) {
  const el = document.createElement('div');
  el.className = 'bs-label' + (cls ? ' ' + cls : '');
  el.textContent = text;
  return el;
}

function buildBoard({ own, state, view, forcedSeat = null }) {
  const seat = Number.isInteger(forcedSeat) ? forcedSeat : view.seat;
  const activeSeat = view.seat;
  const board = document.createElement('div');
  board.className = 'bs-board' + (own ? ' own' : ' enemy');
  board.appendChild(labelCell('', 'corner'));
  for (const ch of LETTERS) board.appendChild(labelCell(ch));
  const fleet = seat >= 0 ? state.fleets[seat] || [] : [];
  const shipCells = new Map();
  if (own) for (const sh of fleet) for (const c of sh.cells) shipCells.set(c, sh);
  const targetFleet = seat >= 0 ? state.fleets[1 - seat] || [] : [];
  const reveal = state.phase === 'over' && !view.over ? true : state.phase === 'over';
  for (let r = 0; r < SIZE; r++) {
    board.appendChild(labelCell(String(r + 1)));
    for (let c = 0; c < SIZE; c++) {
      const i = r * SIZE + c;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'bs-cell';
      el.dataset.cell = String(i);
      el.title = cellLabel(i);
      const clickable = {};
      if (own) {
        if (state.phase === 'place') {
          if (shipCells.has(i)) {
            el.classList.add('ship');
            if (activeSeat >= 0 && !state.ready[activeSeat] && !ui.pending) clickable.ok = true;
          }
          if (activeSeat >= 0 && !state.ready[activeSeat] && !ui.pending) clickable.ok = true;
          el.addEventListener('click', () => onClickOwn(i));
        } else {
          if (shipCells.has(i)) el.classList.add('ship');
          const incoming = seat >= 0 ? state.shots[1 - seat] : [];
          const val = incoming[i];
          if (val === 'hit') el.classList.add('hit');
          else if (val === 'sunk') el.classList.add('sunk');
          else if (val === 'miss') el.classList.add('miss');
        }
      } else {
        const outgoing = seat >= 0 ? state.shots[seat] : [];
        const val = outgoing[i];
        if (val === 'miss') el.classList.add('miss');
        else if (val === 'hit') el.classList.add('hit');
        else if (val === 'sunk') el.classList.add('sunk');
        if (reveal && targetFleet.some((sh) => sh.cells.includes(i)) && val === null) {
          el.classList.add('revealed');
        }
        if (
          activeSeat >= 0 &&
          state.phase === 'battle' &&
          state.turn === activeSeat &&
          val === null &&
          !ui.pending &&
          !view.over
        ) {
          el.classList.add('can-shoot');
        }
        el.addEventListener('click', () => onClickEnemy(i));
      }
      if (!clickable.ok && own && state.phase === 'place') el.classList.add('idle');
      board.appendChild(el);
    }
  }
  return board;
}

function makeSide(title, board, extra) {
  const side = document.createElement('div');
  side.className = 'bs-side' + (extra ? ' ' + extra : '');
  const t = document.createElement('div');
  t.className = 'bs-title';
  t.textContent = title;
  side.append(t, board);
  return side;
}

function renderControls(state, view) {
  const seat = view.seat;
  const wrap = document.createElement('div');
  wrap.className = 'bs-controls';
  if (state.phase !== 'place' || seat < 0) return wrap;
  const fleet = state.fleets[seat] || [];
  const rem = remainingCounts(fleet);
  const ready = state.ready[seat];
  const locked = ui.pending || ready;

  const pick = document.createElement('div');
  pick.className = 'bs-pick';
  for (const len of [4, 3, 2, 1]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost' + (ui.selected === len ? ' active' : '');
    b.textContent = `${len}-палубный ×${rem[len]}`;
    b.disabled = locked || rem[len] === 0;
    b.addEventListener('click', () => {
      ui.selected = len;
      ui.hint = '';
      rerender();
    });
    pick.appendChild(b);
  }
  const rot = document.createElement('button');
  rot.type = 'button';
  rot.className = 'ghost';
  rot.textContent = ui.horiz ? '↔ Горизонтально' : '↕ Вертикально';
  rot.disabled = locked;
  rot.title = 'Повернуть корабль (или правый клик по полю)';
  rot.addEventListener('click', () => {
    ui.horiz = !ui.horiz;
    ui.hint = '';
    rerender();
  });
  pick.appendChild(rot);
  wrap.appendChild(pick);

  const actions = document.createElement('div');
  actions.className = 'bs-actions';
  if (!ready) {
    const rnd = document.createElement('button');
    rnd.type = 'button';
    rnd.className = 'ghost';
    rnd.textContent = 'Расставить случайно';
    rnd.disabled = ui.pending;
    rnd.addEventListener('click', () => send({ type: 'random' }));
    const clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'ghost';
    clr.textContent = 'Очистить';
    clr.disabled = ui.pending || fleet.length === 0;
    clr.addEventListener('click', () => send({ type: 'clear' }));
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'primary';
    ok.textContent = ui.pending ? 'Отправка…' : 'Готов';
    ok.disabled = ui.pending || !fleetComplete(fleet);
    ok.addEventListener('click', () => send({ type: 'ready' }));
    actions.append(rnd, clr, ok);
  } else {
    const t = document.createElement('span');
    t.className = 'muted small';
    t.textContent = 'Вы готовы. Ждём соперника…';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'ghost';
    edit.textContent = 'Изменить расстановку';
    edit.disabled = ui.pending;
    edit.addEventListener('click', () => send({ type: 'unready' }));
    actions.append(t, edit);
  }
  wrap.appendChild(actions);

  const hint = document.createElement('div');
  hint.className = 'bs-hint small';
  if (ui.hint) {
    hint.classList.add('bad');
    hint.textContent = ui.hint;
  } else if (!ready) {
    hint.classList.add('muted');
    hint.textContent = 'Клик по клетке — поставить выбранный корабль, клик по кораблю — убрать его.';
  } else {
    hint.classList.add('muted');
    hint.textContent = 'Соперник ещё расставляет корабли.';
  }
  wrap.appendChild(hint);
  return wrap;
}

function render(container, state, view) {
  ui.container = container;
  ui.state = state;
  ui.view = view;
  if (state !== ui.lastState) {
    ui.lastState = state;
    clearPending();
    ui.hint = '';
  }

  const seat = view.seat;
  const place = state.phase === 'place';
  const root = document.createElement('div');
  root.className = 'bs-area' + (place ? ' place' : '');

  if (place && seat >= 0) {
    const rem = remainingCounts(state.fleets[seat] || []);
    if (!rem[ui.selected]) ui.selected = [4, 3, 2, 1].find((l) => rem[l] > 0) || 4;
  }

  const boards = document.createElement('div');
  boards.className = 'bs-boards';
  const playerName = (i) =>
    (view.players && view.players[i] && view.players[i].name) || `Игрок ${i + 1}`;
  if (place) {
    if (seat < 0) {
      boards.appendChild(
        makeSide(`${playerName(0)} — расстановка`, buildBoard({ own: true, state, view, forcedSeat: 0 }))
      );
      boards.appendChild(
        makeSide(`${playerName(1)} — расстановка`, buildBoard({ own: true, state, view, forcedSeat: 1 }))
      );
    } else {
      boards.appendChild(makeSide('Ваш флот — расстановка', buildBoard({ own: true, state, view }), 'single'));
    }
  } else {
    if (seat < 0) {
      boards.appendChild(
        makeSide(`${playerName(0)} — флот`, buildBoard({ own: true, state, view, forcedSeat: 0 }))
      );
      boards.appendChild(
        makeSide(`${playerName(1)} — флот`, buildBoard({ own: true, state, view, forcedSeat: 1 }))
      );
    } else {
      boards.appendChild(makeSide('Ваш флот', buildBoard({ own: true, state, view })));
      const enemyTitle = state.phase === 'over' ? 'Флот соперника (раскрыт)' : 'Флот соперника';
      boards.appendChild(makeSide(enemyTitle, buildBoard({ own: false, state, view })));
    }
  }
  root.appendChild(boards);

  if (place) {
    root.appendChild(renderControls(state, view));
    root.addEventListener('contextmenu', (e) => {
      if (e.target && e.target.closest && e.target.closest('.bs-board.own')) {
        e.preventDefault();
        if (seat >= 0 && !state.ready[seat] && !ui.pending) {
          ui.horiz = !ui.horiz;
          ui.hint = '';
          rerender();
        }
      }
    });
  } else if (state.lastShot) {
    const last = document.createElement('div');
    last.className = 'bs-last muted small';
    const who = (view.players && view.players[state.lastShot.by] && view.players[state.lastShot.by].name) || 'Игрок';
    const res = { miss: 'мимо', hit: 'ранил', sunk: 'потопил' }[state.lastShot.result] || '';
    last.textContent = `${who}: ${cellLabel(state.lastShot.cell)} — ${res}`;
    root.appendChild(last);
  }

  container.replaceChildren(root);
}

export default {
  id: 'battleship',
  title: 'Морской бой',
  tagline: 'Флот из 10 кораблей, скрытая расстановка и выстрелы по клеткам',
  glyph: '⚓',
  min: 2,
  max: 2,
  seatLabel: (seat) => (seat === 0 ? 'игрок 1' : 'игрок 2'),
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
