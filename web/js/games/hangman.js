const MAX_WRONG = 7;
const ALPHABET = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'.split('');

function normalizeWord(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/Ё/g, 'Е');
  if (!/^[А-Я]+$/.test(s)) return null;
  if (s.length < 4 || s.length > 12) return null;
  return s;
}

function firstGuesser(state, leader) {
  const n = state.scores.length;
  return (leader + 1) % n;
}

function nextGuesser(state, from) {
  const n = state.scores.length;
  const leader = state.leader;
  let s = (from + 1) % n;
  for (let k = 0; k < n && s === leader; k++) s = (s + 1) % n;
  return s;
}

function createState(playerCount) {
  const n = Math.max(2, Math.min(4, playerCount | 0));
  return {
    phase: 'setWord',
    word: null,
    guessed: [],
    wrong: 0,
    leader: 0,
    guessTurn: 1 % n,
    scores: new Array(n).fill(0),
    round: 1,
    totalRounds: n,
    lastResult: null,
  };
}

function finishRound(base, outcome) {
  const scores = base.scores.slice();
  const n = scores.length;
  if (outcome.winner === 'guessers') {
    if (outcome.finisher >= 0) {
      scores[outcome.finisher] += 2;
      for (let i = 0; i < n; i++) {
        if (i !== base.leader && i !== outcome.finisher) scores[i] += 1;
      }
    }
  } else {
    scores[base.leader] += 3;
  }
  const final = base.round >= base.totalRounds;
  return {
    ...base,
    scores,
    phase: final ? 'gameOver' : 'roundOver',
    lastResult: {
      winner: outcome.winner,
      finisher: outcome.finisher === undefined ? null : outcome.finisher,
      leader: base.leader,
      word: base.word,
      round: base.round,
    },
  };
}

function legalMoves() {
  return [];
}

function applyAction(state, seat, action) {
  if (!state || !action || !Number.isInteger(seat) || seat < 0 || seat >= state.scores.length) return null;
  if (state.phase === 'setWord') {
    if (action.type !== 'setWord' || seat !== state.leader) return null;
    const word = normalizeWord(action.word);
    if (!word) return null;
    return {
      ...state,
      word,
      guessed: [],
      wrong: 0,
      phase: 'guess',
      guessTurn: firstGuesser(state, state.leader),
      lastResult: null,
    };
  }
  if (state.phase === 'guess') {
    if (seat !== state.guessTurn || seat === state.leader) return null;
    if (action.type === 'guessLetter') {
      const letter = String(action.letter || '').toUpperCase().replace(/Ё/g, 'Е');
      if (!ALPHABET.includes(letter)) return null;
      if (state.guessed.includes(letter)) return null;
      const guessed = [...state.guessed, letter];
      if (state.word.includes(letter)) {
        const allFound = [...new Set(state.word.split(''))].every((ch) => guessed.includes(ch));
        const next = { ...state, guessed };
        if (allFound) return finishRound(next, { winner: 'guessers', finisher: seat });
        return next;
      }
      const wrong = state.wrong + 1;
      const next = { ...state, guessed, wrong };
      if (wrong >= MAX_WRONG) return finishRound(next, { winner: 'leader', finisher: null });
      return { ...next, guessTurn: nextGuesser(state, seat) };
    }
    if (action.type === 'guessWord') {
      const guess = normalizeWord(action.word);
      if (!guess) return null;
      if (guess === state.word) {
        const guessed = [...new Set([...state.guessed, ...state.word.split('')])];
        return finishRound({ ...state, guessed }, { winner: 'guessers', finisher: seat });
      }
      const wrong = state.wrong + 1;
      const next = { ...state, wrong };
      if (wrong >= MAX_WRONG) return finishRound(next, { winner: 'leader', finisher: null });
      return { ...next, guessTurn: nextGuesser(state, seat) };
    }
    return null;
  }
  if (state.phase === 'roundOver') {
    if (action.type !== 'nextRound') return null;
    const n = state.scores.length;
    const leader = (state.leader + 1) % n;
    return {
      ...state,
      phase: 'setWord',
      word: null,
      guessed: [],
      wrong: 0,
      leader,
      guessTurn: firstGuesser({ ...state, leader }, leader),
      round: state.round + 1,
      lastResult: null,
    };
  }
  return null;
}

function isOver(state) {
  if (!state || state.phase !== 'gameOver') return null;
  const scores = state.scores || [];
  let best = -1;
  let winners = [];
  scores.forEach((v, i) => {
    if (v > best) {
      best = v;
      winners = [i];
    } else if (v === best) {
      winners.push(i);
    }
  });
  const scoreStr = scores.join(' : ');
  if (winners.length === 1) return { winner: winners[0], reason: 'счёт ' + scoreStr };
  return { winner: null, reason: 'равный счёт ' + scoreStr };
}

function pname(players, i) {
  return (players && players[i] && players[i].name) || 'Игрок ' + (i + 1);
}

function info(state, seat, players) {
  if (!state) return '';
  if (state.phase === 'setWord') {
    return `Раунд ${state.round} из ${state.totalRounds} · Ведущий: ${pname(players, state.leader)}`;
  }
  if (state.phase === 'guess') {
    return `Раунд ${state.round} из ${state.totalRounds} · Ошибки: ${state.wrong}/7`;
  }
  return 'Счёт: ' + state.scores.map((v, i) => `${pname(players, i)} — ${v}`).join(' · ');
}

function turnText(state, players, mySeat) {
  if (!state) return null;
  if (state.phase === 'setWord') {
    if (mySeat === state.leader) return 'Вы ведущий — загадайте слово';
    return 'Ведущий загадывает слово: ' + pname(players, state.leader);
  }
  if (state.phase === 'guess') {
    if (mySeat === state.guessTurn) return 'Ваш ход — назовите букву или слово';
    return 'Ходит: ' + pname(players, state.guessTurn);
  }
  if (state.phase === 'roundOver') return 'Раунд окончен';
  return null;
}

function activeSeats(state) {
  if (!state) return [];
  if (state.phase === 'setWord') return [state.leader];
  if (state.phase === 'guess') return [state.guessTurn];
  return [];
}

function canAct(state, seat) {
  if (!state || seat < 0) return false;
  if (state.phase === 'setWord') return seat === state.leader;
  if (state.phase === 'guess') return seat === state.guessTurn && seat !== state.leader;
  return false;
}

const ui = {
  pending: false,
  timer: null,
  lastState: null,
  lastPhase: null,
  container: null,
  state: null,
  view: null,
  setDraft: '',
  guessDraft: '',
  err: '',
};

function rerender() {
  if (ui.container) render(ui.container, ui.state, ui.view);
}

function send(action) {
  if (!ui.view || ui.pending) return;
  ui.pending = true;
  ui.err = '';
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    ui.pending = false;
    ui.timer = null;
    rerender();
  }, 4000);
  rerender();
  ui.view.sendAction(action);
}

function svgEl(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs || {}) el.setAttribute(k, attrs[k]);
  return el;
}

function buildGallows(wrong) {
  const svg = svgEl('svg', { viewBox: '0 0 160 200', class: 'hm-gallows', 'aria-hidden': 'true' });
  const add = (tag, attrs, stage) => {
    if (wrong >= stage) svg.appendChild(svgEl(tag, attrs));
  };
  add('line', { x1: 20, y1: 185, x2: 140, y2: 185, class: 'hm-part' }, 1);
  add('line', { x1: 45, y1: 185, x2: 45, y2: 25, class: 'hm-part' }, 2);
  add('line', { x1: 45, y1: 25, x2: 110, y2: 25, class: 'hm-part' }, 3);
  add('line', { x1: 110, y1: 25, x2: 110, y2: 45, class: 'hm-part' }, 4);
  add('circle', { cx: 110, cy: 62, r: 17, class: 'hm-part hm-head' }, 5);
  add('line', { x1: 110, y1: 79, x2: 110, y2: 130, class: 'hm-part' }, 6);
  add('line', { x1: 110, y1: 95, x2: 88, y2: 115, class: 'hm-part' }, 7);
  add('line', { x1: 110, y1: 95, x2: 132, y2: 115, class: 'hm-part' }, 7);
  add('line', { x1: 110, y1: 130, x2: 90, y2: 160, class: 'hm-part' }, 7);
  add('line', { x1: 110, y1: 130, x2: 130, y2: 160, class: 'hm-part' }, 7);
  return svg;
}

function buildWord(state) {
  const wrap = document.createElement('div');
  wrap.className = 'hm-word';
  const revealAll = state.phase === 'roundOver' || state.phase === 'gameOver';
  const word = state.word || '';
  for (const ch of word) {
    const sp = document.createElement('span');
    const open = revealAll || (state.guessed || []).includes(ch);
    sp.className = 'hm-letter' + (open ? ' open' : '');
    sp.textContent = open ? ch : '';
    wrap.appendChild(sp);
  }
  return wrap;
}

function buildScores(state, view, compact = false) {
  const wrap = document.createElement('div');
  wrap.className = 'hm-scores' + (compact ? ' compact' : '');
  state.scores.forEach((sc, i) => {
    const row = document.createElement('div');
    row.className = 'hm-score' + (i === state.leader ? ' leader' : '');
    const nm = document.createElement('span');
    nm.textContent = pname(view.players, i) + (i === view.seat ? ' (вы)' : '');
    if (i === state.leader) {
      const tag = document.createElement('span');
      tag.className = 'hm-role';
      tag.textContent = 'ведущий';
      nm.append(' ', tag);
    }
    const val = document.createElement('b');
    val.textContent = sc + ' очк.';
    row.append(nm, val);
    wrap.appendChild(row);
  });
  return wrap;
}

function buildGuessPanel(state, view) {
  const seat = view.seat;
  const canGuess = seat >= 0 && state.guessTurn === seat && state.phase === 'guess' && !ui.pending && !view.over;
  const panel = document.createElement('div');
  panel.className = 'hm-play';

  panel.appendChild(buildWord(state));

  const errLine = document.createElement('div');
  errLine.className = 'hm-errors';
  const errSpan = document.createElement('span');
  errSpan.textContent = `Ошибки: ${state.wrong} / ${MAX_WRONG}`;
  errSpan.className = state.wrong >= 5 ? 'hm-warn' : '';
  errLine.appendChild(errSpan);
  panel.appendChild(errLine);

  const alpha = document.createElement('div');
  alpha.className = 'hm-alpha';
  for (const letter of ALPHABET) {
    const b = document.createElement('button');
    b.type = 'button';
    const used = state.guessed.includes(letter);
    let cls = 'hm-letter-btn';
    if (used) cls += state.word.includes(letter) ? ' used hit' : ' used miss';
    if (letter === 'Е' && state.guessed.includes('Е')) cls = cls;
    b.className = cls;
    b.textContent = letter;
    b.disabled = !canGuess || used;
    b.addEventListener('click', () => {
      if (!canGuess || used) return;
      send({ type: 'guessLetter', letter });
    });
    alpha.appendChild(b);
  }
  panel.appendChild(alpha);

  const wordRow = document.createElement('div');
  wordRow.className = 'hm-word-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 12;
  input.placeholder = canGuess ? 'Назвать слово целиком' : 'Сейчас не ваш ход';
  input.value = ui.guessDraft;
  input.disabled = !canGuess;
  input.autocomplete = 'off';
  input.addEventListener('input', () => {
    ui.guessDraft = input.value;
  });
  const submit = () => {
    if (!canGuess) return;
    const normalized = normalizeWord(input.value);
    if (!normalized) {
      ui.err = 'Слово: только русские буквы, от 4 до 12, без пробелов.';
      rerender();
      return;
    }
    ui.guessDraft = '';
    send({ type: 'guessWord', word: normalized });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'primary';
  btn.textContent = 'Назвать слово';
  btn.disabled = !canGuess || !input.value.trim();
  input.addEventListener('input', () => {
    btn.disabled = !canGuess || !input.value.trim();
  });
  btn.addEventListener('click', submit);
  wordRow.append(input, btn);
  panel.appendChild(wordRow);

  if (ui.err) {
    const err = document.createElement('div');
    err.className = 'hm-error bad small';
    err.textContent = ui.err;
    panel.appendChild(err);
  }
  if (!canGuess) {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = seat < 0
      ? 'Вы наблюдаете за игрой.'
      : 'Ждите своего хода или кликайте буквы, когда очередь дойдёт до вас.';
    panel.appendChild(note);
  }
  return panel;
}

function buildSetWordPanel(state, view) {
  const panel = document.createElement('div');
  panel.className = 'hm-setword';
  if (view.seat === state.leader) {
    const lead = document.createElement('div');
    lead.textContent = 'Вы ведущий. Загадайте существительное в именительном падеже: 4–12 русских букв, без имён собственных. Буква Ё считается как Е.';
    lead.className = 'hm-instruction';
    panel.appendChild(lead);

    const row = document.createElement('div');
    row.className = 'hm-word-row';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 12;
    input.placeholder = 'Например, КОРАБЛЬ';
    input.value = ui.setDraft;
    input.autocomplete = 'off';
    input.addEventListener('input', () => {
      ui.setDraft = input.value;
    });
    const submit = () => {
      if (ui.pending) return;
      const normalized = normalizeWord(input.value);
      if (!normalized) {
        ui.err = 'Нужно слово из русских букв от 4 до 12 (без пробелов и дефисов).';
        rerender();
        return;
      }
      ui.setDraft = '';
      send({ type: 'setWord', word: normalized });
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'primary';
    btn.textContent = ui.pending ? 'Отправка…' : 'Загадать слово';
    btn.disabled = ui.pending || !input.value.trim();
    input.addEventListener('input', () => {
      btn.disabled = ui.pending || !input.value.trim();
    });
    btn.addEventListener('click', submit);
    row.append(input, btn);
    panel.appendChild(row);
    if (ui.err) {
      const err = document.createElement('div');
      err.className = 'hm-error bad small';
      err.textContent = ui.err;
      panel.appendChild(err);
    }
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = 'Остальные игроки увидят только количество букв.';
    panel.appendChild(note);
  } else {
    const wait = document.createElement('div');
    wait.className = 'hm-wait';
    wait.textContent = `Ведущий ${pname(view.players, state.leader)} загадывает слово…`;
    panel.appendChild(wait);
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = 'Приготовьтесь угадывать буквы по очереди.';
    panel.appendChild(note);
  }
  return panel;
}

function buildResults(state, view) {
  const wrap = document.createElement('div');
  wrap.className = 'hm-result';
  const lr = state.lastResult;
  const text = document.createElement('div');
  text.className = 'hm-result-text';
  if (lr) {
    if (lr.winner === 'guessers') {
      text.textContent = `Слово «${lr.word}» разгадано! ${pname(view.players, lr.finisher)} получает 2 очка, остальные угадывающие — по 1.`;
    } else {
      text.textContent = `Слово «${lr.word}» не угадано. Ведущий ${pname(view.players, lr.leader)} получает 3 очка.`;
    }
  }
  wrap.appendChild(text);
  wrap.appendChild(buildWord(state));
  wrap.appendChild(buildScores(state, view));
  if (state.phase === 'roundOver') {
    if (view.seat >= 0) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary';
      btn.textContent = ui.pending ? 'Отправка…' : 'Следующий раунд';
      btn.disabled = ui.pending;
      btn.addEventListener('click', () => send({ type: 'nextRound' }));
      wrap.appendChild(btn);
      const note = document.createElement('div');
      note.className = 'muted small';
      note.textContent = 'Ведущий сменится по кругу.';
      wrap.appendChild(note);
    } else {
      const note = document.createElement('div');
      note.className = 'muted small';
      note.textContent = 'Ожидание следующего раунда…';
      wrap.appendChild(note);
    }
  } else {
    const note = document.createElement('div');
    note.className = 'muted small';
    note.textContent = 'Все раунды сыграны.';
    wrap.appendChild(note);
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
    if (ui.lastPhase !== state.phase) {
      ui.setDraft = '';
      ui.guessDraft = '';
      ui.err = '';
      ui.lastPhase = state.phase;
    }
  }

  const root = document.createElement('div');
  root.className = 'hm-area';

  if (state.phase === 'setWord' || state.phase === 'guess') root.appendChild(buildScores(state, view, true));
  const gallowsBox = document.createElement('div');
  gallowsBox.className = 'hm-gallows-box';
  gallowsBox.appendChild(buildGallows(state.wrong || 0));

  if (state.phase === 'setWord') {
    root.appendChild(buildSetWordPanel(state, view));
  } else if (state.phase === 'guess') {
    const main = document.createElement('div');
    main.className = 'hm-main';
    main.append(gallowsBox, buildGuessPanel(state, view));
    root.appendChild(main);
  } else {
    const main = document.createElement('div');
    main.className = 'hm-main';
    main.append(gallowsBox, buildResults(state, view));
    root.appendChild(main);
  }
  container.replaceChildren(root);
}

export default {
  id: 'hangman',
  title: 'Виселица',
  tagline: 'Угадайте слово по буквам: 7 ошибок — и ведущий победил',
  glyph: '✎',
  min: 2,
  max: 4,
  seatLabel: null,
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
