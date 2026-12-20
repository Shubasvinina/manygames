const MAX_STAT = 100;
const STAMINA_REGEN = 15;
const CARD_UI = {
  strike: {
    title: 'Обычный удар',
    desc: 'Урон 10 · выносливость 10',
    cost: 10,
  },
  defend: {
    title: 'Защита',
    desc: 'Следующий удар −30% · выносливость 5',
    cost: 5,
  },
  crit: {
    title: 'Критический удар',
    desc: 'Урон 30 · выносливость 35',
    cost: 35,
  },
  heal: {
    title: 'Лечение',
    desc: '+15 здоровья · пропуск хода',
    cost: 0,
  },
};
const CARDS = {
  strike: { title: 'Обычный удар', cost: 10, damage: 10, reduced: 7 },
  defend: { title: 'Защита', cost: 5 },
  crit: { title: 'Критический удар', cost: 35, damage: 30, reduced: 21 },
  heal: { title: 'Лечение', cost: 0, heal: 15 },
};

function rndInt(max) {
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    const a = new Uint32Array(1);
    globalThis.crypto.getRandomValues(a);
    return a[0] % max;
  }
  return Math.floor(Math.random() * max);
}

function dealHand() {
  const extra = rndInt(2) === 0 ? 'crit' : 'heal';
  return ['strike', 'defend', extra];
}

function playableActions(state, seat) {
  if (!state || state.phase === 'over') return [];
  if (seat < 0 || seat > 1 || state.turn !== seat) return [];
  const hand = (state.hands && state.hands[seat]) || [];
  const stamina = state.stamina && state.stamina[seat];
  if (typeof stamina !== 'number') return [];
  return hand
    .filter((type) => CARDS[type] && CARDS[type].cost <= stamina)
    .map((type) => ({ type }));
}

function beginTurn(state, seat) {
  const next = {
    ...state,
    turn: seat,
    health: state.health.slice(),
    stamina: state.stamina.slice(),
    shield: state.shield.slice(),
    hands: [[], []],
  };
  next.stamina[seat] = Math.min(MAX_STAT, next.stamina[seat] + STAMINA_REGEN);
  next.hands[seat] = dealHand();
  let guard = 0;
  while (guard++ < 20 && playableActions(next, seat).length === 0) {
    next.lastEvent = { type: 'skip', seat };
    next.moveNo = (next.moveNo || 0) + 1;
    next.hands = [[], []];
    seat = 1 - seat;
    next.turn = seat;
    next.stamina = next.stamina.slice();
    next.stamina[seat] = Math.min(MAX_STAT, next.stamina[seat] + STAMINA_REGEN);
    next.hands[seat] = dealHand();
  }
  return next;
}

function createState() {
  const base = {
    phase: 'play',
    health: [100, 100],
    stamina: [100, 100],
    shield: [false, false],
    turn: 0,
    hands: [[], []],
    winner: null,
    moveNo: 0,
    lastAction: null,
    lastEvent: null,
  };
  return beginTurn(base, 0);
}

function legalMoves(state, seat) {
  return playableActions(state, seat);
}

function applyAction(state, seat, action) {
  if (!state || !action || state.phase === 'over') return null;
  if (seat < 0 || seat > 1 || state.turn !== seat) return null;
  const type = action.type;
  const card = CARDS[type];
  if (!card) return null;
  const hand = (state.hands && state.hands[seat]) || [];
  if (!hand.includes(type)) return null;
  if (state.stamina[seat] < card.cost) return null;

  const other = 1 - seat;
  const health = state.health.slice();
  const stamina = state.stamina.slice();
  const shield = state.shield.slice();
  stamina[seat] -= card.cost;
  const lastAction = { seat, type, title: card.title };

  if (type === 'defend') {
    shield[seat] = true;
    lastAction.shield = true;
  } else if (type === 'heal') {
    const before = health[seat];
    health[seat] = Math.min(MAX_STAT, before + card.heal);
    lastAction.heal = health[seat] - before;
    lastAction.targetHealth = health[seat];
  } else {
    const reduced = !!shield[other];
    const damage = reduced ? card.reduced : card.damage;
    if (reduced) shield[other] = false;
    health[other] = Math.max(0, health[other] - damage);
    lastAction.damage = damage;
    lastAction.reduced = reduced;
    lastAction.targetHealth = health[other];
  }

  const next = {
    ...state,
    health,
    stamina,
    shield,
    hands: [[], []],
    lastAction,
    lastEvent: null,
    moveNo: (state.moveNo || 0) + 1,
  };

  if (health[other] <= 0) {
    return { ...next, phase: 'over', winner: seat, turn: seat };
  }
  return beginTurn(next, other);
}

function isOver(state) {
  if (!state) return null;
  if (state.phase === 'over' || state.winner !== null && state.winner !== undefined) {
    return {
      winner: state.winner,
      reason: 'здоровье соперника на нуле',
    };
  }
  if (state.health && state.health[0] <= 0) {
    return { winner: 1, reason: 'здоровье соперника на нуле' };
  }
  if (state.health && state.health[1] <= 0) {
    return { winner: 0, reason: 'здоровье соперника на нуле' };
  }
  return null;
}

function playerName(players, seat) {
  return (players && players[seat] && players[seat].name) || `Игрок ${seat + 1}`;
}

function cardLabel(type) {
  const info = CARD_UI[type];
  return info ? info.title : type;
}

function info(state, seat, players) {
  if (!state) return '';
  const parts = [];
  if (state.lastEvent && state.lastEvent.type === 'skip') {
    parts.push(`${playerName(players, state.lastEvent.seat)} пропускает ход — не хватает выносливости`);
  }
  if (state.lastAction) {
    const a = state.lastAction;
    const name = playerName(players, a.seat);
    if (a.type === 'strike' || a.type === 'crit') {
      const reduction = a.reduced ? ' (защита −30%)' : '';
      parts.push(`${name}: ${cardLabel(a.type).toLowerCase()} — ${a.damage} урона${reduction}`);
    } else if (a.type === 'defend') {
      parts.push(`${name}: защита — следующий удар слабее на 30%`);
    } else if (a.type === 'heal') {
      parts.push(`${name}: лечение +${a.heal} здоровья`);
    }
  }
  return parts.join(' · ');
}

function turnText(state, players, mySeat) {
  if (!state || state.phase === 'over') return null;
  if (state.turn === mySeat) return 'Ваш ход — выберите карту';
  return 'Ходит: ' + playerName(players, state.turn);
}

function activeSeats(state) {
  if (!state || state.phase === 'over') return [];
  return [state.turn];
}

function canAct(state, seat) {
  return playableActions(state, seat).length > 0;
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
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    ui.pending = false;
    ui.timer = null;
    rerender();
  }, 4000);
  rerender();
  v.sendAction(action);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function percent(value, max) {
  return Math.max(0, Math.min(100, (Math.max(0, value) / max) * 100));
}

function buildStat(label, value, cls) {
  const row = el('div', 'pb-stat');
  const head = el('div', 'pb-stat-head');
  head.appendChild(el('span', '', label));
  head.appendChild(el('span', 'pb-stat-value', `${Math.round(value)}/${MAX_STAT}`));
  row.appendChild(head);
  const track = el('div', 'pb-bar');
  const fill = el('div', `pb-bar-fill ${cls}`);
  fill.style.width = percent(value, MAX_STAT) + '%';
  if (value <= 25) fill.classList.add('low');
  track.appendChild(fill);
  row.appendChild(track);
  return row;
}

function buildFighter(state, view, seat) {
  const active = state.phase !== 'over' && state.turn === seat;
  const fighter = el('div', `pb-fighter p${seat}` + (active ? ' active' : ''));
  if (state.shield && state.shield[seat]) fighter.classList.add('shielded');
  if (state.lastAction) {
    const a = state.lastAction;
    if ((a.type === 'strike' || a.type === 'crit') && 1 - a.seat === seat) fighter.classList.add('hit');
    if (a.type === 'heal' && a.seat === seat) fighter.classList.add('healed');
    if (a.type === 'defend' && a.seat === seat) fighter.classList.add('guarded');
  }
  const name = el('div', 'pb-fighter-name');
  name.appendChild(el('span', '', playerName(view.players, seat)));
  if (view.seat === seat) name.appendChild(el('span', 'pb-you', 'вы'));
  if (active) name.appendChild(el('span', 'pb-turn', 'ход'));
  fighter.appendChild(name);
  const pig = el('div', `pb-pig p${seat}`);
  pig.setAttribute('role', 'img');
  pig.setAttribute('aria-label', playerName(view.players, seat));
  fighter.appendChild(pig);
  fighter.appendChild(buildStat('Здоровье', state.health[seat], 'hp'));
  fighter.appendChild(buildStat('Выносливость', state.stamina[seat], 'stamina'));
  const shieldText = state.shield && state.shield[seat]
    ? 'Защита: следующий удар −30%'
    : 'Защита не активна';
  const shield = el('div', 'pb-shield' + (state.shield && state.shield[seat] ? ' on' : ''), shieldText);
  fighter.appendChild(shield);
  return fighter;
}

function buildCard(type, interactive, disabled, note) {
  const info = CARD_UI[type];
  const card = el('button', `pb-card ${type}` + (disabled ? ' disabled' : ''));
  card.type = 'button';
  card.disabled = !!disabled;
  const top = el('div', 'pb-card-top');
  top.appendChild(el('span', 'pb-card-title', info ? info.title : type));
  if (interactive) top.appendChild(el('span', 'pb-card-cost', `−${info.cost} вын.`));
  card.appendChild(top);
  if (info) card.appendChild(el('div', 'pb-card-desc', note || info.desc));
  if (interactive) {
    card.addEventListener('click', () => {
      const v = ui.view;
      const s = ui.state;
      if (!v || !s || ui.pending || v.over || v.seat < 0 || s.turn !== v.seat) return;
      if (!playableActions(s, v.seat).some((a) => a.type === type)) return;
      send({ type });
    });
  }
  return card;
}

function buildHand(state, view) {
  const wrap = el('div', 'pb-hand');
  const activeSeat = state.turn;
  const myTurn = view.seat >= 0 && view.seat === activeSeat && state.phase !== 'over' && !view.over;
  const spectator = view.seat < 0;
  const hand = (state.hands && state.hands[activeSeat]) || [];
  const title = el('div', 'pb-hand-title');
  if (state.phase === 'over' || view.over) {
    title.textContent = 'Бой завершён';
    wrap.appendChild(title);
    wrap.appendChild(el('div', 'pb-hand-note', 'Здоровье одного из игроков опустилось до нуля.'));
    return wrap;
  }
  if (myTurn || spectator) {
    title.textContent = spectator
      ? `Наблюдение · рука: ${playerName(view.players, activeSeat)}`
      : 'Ваши карты — выберите одну';
    wrap.appendChild(title);
    const cards = el('div', 'pb-cards');
    const allowed = new Set(playableActions(state, activeSeat).map((a) => a.type));
    for (const type of hand) {
      const affordable = allowed.has(type);
      const disabled = spectator || !myTurn || !affordable || ui.pending;
      let note = CARD_UI[type] ? CARD_UI[type].desc : '';
      if (!spectator && !affordable && state.stamina[activeSeat] < (CARD_UI[type] ? CARD_UI[type].cost : Infinity)) {
        note = `Не хватает выносливости (нужно ${CARD_UI[type].cost})`;
      }
      cards.appendChild(buildCard(type, !spectator && myTurn, disabled, note));
    }
    wrap.appendChild(cards);
    if (ui.pending) wrap.appendChild(el('div', 'pb-hand-note', 'Отправка хода…'));
    else if (myTurn && ![...allowed].some((type) => hand.includes(type))) {
      wrap.appendChild(el('div', 'pb-hand-note', 'Нет доступных карт — ход будет пропущен.'));
    }
    return wrap;
  }
  const other = 1 - view.seat;
  title.textContent = 'Ход соперника';
  wrap.appendChild(title);
  const cards = el('div', 'pb-cards backs');
  for (let i = 0; i < 3; i++) {
    cards.appendChild(el('div', 'pb-card back', '?'));
  }
  wrap.appendChild(cards);
  wrap.appendChild(el('div', 'pb-hand-note', `${playerName(view.players, other)} выбирает карту. Ваши карты появятся в ваш ход.`));
  return wrap;
}

function render(container, state, view) {
  ui.container = container;
  ui.state = state;
  ui.view = view;
  if (state !== ui.lastState) {
    ui.lastState = state;
    clearPending();
  }
  const root = el('div', 'pb-area');
  const arena = el('div', 'pb-arena');
  arena.appendChild(buildFighter(state, view, 0));
  arena.appendChild(el('div', 'pb-vs', 'VS'));
  arena.appendChild(buildFighter(state, view, 1));
  root.appendChild(arena);
  root.appendChild(buildHand(state, view));
  if (state.lastAction || (state.lastEvent && state.lastEvent.type === 'skip')) {
    const log = info(state, view && view.seat, view && view.players) || '';
    if (log) root.appendChild(el('div', 'pb-log', log));
  }
  container.replaceChildren(root);
}

export default {
  id: 'pigbattle',
  title: 'Батл свиней',
  tagline: '1 на 1: здоровье, выносливость и три карты на ход',
  glyph: '⚔',
  min: 2,
  max: 2,
  seatLabel: (seat) => (seat === 0 ? 'красный' : 'синий'),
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
