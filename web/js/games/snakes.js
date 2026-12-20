const PLAYER_COLORS = ['#e5484d', '#3b82f6', '#22c55e', '#f59e0b'];
const LADDERS = { 2: 38, 7: 14, 8: 31, 15: 26, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 78: 98 };
const SNAKES = { 16: 6, 46: 25, 49: 11, 62: 19, 64: 60, 74: 53, 89: 68, 92: 88, 95: 75, 99: 80 };

function rollDie() {
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return (a[0] % 6) + 1;
  }
  return Math.floor(Math.random() * 6) + 1;
}

function createState(playerCount) {
  const n = Math.max(2, Math.min(4, playerCount | 0));
  return { pos: new Array(n).fill(0), turn: 0, die: null, last: null, winner: null, moveNo: 0 };
}

function legalMoves(state, seat) {
  if (!state || state.winner !== null || state.turn !== seat) return [];
  return [{ type: 'roll' }];
}

function applyAction(state, seat, action) {
  if (!state || !action || action.type !== 'roll') return null;
  if (state.winner !== null || state.turn !== seat) return null;
  const die = rollDie();
  const from = state.pos[seat];
  const raw = from + die;
  let to;
  let event = 'move';
  if (raw > 100) {
    to = from;
    event = 'overshoot';
  } else if (LADDERS[raw] !== undefined) {
    to = LADDERS[raw];
    event = 'ladder';
  } else if (SNAKES[raw] !== undefined) {
    to = SNAKES[raw];
    event = 'snake';
  } else {
    to = raw;
    if (to === 100) event = 'finish';
  }
  const pos = state.pos.slice();
  pos[seat] = to;
  const winner = to === 100 ? seat : null;
  const n = pos.length;
  return {
    ...state,
    pos,
    turn: winner !== null ? state.turn : (seat + 1) % n,
    die,
    winner,
    moveNo: (state.moveNo || 0) + 1,
    last: { seat, die, from, raw, to, event },
  };
}

function isOver(state) {
  if (state && state.winner !== null && state.winner !== undefined) {
    return { winner: state.winner, reason: 'финиш' };
  }
  return null;
}

function info() {
  return 'Кубик бросает хост, нужно точное попадание на 100';
}

function lastText(state, players) {
  const l = state.last;
  if (!l) return 'Бросайте кубик, чтобы начать.';
  const name = players[l.seat] ? players[l.seat].name : 'Игрок';
  if (l.event === 'overshoot') return `${name} бросил ${l.die} — перебор, остаётся на ${l.from}.`;
  if (l.event === 'ladder') return `${name} бросил ${l.die}: ${l.from} → ${l.raw}, лестница на ${l.to}!`;
  if (l.event === 'snake') return `${name} бросил ${l.die}: ${l.from} → ${l.raw}, змея на ${l.to}.`;
  if (l.event === 'finish') return `${name} бросил ${l.die}: ${l.from} → 100. Финиш!`;
  return `${name} бросил ${l.die}: ${l.from} → ${l.to}.`;
}

const ui = { pending: false, timer: null, lastState: null, container: null, state: null, view: null };

function rerender() {
  if (ui.container) render(ui.container, ui.state, ui.view);
}

function onRoll() {
  const s = ui.state, v = ui.view;
  if (!s || !v || v.over || v.seat < 0 || s.turn !== v.seat || ui.pending || s.winner !== null) return;
  ui.pending = true;
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    ui.pending = false;
    ui.timer = null;
    rerender();
  }, 5000);
  rerender();
  v.sendAction({ type: 'roll' });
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

  const root = document.createElement('div');
  root.className = 'snakes-area';

  const top = document.createElement('div');
  top.className = 'snakes-top';

  const dieBox = document.createElement('div');
  dieBox.className = 'die-box';
  const die = document.createElement('div');
  die.className = 'die' + (state.die ? '' : ' empty');
  die.textContent = state.die || '?';
  const dieLabel = document.createElement('span');
  dieLabel.className = 'muted small';
  dieLabel.textContent = 'кубик';
  dieBox.append(die, dieLabel);
  top.appendChild(dieBox);

  const rollCol = document.createElement('div');
  rollCol.className = 'roll-col';
  const btn = document.createElement('button');
  btn.className = 'primary';
  btn.textContent = ui.pending ? 'Бросок…' : 'Бросить кубик';
  const canRoll = view.canAct && view.seat >= 0 && state.turn === view.seat && state.winner === null && !ui.pending && !view.over;
  btn.disabled = !canRoll;
  btn.addEventListener('click', onRoll);
  const status = document.createElement('div');
  status.className = 'snakes-status';
  status.textContent = lastText(state, view.players || []);
  rollCol.append(btn, status);
  top.appendChild(rollCol);
  root.appendChild(top);

  const board = document.createElement('div');
  board.className = 'board snakes-board';
  for (let row = 9; row >= 0; row--) {
    const cells = [];
    if (row % 2 === 0) for (let c = 1; c <= 10; c++) cells.push(row * 10 + c);
    else for (let c = 10; c >= 1; c--) cells.push(row * 10 + c);
    for (const n of cells) {
      const cell = document.createElement('div');
      cell.className = 'sq';
      if (LADDERS[n] !== undefined) cell.classList.add('ladder');
      if (SNAKES[n] !== undefined) cell.classList.add('snake');
      if (n === 100) cell.classList.add('finish');
      if (LADDERS[n] !== undefined || SNAKES[n] !== undefined) {
        cell.title = LADDERS[n] !== undefined ? `Лестница ${n} → ${LADDERS[n]}` : `Змея ${n} → ${SNAKES[n]}`;
      }
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(n);
      cell.appendChild(num);
      if (LADDERS[n] !== undefined) {
        const mark = document.createElement('span');
        mark.className = 'mark';
        mark.textContent = '▲' + LADDERS[n];
        cell.appendChild(mark);
      } else if (SNAKES[n] !== undefined) {
        const mark = document.createElement('span');
        mark.className = 'mark';
        mark.textContent = '▼' + SNAKES[n];
        cell.appendChild(mark);
      }
      const tokens = document.createElement('div');
      tokens.className = 'tokens';
      state.pos.forEach((pos, i) => {
        if (pos === n) {
          const t = document.createElement('div');
          t.className = 'token';
          t.style.background = PLAYER_COLORS[i % PLAYER_COLORS.length];
          t.textContent = String(i + 1);
          const pname = view.players && view.players[i] ? view.players[i].name : 'Игрок ' + (i + 1);
          t.title = pname;
          tokens.appendChild(t);
        }
      });
      if (tokens.childNodes.length) cell.appendChild(tokens);
      board.appendChild(cell);
    }
  }
  root.appendChild(board);
  container.replaceChildren(root);
}

export default {
  id: 'snakes',
  title: 'Змейки и лестницы',
  tagline: 'Настолка с кубиком на 2–4 игроков',
  glyph: '⚄',
  min: 2,
  max: 4,
  seatLabel: null,
  createState,
  legalMoves,
  applyAction,
  isOver,
  info,
  render,
};
