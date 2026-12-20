const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const rc = (i) => [i >> 3, i & 7];
const idx = (r, c) => r * 8 + c;
const inB = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

function jumpsFor(board, from) {
  const piece = board[from];
  if (!piece) return [];
  const [r, c] = rc(from);
  const res = [];
  for (const [dr, dc] of DIRS) {
    const mr = r + dr, mc = c + dc, lr = r + 2 * dr, lc = c + 2 * dc;
    if (!inB(lr, lc)) continue;
    const mid = board[idx(mr, mc)];
    const land = board[idx(lr, lc)];
    if (mid && mid.p !== piece.p && !land) res.push({ from, to: idx(lr, lc), kind: 'jump' });
  }
  return res;
}

function allJumps(board, seat) {
  const res = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.p === seat) res.push(...jumpsFor(board, i));
  }
  return res;
}

function legalMoves(state, seat) {
  if (!state || state.turn !== seat) return [];
  const board = state.board;
  if (state.chain !== null && state.chain !== undefined) {
    return jumpsFor(board, state.chain);
  }
  const jumps = allJumps(board, seat);
  if (jumps.length) return jumps;
  const steps = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.p !== seat) continue;
    const [r, c] = rc(i);
    const dirs = p.k ? DIRS : (p.p === 0 ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]]);
    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      if (inB(nr, nc) && !board[idx(nr, nc)]) steps.push({ from: i, to: idx(nr, nc), kind: 'step' });
    }
  }
  return steps;
}

function createState() {
  const board = new Array(64).fill(null);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 !== 1) continue;
      if (r <= 2) board[idx(r, c)] = { p: 1, k: false };
      else if (r >= 5) board[idx(r, c)] = { p: 0, k: false };
    }
  }
  return { board, turn: 0, chain: null, plyNoCap: 0, lastMove: null };
}

function applyAction(state, seat, action) {
  if (!action) return null;
  const moves = legalMoves(state, seat);
  const mv = moves.find((m) => m.from === action.from && m.to === action.to);
  if (!mv) return null;
  const board = state.board.slice();
  const piece = { ...board[mv.from] };
  board[mv.from] = null;
  if (mv.kind === 'jump') board[(mv.from + mv.to) / 2] = null;
  const [r] = rc(mv.to);
  let promoted = false;
  if (!piece.k && ((piece.p === 0 && r === 0) || (piece.p === 1 && r === 7))) {
    piece.k = true;
    promoted = true;
  }
  board[mv.to] = piece;
  const next = { ...state, board, lastMove: { from: mv.from, to: mv.to } };
  if (mv.kind === 'jump') {
    next.plyNoCap = 0;
    if (!promoted && jumpsFor(board, mv.to).length) {
      next.chain = mv.to;
      return next;
    }
    next.chain = null;
    next.turn = 1 - seat;
    return next;
  }
  next.chain = null;
  next.plyNoCap = piece.k ? (state.plyNoCap || 0) + 1 : 0;
  next.turn = 1 - seat;
  return next;
}

function isOver(state) {
  const moves = legalMoves(state, state.turn);
  if (moves.length === 0) {
    return { winner: 1 - state.turn, reason: 'нет ходов' };
  }
  if ((state.plyNoCap || 0) >= 80) {
    return { winner: null, reason: '40 ходов без взятий и движения простых' };
  }
  return null;
}

function info(state) {
  if (!state) return '';
  if (state.chain !== null && state.chain !== undefined) return 'Продолжайте взятие этой же шашкой';
  if (allJumps(state.board, state.turn).length) return 'Обязательное взятие';
  return '';
}

const ui = { sel: null, pending: false, timer: null, lastState: null, container: null, state: null, view: null };

function rerender() {
  if (ui.container) render(ui.container, ui.state, ui.view);
}

function onSquare(i) {
  const s = ui.state, v = ui.view;
  if (!s || !v || v.over || v.seat < 0 || s.turn !== v.seat || ui.pending) return;
  const moves = legalMoves(s, v.seat);
  if (ui.sel !== null) {
    const mv = moves.find((m) => m.from === ui.sel && m.to === i);
    if (mv) {
      ui.pending = true;
      if (ui.timer) clearTimeout(ui.timer);
      ui.timer = setTimeout(() => {
        ui.pending = false;
        ui.timer = null;
        rerender();
      }, 5000);
      rerender();
      v.sendAction({ from: mv.from, to: mv.to });
      return;
    }
  }
  const p = s.board[i];
  if (p && p.p === v.seat && moves.some((m) => m.from === i)) {
    ui.sel = i;
    rerender();
  } else if (ui.sel !== null) {
    ui.sel = null;
    rerender();
  }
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
    const myTurn = view.seat >= 0 && state.turn === view.seat && !view.over;
    ui.sel = myTurn && state.chain !== null && state.chain !== undefined ? state.chain : null;
  }

  const flip = view.seat === 1;
  const myTurn = view.seat >= 0 && state.turn === view.seat && !view.over;
  const moves = myTurn ? legalMoves(state, view.seat) : [];
  const targets = new Map();
  if (ui.sel !== null) {
    for (const m of moves) if (m.from === ui.sel) targets.set(m.to, m);
  }
  const movable = new Set(moves.map((m) => m.from));

  const root = document.createElement('div');
  root.className = 'board checkers-board';
  for (let dr = 0; dr < 8; dr++) {
    for (let dc = 0; dc < 8; dc++) {
      const r = flip ? 7 - dr : dr;
      const c = flip ? 7 - dc : dc;
      const i = idx(r, c);
      const sq = document.createElement('div');
      sq.className = 'sq ' + ((r + c) % 2 === 1 ? 'dark' : 'light');
      if (state.lastMove && (state.lastMove.from === i || state.lastMove.to === i)) sq.classList.add('last');
      if (ui.sel === i) sq.classList.add('sel');
      if (i === state.chain) sq.classList.add('chain');
      const piece = state.board[i];
      if (piece) {
        if (movable.has(i) && myTurn && !ui.pending) sq.classList.add('movable');
        const el = document.createElement('div');
        el.className = 'piece checkers-piece p' + piece.p + (piece.k ? ' king' : '');
        if (piece.k) el.textContent = '♛';
        sq.appendChild(el);
      }
      if (myTurn && !ui.pending && targets.has(i)) {
        const dot = document.createElement('div');
        dot.className = 'hint' + (targets.get(i).kind === 'jump' ? ' capture' : '');
        sq.appendChild(dot);
      }
      sq.addEventListener('click', () => onSquare(i));
      root.appendChild(sq);
    }
  }
  container.replaceChildren(root);
}

export default {
  id: 'checkers',
  title: 'Шашки',
  tagline: 'Русские шашки, обязательное взятие, дамки',
  glyph: '◉',
  min: 2,
  max: 2,
  seatLabel: (seat) => (seat === 0 ? 'белые' : 'чёрные'),
  createState,
  legalMoves,
  applyAction,
  isOver,
  info,
  render,
};
