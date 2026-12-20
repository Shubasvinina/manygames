const PIECE_NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const KNIGHT_OFFS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KING_OFFS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

const rc = (i) => [i >> 3, i & 7];
const idx = (r, c) => r * 8 + c;
const inB = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

function createState() {
  const board = new Array(64).fill(null);
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let c = 0; c < 8; c++) {
    board[idx(0, c)] = { t: back[c], c: 1 };
    board[idx(1, c)] = { t: 'p', c: 1 };
    board[idx(6, c)] = { t: 'p', c: 0 };
    board[idx(7, c)] = { t: back[c], c: 0 };
  }
  return { board, turn: 0, halfmove: 0, lastMove: null };
}

function generatePseudo(board, seat) {
  const res = [];
  const push = (from, to, promo) => res.push(promo ? { from, to, promo: true } : { from, to });
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || p.c !== seat) continue;
    const [r, c] = rc(i);
    if (p.t === 'p') {
      const dir = seat === 0 ? -1 : 1;
      const startRow = seat === 0 ? 6 : 1;
      const lastRow = seat === 0 ? 0 : 7;
      const r1 = r + dir;
      if (inB(r1, c) && !board[idx(r1, c)]) {
        push(i, idx(r1, c), r1 === lastRow);
        const r2 = r + 2 * dir;
        if (r === startRow && inB(r2, c) && !board[idx(r2, c)]) push(i, idx(r2, c), false);
      }
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (!inB(nr, nc)) continue;
        const t = board[idx(nr, nc)];
        if (t && t.c !== seat) push(i, idx(nr, nc), nr === lastRow);
      }
    } else if (p.t === 'n') {
      for (const [dr, dc] of KNIGHT_OFFS) {
        const nr = r + dr, nc = c + dc;
        if (!inB(nr, nc)) continue;
        const t = board[idx(nr, nc)];
        if (!t || t.c !== seat) push(i, idx(nr, nc), false);
      }
    } else if (p.t === 'k') {
      for (const [dr, dc] of KING_OFFS) {
        const nr = r + dr, nc = c + dc;
        if (!inB(nr, nc)) continue;
        const t = board[idx(nr, nc)];
        if (!t || t.c !== seat) push(i, idx(nr, nc), false);
      }
    } else {
      const dirs = p.t === 'b' ? BISHOP_DIRS : p.t === 'r' ? ROOK_DIRS : [...BISHOP_DIRS, ...ROOK_DIRS];
      for (const [dr, dc] of dirs) {
        let nr = r + dr, nc = c + dc;
        while (inB(nr, nc)) {
          const t = board[idx(nr, nc)];
          if (!t) push(i, idx(nr, nc), false);
          else {
            if (t.c !== seat) push(i, idx(nr, nc), false);
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    }
  }
  return res;
}

function isSquareAttacked(board, r, c, by) {
  const pdir = by === 0 ? -1 : 1;
  const pr = r - pdir;
  for (const dc of [-1, 1]) {
    const pc = c + dc;
    if (!inB(pr, pc)) continue;
    const p = board[idx(pr, pc)];
    if (p && p.c === by && p.t === 'p') return true;
  }
  for (const [dr, dc] of KNIGHT_OFFS) {
    const nr = r + dr, nc = c + dc;
    if (!inB(nr, nc)) continue;
    const p = board[idx(nr, nc)];
    if (p && p.c === by && p.t === 'n') return true;
  }
  for (const [dr, dc] of KING_OFFS) {
    const nr = r + dr, nc = c + dc;
    if (!inB(nr, nc)) continue;
    const p = board[idx(nr, nc)];
    if (p && p.c === by && p.t === 'k') return true;
  }
  for (const [dr, dc] of ROOK_DIRS) {
    let nr = r + dr, nc = c + dc;
    while (inB(nr, nc)) {
      const p = board[idx(nr, nc)];
      if (p) {
        if (p.c === by && (p.t === 'r' || p.t === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  for (const [dr, dc] of BISHOP_DIRS) {
    let nr = r + dr, nc = c + dc;
    while (inB(nr, nc)) {
      const p = board[idx(nr, nc)];
      if (p) {
        if (p.c === by && (p.t === 'b' || p.t === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }
  return false;
}

function findKing(board, color) {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.t === 'k' && p.c === color) return rc(i);
  }
  return null;
}

function inCheck(state, color) {
  const k = findKing(state.board, color);
  if (!k) return false;
  return isSquareAttacked(state.board, k[0], k[1], 1 - color);
}

function legalMoves(state, seat) {
  if (!state || state.turn !== seat) return [];
  const pseudo = generatePseudo(state.board, seat);
  const out = [];
  for (const mv of pseudo) {
    const nb = state.board.slice();
    const p = nb[mv.from];
    nb[mv.from] = null;
    nb[mv.to] = mv.promo ? { t: 'q', c: seat } : p;
    const k = findKing(nb, seat);
    if (!k) continue;
    if (!isSquareAttacked(nb, k[0], k[1], 1 - seat)) out.push(mv);
  }
  return out;
}

function applyAction(state, seat, action) {
  if (!action) return null;
  const moves = legalMoves(state, seat);
  const mv = moves.find((m) => m.from === action.from && m.to === action.to);
  if (!mv) return null;
  const board = state.board.slice();
  const p = board[mv.from];
  const capture = !!board[mv.to];
  board[mv.from] = null;
  board[mv.to] = mv.promo ? { t: 'q', c: seat } : p;
  const halfmove = capture || p.t === 'p' ? 0 : (state.halfmove || 0) + 1;
  return {
    ...state,
    board,
    turn: 1 - seat,
    halfmove,
    lastMove: { from: mv.from, to: mv.to },
    promoted: !!mv.promo,
  };
}

function isOver(state) {
  const moves = legalMoves(state, state.turn);
  if (moves.length === 0) {
    if (inCheck(state, state.turn)) return { winner: 1 - state.turn, reason: 'мат' };
    return { winner: null, reason: 'пат' };
  }
  if ((state.halfmove || 0) >= 100) {
    return { winner: null, reason: '50 ходов без взятий и ходов пешками' };
  }
  return null;
}

function info(state) {
  if (!state) return '';
  const parts = [];
  if (inCheck(state, state.turn)) parts.push('Шах!');
  if (state.promoted) parts.push('Пешка стала ферзём');
  return parts.join(' · ');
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
  if (p && p.c === v.seat && moves.some((m) => m.from === i)) {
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
    ui.sel = null;
  }

  const flip = view.seat === 1;
  const myTurn = view.seat >= 0 && state.turn === view.seat && !view.over;
  const moves = myTurn ? legalMoves(state, view.seat) : [];
  const targets = new Set();
  if (ui.sel !== null) {
    for (const m of moves) if (m.from === ui.sel) targets.add(m.to);
  }
  const movable = new Set(moves.map((m) => m.from));
  const checked = inCheck(state, state.turn) ? findKing(state.board, state.turn) : null;
  const checkedIdx = checked ? idx(checked[0], checked[1]) : -1;

  const root = document.createElement('div');
  root.className = 'board chess-board';
  for (let dr = 0; dr < 8; dr++) {
    for (let dc = 0; dc < 8; dc++) {
      const r = flip ? 7 - dr : dr;
      const c = flip ? 7 - dc : dc;
      const i = idx(r, c);
      const sq = document.createElement('div');
      sq.className = 'sq ' + ((r + c) % 2 === 1 ? 'dark' : 'light');
      if (state.lastMove && (state.lastMove.from === i || state.lastMove.to === i)) sq.classList.add('last');
      if (ui.sel === i) sq.classList.add('sel');
      if (i === checkedIdx) sq.classList.add('check');
      const piece = state.board[i];
      if (piece) {
        if (movable.has(i) && myTurn && !ui.pending) sq.classList.add('movable');
        const el = document.createElement('div');
        el.className = 'piece chess-piece ' + (piece.c === 0 ? 'white' : 'black') + ' ' + PIECE_NAME[piece.t];
        sq.appendChild(el);
      }
      if (myTurn && !ui.pending && targets.has(i)) {
        const hint = document.createElement('div');
        hint.className = piece ? 'hint ring' : 'hint';
        sq.appendChild(hint);
      }
      sq.addEventListener('click', () => onSquare(i));
      root.appendChild(sq);
    }
  }
  container.replaceChildren(root);
}

export default {
  id: 'chess',
  title: 'Шахматы',
  tagline: 'Базовые правила: мат, шах, превращение в ферзя',
  glyph: '♞',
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
