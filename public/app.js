import { t, setLang, getLang } from './i18n.js';
import { play, setMuted, isMuted, unlock } from './sfx.js';
import { connect } from './net.js';
import { createLocal } from './local.js';
import { config, site, inApp } from './config.js';
import { mountAds } from './ads.js';
import { AppSR } from './speech.js';
import { initBilling, buyAdFree, donateUrl } from './monetize.js';
import { KO_LETTERS, EN_LETTERS, normalizeWord, initialOf } from '../shared/chars.js';

const $ = (id) => document.getElementById(id);
const RING = 326.73;
const DICT_VERSION = 2; // 2: one-letter words allowed
const COLORS = ['#ffc83d', '#3db5ff', '#ff8fc4', '#2fd6a0'];
const lettersOf = (lang) => (lang === 'ko' ? KO_LETTERS : EN_LETTERS);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

const st = {
  mode: null, // 'single' | 'online'
  setupMode: null, // 'single' | 'create' | 'join'
  transport: null, view: null, offset: 0, you: null, code: null, names: {},
  seenSeq: 0, prevPhase: null, keysLang: null, lastSecond: null,
  lastSubmit: 0, composing: false, submitAfterComposition: false, wasMyTurn: false, localData: null,
  roundWords: [], allWords: [], combo: 0, bestCombo: 0, voteWord: null, connKind: null,
};

/* ---------- small helpers ---------- */
function shake(el) {
  if (!el) return;
  el.classList.remove('shake');
  void el.offsetWidth; // restart the animation
  el.classList.add('shake');
  el.addEventListener('animationend', () => el.classList.remove('shake'), { once: true });
}
function buzz(ms) { try { navigator.vibrate?.(ms); } catch { /* not supported */ } }
// A short floating label ("+1", "🔥 3 combo!") that rises from an element.
function floatText(text, anchor, cls = '') {
  const r = anchor?.getBoundingClientRect?.();
  const el = document.createElement('span');
  el.className = `float ${cls}`;
  el.textContent = text;
  el.style.left = `${r ? r.left + r.width / 2 : window.innerWidth / 2}px`;
  el.style.top = `${r ? r.top + r.height / 2 : window.innerHeight / 2}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1100);
}
const randomNick = () => `${t('nicks')[Math.floor(Math.random() * t('nicks').length)]}${100 + Math.floor(Math.random() * 900)}`;
let toastTimer;
function toast(msg, bad = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('bad', bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
const nameOf = (id) => st.names[id] ?? '?';
let popping = false; // true while we ourselves are stepping back to the home entry
function syncHistory(screen) {
  if (screen !== 'home' && !history.state?.wr) history.pushState({ wr: 1 }, '');
  else if (screen === 'home' && history.state?.wr && !popping) { popping = true; history.back(); }
}
function show(screen) {
  syncHistory(screen);
  document.querySelectorAll('[data-screen]').forEach((el) => { el.hidden = el.id !== `s-${screen}`; });
  document.body.classList.toggle('in-game', screen === 'game'); // the game screen is sized to fit the viewport exactly
  window.scrollTo(0, 0);
  setTimeout(mountAds, 0);
}
const currentScreen = () => [...document.querySelectorAll('[data-screen]')].find((e) => !e.hidden)?.id.slice(2);

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.title = t('title');
  $('btn-lang').textContent = t('langBtn');
  $('btn-mic').textContent = '🎤';
  $('btn-mic').setAttribute('aria-label', t('mic'));
  $('btn-mute').textContent = isMuted() ? '🔇' : '🔊';
  $('btn-mute').setAttribute('aria-label', isMuted() ? t('unmute') : t('mute'));
  for (const o of $('f-time').options) o.textContent = `${o.value}${t('sec')}`;
  for (const o of $('f-rounds').options) o.textContent = `${o.value}${t('roundsUnit')}`;
  for (const o of $('f-max').options) o.textContent = `${o.value}${t('people')}`;
  renderHeroKeys();
  if (st.setupMode) setupLabels();
  if (st.view) render(st.view);
}

/* ---------- keycaps ---------- */
function renderHeroKeys() {
  const sample = getLang() === 'ko' ? ['ㅅ', 'ㅇ', 'ㄱ', 'ㅈ', 'ㅎ'] : ['w', 'o', 'r', 'd', 's'];
  $('hero-keys').innerHTML = sample.map((c, i) => `<span class="key${i === 1 || i === 3 ? ' used' : ''}">${c}</span>`).join('');
}
function buildKeys(lang) {
  if (st.keysLang === lang) return;
  st.keysLang = lang;
  const letters = lettersOf(lang);
  $('dial').dataset.lang = lang;
  // Letters run clockwise round the edge of a grid (first one top-left); the timer sits in the hole in the middle.
  const c = lang === 'ko' ? 5 : 8, r = lang === 'ko' ? 4 : 6;
  $('dial').style.setProperty('--c', c);
  $('dial').style.setProperty('--r', r);
  const cells = [];
  for (let x = 1; x <= c; x++) cells.push([1, x]);
  for (let y = 2; y < r; y++) cells.push([y, c]);
  for (let x = c; x >= 1; x--) cells.push([r, x]);
  for (let y = r - 1; y >= 2; y--) cells.push([y, 1]);
  $('keys').innerHTML = letters.map((l, i) =>
    `<span class="key" data-l="${l}" style="grid-area:${cells[i][0]} / ${cells[i][1]}">${lang === 'ko' ? l : l.toUpperCase()}</span>`).join('');
}

/* ---------- rendering ---------- */
function avatar(name, i) {
  return `<span class="avatar" style="--c:${COLORS[i % COLORS.length]}">${esc([...name][0] ?? '?').toUpperCase()}</span>`;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const offline = () => st.mode === 'single' || st.mode === 'hotseat';
// Who is acting on this screen: online it is this player; on a shared device it is whoever's turn it is.
const youId = (v) => (st.mode === 'hotseat' ? (st.transport.isHuman(v.round?.turnId) ? v.round.turnId : null) : st.you);

function render(v) {
  if (v.phase === 'lobby') {
    if (offline()) return; // offline games start immediately; never show the lobby
    renderLobby(v);
    if (currentScreen() !== 'lobby') show('lobby');
  } else {
    renderGame(v);
    if (currentScreen() !== 'game') show('game');
  }
}

function renderLobby(v) {
  $('lobby-code').textContent = v.code;
  $('lobby-players').innerHTML = v.players.map((p, i) =>
    `<li>${avatar(p.name, i)}<span>${esc(p.name)}${p.id === st.you ? ` (${t('you')})` : ''}</span>${p.id === v.host ? `<span class="tag">${t('host')}</span>` : ''}</li>`).join('');
  const isHost = v.host === st.you;
  $('lobby-start').hidden = !isHost;
  $('lobby-start').disabled = v.players.length < 2;
  $('lobby-note').style.color = 'var(--muted)';
  $('lobby-note').textContent = v.players.length < 2 ? t('waitMore') : isHost ? '' : t('waitHost');
  $('btn-kakao').hidden = !config.kakaoJsKey;
  $('btn-share').hidden = !navigator.share;
}

function renderGame(v) {
  const lang = v.settings.lang;
  buildKeys(lang);
  const r = v.round;
  const you = youId(v);
  const me = v.players.find((p) => p.id === you);
  const aliveCount = v.players.filter((p) => p.alive).length;
  const myTurn = v.phase === 'round' && r.turnId === you && !r.vote && !!me?.alive;

  $('players').innerHTML = v.players.map((p, i) =>
    `<div class="player${p.id === r.turnId ? ' turn' : ''}${p.alive ? '' : ' out'}" data-id="${esc(p.id)}">${avatar(p.name, i)}<div class="pinfo"><div class="pname">${esc(p.name)}</div><div class="pscore">★ ${p.score}</div></div></div>`).join('');
  const roundKey = `${v.match.played}:${v.category.id}`;
  if (roundKey !== st.roundKey) { st.roundKey = roundKey; $('word').value = ''; } // new round: drop any unsent text
  $('round-no').textContent = t('round', Math.min(v.match.rounds, v.match.played + (v.phase === 'round' ? 1 : 0)), v.match.rounds);
  $('cat-name').textContent = v.category.name;

  const whose = $('whose');
  whose.textContent = v.phase !== 'round' ? '' : myTurn && st.mode !== 'hotseat' ? t('yourTurn') : t('turnOf', nameOf(r.turnId));
  whose.classList.toggle('mine', myTurn);

  const canObject = v.phase === 'round' && !!r.pending && !r.vote && (aliveCount >= 3 || r.pending.unverified) &&
    (st.mode === 'hotseat' ? st.transport.objectorId(v) !== null : r.pending.playerId !== you && !!me?.alive);
  renderFeed(v, you);
  $('btn-object').hidden = !canObject;

  for (const k of $('keys').children) k.classList.toggle('used', r.usedLetters.includes(k.dataset.l));
  syncLit();

  $('word').disabled = !myTurn;
  $('btn-submit').disabled = !myTurn;
  if (myTurn && st.wasMyTurn !== r.turnId && !micOn) { $('word').focus({ preventScroll: true }); }
  if (st.wasMyTurn !== (myTurn ? r.turnId : false) || v.phase !== 'round') cands = []; // new turn: forget old candidates
  st.wasMyTurn = myTurn ? r.turnId : false;
  renderCands();
  if (!myTurn) $('hint').textContent = '';

  renderVote(v, me);
  renderBetween(v);
}

// Every word of the round, oldest first: colour = who played it, a crossed-out word was voided by a challenge.
// The row scrolls sideways and jumps to the newest word only when the list changes, so scrolling back stays put.
let feedKey = '';
function renderFeed(v, you) {
  const idx = (id) => Math.max(0, v.players.findIndex((p) => p.id === id));
  const words = st.roundWords;
  const key = `${getLang()}|${you}|${words.map((w) => `${w.word}${w.voided ? 'x' : ''}`).join(',')}`;
  $('feed-count').textContent = words.length ? t('usedCount', words.filter((w) => !w.voided).length) : '';
  if (key === feedKey) return;
  feedKey = key;
  $('feed').innerHTML = words.map((w, i) => {
    const mine = w.playerId === you && st.mode !== 'hotseat';
    const newest = i === words.length - 1;
    return `<span class="fi${newest ? ' new' : ''}${mine ? ' mine' : ''}${w.voided ? ' void' : ''}" style="--c:${COLORS[idx(w.playerId) % COLORS.length]}">` +
      `${w.unverified && !w.voided ? '⚠ ' : ''}${esc(w.word)}<small>${mine ? t('you') : esc(nameOf(w.playerId))}</small></span>`;
  }).join('');
  requestAnimationFrame(() => { $('feed').scrollLeft = $('feed').scrollWidth; });
}

function renderVote(v, me) {
  const vote = v.round.vote;
  $('vote').hidden = !vote;
  if (!vote) return;
  $('vote-title').textContent = t('voteTitle', vote.word);
  const voter = st.mode === 'hotseat' ? st.transport.voterId(v) : st.you;
  const eligible = st.mode === 'hotseat' ? voter !== null : !!me?.alive && st.you !== vote.targetId && !(st.you in vote.votes);
  $('vote-buttons').hidden = !eligible;
  $('vote-state').textContent = !eligible ? t('voted') : st.mode === 'hotseat' ? t('voterTurn', nameOf(voter)) : '';
}

function renderBetween(v) {
  const over = v.phase === 'between' || v.phase === 'done';
  $('between').hidden = !over;
  if (!over) return;
  setTimeout(mountAds, 0);
  const sorted = [...v.players].sort((a, b) => b.score - a.score);
  let title;
  let badge = '';
  const you = youId(v);
  if (v.phase === 'between') {
    const names = (v.round.winners ?? []).map(nameOf);
    title = names.length === 1 ? t('roundWinner', names[0]) : names.length ? t('roundWinners', names.join(', ')) : '';
    if (st.mode !== 'hotseat') badge = t((v.round.winners ?? []).includes(you) ? 'badgeRoundWin' : 'badgeRoundLose');
  } else {
    const best = sorted[0]?.score ?? 0;
    const leaders = sorted.filter((p) => p.score === best);
    const names = leaders.map((p) => p.name);
    title = names.length === 1 ? t('champion', names[0]) : t('champions', names.join(', '));
    if (st.mode !== 'hotseat') badge = t(leaders.some((p) => p.id === you) ? 'badgeWin' : 'badgeLose');
    st.shareWho = names.join(', ');
  }
  $('between-badge').textContent = badge;
  $('between-title').textContent = title;
  // Result card: what was played (this round while between rounds, the whole game at the end) and the best combo.
  const words = (v.phase === 'between' ? st.roundWords : st.allWords).filter((w) => !w.voided);
  const idx = (id) => Math.max(0, v.players.findIndex((p) => p.id === id));
  $('between-stats').innerHTML = `<span class="stat">${esc(t('statWords', words.length))}</span><span class="stat">${esc(t('statCombo', st.bestCombo))}</span>`;
  $('between-words').innerHTML = words.length
    ? words.map((w) => `<span class="wl" style="--c:${COLORS[idx(w.playerId) % COLORS.length]}">${esc(w.word)}</span>`).join('')
    : `<span class="note">${esc(t('noWords'))}</span>`;
  $('end-share').hidden = v.phase !== 'done';
  const roundWinners = v.round.winners ?? [];
  $('between-rank').innerHTML = sorted.map((p) =>
    `<li class="${v.phase === 'between' && roundWinners.includes(p.id) ? 'win' : ''}">${avatar(p.name, v.players.findIndex((x) => x.id === p.id))}<span>${esc(p.name)}</span><span class="pts">★ ${p.score}</span></li>`).join('');
  const done = v.phase === 'done';
  const canRestart = offline() || v.host === st.you;
  $('between-next').hidden = done;
  $('between-actions').hidden = !done;
  $('end-again').hidden = !canRestart;
  $('end-wait').hidden = !(done && !canRestart);
  $('end-wait').textContent = t('waitAgain');
}

/* ---------- confetti ---------- */
function confetti() {
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < 32; i++) {
    const p = document.createElement('i');
    p.style.cssText = `--c:${COLORS[i % COLORS.length]};--x:${rnd(-170, 170)}px;--y:${rnd(60, 340)}px;--r:${rnd(-540, 540)}deg;--d:${rnd(0, 0.18)}s`;
    box.append(p);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 1900);
}

/* ---------- events, sounds ---------- */
const fxQueue = []; // visual effects, run after the screen has been rendered
function resetStats() { Object.assign(st, { roundWords: [], allWords: [], combo: 0, bestCombo: 0, voteWord: null }); }
function handleEvent(v) {
  const e = v.event;
  if (v.phase === 'lobby') resetStats();
  if (v.phase === 'round' && st.prevPhase !== 'round') Object.assign(st, { roundWords: [], combo: 0, voteWord: null }); // a new round
  if (e && e.seq > st.seenSeq) {
    st.seenSeq = e.seq;
    if (e.type === 'word') {
      const entry = { word: e.word, playerId: e.playerId, unverified: !!e.unverified, voided: false };
      st.roundWords.push(entry);
      st.allWords.push(entry);
      st.combo++;
      st.bestCombo = Math.max(st.bestCombo, st.combo);
      play('ok');
      fxQueue.push({ type: 'word', e, combo: st.combo });
      if (e.unverified) toast(t('warnUnverified', e.word), true);
    } else if (e.type === 'out') {
      st.combo = 0;
      play('fail'); buzz([60, 40, 60]);
      toast(t(`out_${e.reason}`, nameOf(e.playerId)), true);
    } else if (e.type === 'vote_start') {
      st.voteWord = st.roundWords.at(-1)?.word ?? null;
      play('object');
    } else if (e.type === 'vote_result') {
      if (e.result === 'upheld') {
        for (const w of st.roundWords) if (w.word === st.voteWord) w.voided = true;
        st.combo = 0;
      }
      st.voteWord = null;
      play(e.result === 'upheld' ? 'ok' : 'fail');
      toast(e.result === 'upheld' ? t('voteUpheld') : t('voteRejected'));
    }
  }
  if ((v.phase === 'between' || v.phase === 'done') && st.prevPhase === 'round') {
    for (const id of v.round.winners ?? []) fxQueue.push({ type: 'star', id });
    if (st.mode === 'hotseat' ? v.round.winners?.length : v.round.winners?.includes(st.you)) { play('win'); confetti(); }
  }
  st.prevPhase = v.phase;
}

// Correct word: the letter tile pops, "+1" floats up from the player who played it, and long chains get a combo shout.
function runFx(v) {
  const lang = v.settings.lang;
  for (const fx of fxQueue.splice(0)) {
    if (fx.type === 'word') {
      const letter = initialOf(fx.e.word, lang);
      const key = [...$('keys').children].find((k) => k.dataset.l === letter);
      if (key) {
        key.classList.remove('pop');
        void key.offsetWidth;
        key.classList.add('pop');
        key.addEventListener('animationend', () => key.classList.remove('pop'), { once: true });
      }
      play('pop');
      floatText(t('plusOne'), document.querySelector(`.player[data-id="${CSS.escape(fx.e.playerId)}"]`) ?? key);
      if (fx.combo >= 3) { floatText(t('combo', fx.combo), $('ring'), 'big'); play('combo'); }
    } else if (fx.type === 'star') {
      floatText(t('roundStar'), document.querySelector(`.player[data-id="${CSS.escape(fx.id)}"]`), 'big');
    }
  }
}

/* ---------- connection ---------- */
function onMessage(msg) {
  if (msg.t === 'joined') {
    st.you = msg.you; st.code = msg.code; st.seenSeq = 0; st.prevPhase = null; st.names = {};
    resetStats();
    if (location.search) history.replaceState(history.state, '', '/');
  } else if (msg.t === 'error') {
    const text = t(`err_${msg.reason}`);
    if (currentScreen() === 'setup') { $('setup-msg').textContent = text; shake($('setup-msg')); } else toast(text, true);
  } else if (msg.t === 'room') {
    for (const p of msg.players) st.names[p.id] = p.name;
    st.view = msg;
    st.offset = msg.serverNow - Date.now();
    handleEvent(msg);
    render(msg);
    runFx(msg);
  }
}

/* ---------- connection overlay: skeleton while reaching the server, notice when it drops ---------- */
let connTimer = null;
function showConn(kind, n = 0) {
  clearTimeout(connTimer);
  const apply = () => {
    st.connKind = kind;
    const wait = kind === 'connecting' || kind === 'retry';
    $('conn-skel').hidden = !wait;
    $('conn-title').textContent = t({ connecting: 'connConnecting', retry: 'connRetry', lost: 'connLost', offline: 'connOffline', failed: 'connFailTitle' }[kind], n);
    $('conn-sub').textContent = t({ connecting: 'connWake', retry: 'connRetrySub', lost: 'connLostSub', offline: 'connOfflineSub', failed: 'connFail' }[kind]);
    $('conn-btn').textContent = t(wait ? 'cancel' : 'home');
    $('conn-again').textContent = t('connAgain');
    $('conn-again').hidden = kind !== 'failed';
    $('conn').hidden = false;
  };
  if (kind === 'connecting') connTimer = setTimeout(apply, 500); // quick connections never flash the overlay
  else apply();
}
function hideConn() { clearTimeout(connTimer); st.connKind = null; $('conn').hidden = true; }
function onConnStatus(s, n) {
  if (s === 'open') hideConn();
  else if (s === 'connecting' || s === 'retry') showConn(s, n);
  else if (s === 'failed') {
    endSession2();
    st.mode = null;
    showConn('failed');
  }
}
$('conn-again').addEventListener('click', () => { hideConn(); $('setup-form').requestSubmit(); });
$('conn-btn').addEventListener('click', () => {
  const kind = st.connKind;
  hideConn();
  if (kind === 'lost' || kind === 'offline') endSession();
  else if (kind === 'failed') show('home');
  else { endSession2(); st.mode = null; } // cancelled while connecting: back to the form
});
window.addEventListener('offline', () => { if (st.mode === 'online' && st.transport) showConn('offline'); });
window.addEventListener('online', () => { if (st.connKind === 'offline') hideConn(); });

function endSession() {
  hideConn();
  micStop();
  st.transport?.close();
  Object.assign(st, { transport: null, view: null, mode: null, you: null, code: null, wasMyTurn: false });
  $('vote').hidden = true;
  $('between').hidden = true;
  show('home');
}
function leaveRoom() {
  st.transport?.send({ t: 'leave' });
  endSession();
}

// A request to a sleeping server can hang: give up after 45 s so the start button comes back.
async function fetchJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
async function loadLocalData(lang) {
  if (!st.localData) {
    const categories = await fetchJson('/data/categories.json');
    st.localData = { categories, dicts: { ko: { has: () => false }, en: { has: () => false } } };
  }
  if (!st.localData.loaded?.[lang]) {
    // Bump DICT_VERSION whenever the word lists change: the files are cached for a day.
    const words = await fetchJson(`/data/dict-${lang}.json?v=${DICT_VERSION}`);
    st.localData.dicts[lang] = new Set(words);
    (st.localData.loaded ??= {})[lang] = true;
  }
  return st.localData;
}

/* ---------- setup form ---------- */
function setupLabels() {
  const m = st.setupMode;
  $('setup-title').textContent = t(m === 'single' ? 'single' : m);
  $('setup-go').textContent = t(m === 'single' || m === 'hotseat' ? 'singleGo' : m === 'create' ? 'createGo' : 'joinGo');
  $('name-label').textContent = t(m === 'hotseat' ? 'name1' : 'name');
}
function syncHumans() {
  const n = +$('f-humans').value;
  $('row-n3').hidden = n < 3;
  $('row-n4').hidden = n < 4;
}
function openSetup(mode, code = '', focus = true) {
  st.setupMode = mode;
  setupLabels();
  $('f-name').value = (store.get('name') || randomNick()).slice(0, 12); // never empty, never longer than the game accepts
  $('f-code').value = code;
  $('f-code').readOnly = !!code;
  $('row-code').hidden = mode !== 'join';
  $('row-max').hidden = mode !== 'create';
  $('row-time').hidden = mode === 'join';
  $('row-rounds').hidden = mode === 'join';
  for (const id of ['row-humans', 'row-names', 'row-ai']) $(id).hidden = mode !== 'hotseat';
  syncHumans();
  $('setup-msg').textContent = '';
  show('setup');
  if (focus) $('f-name').focus();
}

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  unlock();
  const name = $('f-name').value.trim();
  if (!name) {
    $('setup-msg').textContent = t('nickEmpty');
    shake($('f-name'));
    shake($('setup-msg'));
    play('bad');
    buzz(40);
    $('f-name').focus();
    return;
  }
  store.set('name', name);
  const lang = getLang();
  const opts = { name, lang, maxPlayers: +$('f-max').value, timeLimitSec: +$('f-time').value, rounds: +$('f-rounds').value };
  $('setup-msg').textContent = '';
  if (st.transport) endSession2();
  if (st.setupMode === 'single' || st.setupMode === 'hotseat') {
    const hot = st.setupMode === 'hotseat';
    const n = hot ? +$('f-humans').value : 1;
    const ai = hot ? $('f-ai').checked : true;
    const names = [name, ...[2, 3, 4].slice(0, n - 1).map((i) => $(`f-n${i}`).value.trim() || t('player', i))];
    if (ai && n > 3) { $('setup-msg').textContent = t('aiMax'); return; }
    const lower = names.map((x) => x.toLowerCase());
    if (new Set(lower).size < names.length || (ai && lower.includes('ai'))) { $('setup-msg').textContent = t('dupNames'); return; }
    $('setup-go').disabled = true;
    $('setup-msg').textContent = t('loading');
    const slow = setTimeout(() => { $('setup-msg').textContent = t('connWake'); }, 4000);
    try {
      const data = await loadLocalData(lang);
      st.mode = hot ? 'hotseat' : 'single';
      st.transport = createLocal(data, onMessage, { extra: names.slice(1), ai });
      $('setup-msg').textContent = '';
      st.transport.send({ t: 'create', ...opts, maxPlayers: names.length + (ai ? 1 : 0) });
    } catch {
      $('setup-msg').textContent = t('dictFail');
    } finally {
      clearTimeout(slow);
      $('setup-go').disabled = false;
    }
    return;
  }
  st.mode = 'online';
  st.transport = connect(onMessage, () => showConn('lost'), onConnStatus);
  if (st.setupMode === 'create') st.transport.send({ t: 'create', ...opts });
  else st.transport.send({ t: 'join', code: $('f-code').value.trim().toUpperCase(), name });
});
function endSession2() { st.transport?.close(); st.transport = null; }

/* ---------- game input ---------- */
function myTurnNow() {
  const v = st.view;
  return !!v && v.phase === 'round' && v.round.turnId === youId(v) && !v.round.vote;
}
function setHint(text) { $('hint').textContent = text; }
// A refused word is never sent (the engine would knock the player out): say why, shake the bar, buzz.
function reject(text) {
  setHint(text);
  toast(text, true);
  shake($('entry'));
  play('bad');
  buzz(60);
}

function submitWord() {
  if (!myTurnNow()) return;
  const now = Date.now();
  if (now - st.lastSubmit < 400) return; // Enter + button + IME can all fire for one press
  const v = st.view;
  const lang = v.settings.lang;
  const word = normalizeWord($('word').value, lang);
  if (!word) return reject(lang === 'ko' ? t('hintInvalid') : t('hintInvalidEn'));
  const letter = initialOf(word, lang);
  if (!letter) return reject(t('hintNoLetter'));
  if (v.round.usedLetters.includes(letter)) return reject(t('hintUsed'));
  if (v.round.usedWords.includes(word)) return reject(t('hintDup'));
  st.lastSubmit = now;
  setHint('');
  play('tap');
  st.transport.send({ t: 'submit', word });
  $('word').value = '';
  clearCandidates();
  syncLit();
}

function syncLit() {
  const v = st.view;
  const lang = v?.settings.lang;
  const raw = $('word').value.trim();
  const letter = lang && raw ? initialOf(raw.normalize('NFC'), lang) : null;
  for (const k of $('keys').children) k.classList.toggle('lit', !!letter && k.dataset.l === letter && !k.classList.contains('used'));
  if (v && myTurnNow()) {
    const word = normalizeWord(raw, lang);
    setHint(letter && v.round.usedLetters.includes(letter) ? t('hintUsed') : word && v.round.usedWords.includes(word) ? t('hintDup') : '');
  }
}

/* ---------- voice input (browser speech recognition) ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || AppSR;
let recognition = null;
// What the speech engine heard becomes tappable candidates; nothing is submitted until one is tapped.
let cands = [];
function addCandidates(alts, lang) {
  const found = [];
  for (const a of alts) {
    const tokens = a.trim().split(/\s+/);
    for (const s of lang === 'ko' ? [tokens.join(''), ...tokens] : tokens) {
      const w = normalizeWord(s, lang);
      if (w && !found.includes(w)) found.push(w);
    }
  }
  cands = [...found, ...cands.filter((w) => !found.includes(w))].slice(0, 8);
}
function renderCands() {
  const v = st.view;
  const box = $('cands');
  box.hidden = !(cands.length || micOn) || !v?.round; // with the mic on, the spot is kept so the board does not jump
  if (box.hidden) return;
  box.dataset.empty = t('micWait');
  box.innerHTML = cands.map((w) => {
    const l = initialOf(w, v.settings.lang);
    const bad = !l || v.round.usedLetters.includes(l) || v.round.usedWords.includes(w);
    return `<button type="button" class="cand${bad ? ' bad' : ''}" data-w="${esc(w)}"${bad ? ' disabled' : ''}>${esc(w)}</button>`;
  }).join('');
}
$('cands').addEventListener('click', (e) => {
  const b = e.target.closest('.cand');
  if (!b) return;
  $('word').value = b.dataset.w;
  submitWord();
});
function clearCandidates() {
  cands = [];
  renderCands();
}
// Stays on until the player turns it off; the browser ends a session after silence, so it is restarted.
let micOn = false;
function micUi() {
  $('btn-mic').classList.toggle('on', micOn);
  $('btn-mic').setAttribute('aria-label', t(micOn ? 'micOff' : 'mic'));
  // While listening, the on-screen keyboard stays down; turn the mic off to type.
  $('word').inputMode = micOn ? 'none' : 'text';
  if (micOn) $('word').blur();
  document.body.classList.toggle('mic-on', micOn);
  renderCands();
}
function micStop() {
  micOn = false;
  clearTimeout(micTimer);
  recognition?.abort();
  micUi();
}
// The engine ends a session after a pause, on errors, and when the tab is hidden. Each of those just
// means "start again": only a refused permission, or restarts that keep failing, turns the mic off.
let micTimer = null;
let micFails = 0;
function micRestart() {
  clearTimeout(micTimer);
  if (!micOn) return;
  if (micFails > 8) { micStop(); setHint(t('micFail')); return; }
  micTimer = setTimeout(micListen, micFails ? Math.min(2000, 200 * 2 ** micFails) : 0); // right away the first time: no gap in listening
}
function micListen() {
  if (!micOn || recognition || document.hidden) return;
  let rec;
  try { rec = new SR(); } catch { micStop(); toast(t('micUnsupported'), true); return; }
  recognition = rec;
  rec.lang = getLang() === 'ko' ? 'ko-KR' : 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 5;
  rec.onaudiostart = () => { micFails = 0; };
  rec.onresult = (e) => {
    micFails = 0;
    for (let i = e.resultIndex; i < e.results.length; i++) { // several results can arrive in one event
      const res = e.results[i];
      if (!myTurnNow()) continue; // words heard on someone else's turn are ignored
      if (!res.isFinal) { setHint(`🎤 ${res[0].transcript}`); continue; } // live preview of what it is hearing
      addCandidates([...res].map((a) => a.transcript), st.view.settings.lang);
      renderCands();
      setHint(cands.length ? t('micPick') : t('micFail'));
    }
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { micStop(); setHint(t('micDenied')); toast(t('micDeniedToast'), true); }
    else if (e.error !== 'no-speech' && e.error !== 'aborted') micFails++; // network, audio-capture...: onend retries (as before)
  };
  rec.onend = () => { if (recognition === rec) recognition = null; micRestart(); };
  try { rec.start(); } catch { recognition = null; micFails++; micRestart(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && micOn && !recognition) { micFails = 0; micRestart(); } });
$('btn-mic').addEventListener('click', () => {
  if (micOn) return micStop();
  // A WebView (or a browser) without speech recognition: tell the player instead of doing nothing.
  if (!SR) { toast(t('micUnsupported'), true); shake($('btn-mic')); return; }
  unlock();
  micOn = true;
  micFails = 0;
  micUi();
  setHint('');
  micListen();
});

const wordInput = $('word');
wordInput.addEventListener('input', syncLit);
wordInput.addEventListener('compositionstart', () => { st.composing = true; });
wordInput.addEventListener('compositionend', () => {
  st.composing = false;
  if (st.submitAfterComposition) { st.submitAfterComposition = false; setTimeout(submitWord, 0); }
});
wordInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (st.composing || e.isComposing || e.keyCode === 229) { st.submitAfterComposition = true; return; }
  e.preventDefault();
  submitWord();
});
$('entry').addEventListener('submit', (e) => { e.preventDefault(); if (!st.composing) submitWord(); });

$('btn-object').addEventListener('click', () => st.transport.send({ t: 'object' }));
$('vote-yes').addEventListener('click', () => st.transport.send({ t: 'vote', yes: true }));
$('vote-no').addEventListener('click', () => st.transport.send({ t: 'vote', yes: false }));
$('end-again').addEventListener('click', () => st.transport.send({ t: 'restart' }));
$('end-home').addEventListener('click', leaveRoom);
$('end-share').addEventListener('click', async () => {
  const text = t('shareText', st.shareWho ?? '', st.allWords.filter((w) => !w.voided).length, st.bestCombo);
  try {
    if (navigator.share) await navigator.share({ title: t('title'), text, url: site() });
    else { await navigator.clipboard.writeText(`${text}\n${site()}`); toast(t('copied')); }
  } catch (e) {
    if (e?.name !== 'AbortError') toast(text); // sharing unavailable: show the text so it can be copied by hand
  }
});

/* ---------- lobby actions ---------- */
const inviteUrl = () => `${site()}/?room=${st.code}`;
$('lobby-start').addEventListener('click', () => st.transport.send({ t: 'start' }));
$('lobby-leave').addEventListener('click', leaveRoom);
$('btn-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(inviteUrl()); toast(t('copied')); } catch { prompt(t('copyLink'), inviteUrl()); }
});
$('btn-share').addEventListener('click', () => navigator.share({ title: t('title'), text: t('inviteText', st.code), url: inviteUrl() }).catch(() => {}));
function loadKakao() {
  return new Promise((resolve, reject) => {
    if (window.Kakao) return resolve(window.Kakao);
    const s = document.createElement('script');
    s.src = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.2/kakao.min.js';
    s.onload = () => resolve(window.Kakao);
    s.onerror = reject;
    document.head.appendChild(s);
  });
}
$('btn-kakao').addEventListener('click', async () => {
  try {
    const K = await loadKakao();
    if (!K.isInitialized()) K.init(config.kakaoJsKey);
    const link = { mobileWebUrl: inviteUrl(), webUrl: inviteUrl() };
    K.Share.sendDefault({ objectType: 'text', text: t('inviteText', st.code), link, buttonTitle: t('join') });
  } catch {
    $('btn-copy').click(); // SDK blocked or key wrong: fall back to the link
  }
});

/* ---------- frame loop: timer ring ---------- */
function frame() {
  const v = st.view;
  if (!(v && v.phase === 'round' && !v.round.vote && currentScreen() === 'game')) document.body.classList.remove('danger');
  if (v && currentScreen() === 'game') {
    const ring = $('ring');
    if (v.phase === 'round') {
      const vote = v.round.vote;
      if (vote) {
        ring.classList.add('paused');
        const left = Math.max(0, vote.deadline - (Date.now() + st.offset));
        $('vote-fill').style.transform = `scaleX(${Math.min(1, left / 8000)})`;
      } else {
        ring.classList.remove('paused');
        const limit = v.settings.timeLimitSec * 1000;
        const rem = Math.max(0, v.round.deadline - (Date.now() + st.offset));
        const sec = Math.ceil(rem / 1000);
        $('ring-fg').style.strokeDashoffset = String(RING * (1 - Math.min(1, rem / limit)));
        $('ring-num').textContent = String(sec);
        const urgent = rem <= 3000 && rem > 0;
        ring.classList.toggle('low', rem <= 3000);
        document.body.classList.toggle('danger', urgent); // red pulsing screen edge for the last 3 seconds
        if (sec !== st.lastSecond) {
          if (urgent && myTurnNow()) { play('urgent'); buzz(sec === 1 ? 140 : 60); }
          st.lastSecond = sec;
        }
      }
    } else if (v.phase === 'between') {
      const s = Math.max(0, Math.ceil((v.nextAt - (Date.now() + st.offset)) / 1000));
      $('between-next').textContent = t('nextIn', s);
      ring.classList.remove('low');
    }
  }
  requestAnimationFrame(frame);
}

/* ---------- Android back button ---------- */
// Setup -> home. Lobby or a running game -> press twice to leave. On home the system closes the app.
let backAt = 0;
window.addEventListener('popstate', () => {
  const screen = currentScreen();
  if (popping) { popping = false; if (screen !== 'home') history.pushState({ wr: 1 }, ''); return; }
  if (screen === 'home') return;
  if (!$('conn').hidden) { $('conn-btn').click(); if (currentScreen() !== 'home') history.pushState({ wr: 1 }, ''); return; }
  if (screen === 'setup') { show('home'); return; }
  if (st.view?.phase === 'done' || Date.now() - backAt < 2500) { backAt = 0; leaveRoom(); return; }
  backAt = Date.now();
  history.pushState({ wr: 1 }, '');
  toast(t('backAgain'));
});

/* ---------- boot ---------- */
// Solo is the default game: one tap starts it with the saved nickname and the last used settings.
$('go-single').addEventListener('click', () => { unlock(); openSetup('single', '', false); $('setup-form').requestSubmit(); });
$('go-single-opts').addEventListener('click', () => { unlock(); openSetup('single'); });
$('go-hotseat').addEventListener('click', () => { unlock(); openSetup('hotseat'); });
$('f-humans').addEventListener('change', syncHumans);
$('go-create').addEventListener('click', () => { unlock(); openSetup('create'); });
$('go-join').addEventListener('click', () => { unlock(); openSetup('join'); });
$('setup-back').addEventListener('click', () => show('home'));
$('btn-brand').addEventListener('click', () => (st.transport ? leaveRoom() : show('home')));
$('btn-lang').addEventListener('click', () => { setLang(getLang() === 'ko' ? 'en' : 'ko'); applyI18n(); });
$('btn-mute').addEventListener('click', () => { unlock(); setMuted(!isMuted()); applyI18n(); });
document.addEventListener('pointerdown', unlock, { once: true });

/* ---------- keep the board visible when the on-screen keyboard is up ---------- */
// The game screen is exactly as tall as what is visible (--vh), and the letters shrink to fill what is left,
// so nothing can end up under the keyboard or under another element. Chrome shrinks the page for the keyboard
// (interactive-widget in the viewport meta); Safari only shrinks the visual viewport, hence --vtop and --kb.
// A short viewport switches to a compact layout: smaller timer, letters right beside it.
const vv = window.visualViewport;
function fitViewport() {
  const h = Math.round(vv ? vv.height : window.innerHeight);
  const root = document.documentElement.style;
  root.setProperty('--vh', `${h}px`);
  root.setProperty('--vtop', `${Math.round(vv ? vv.offsetTop : 0)}px`);
  root.setProperty('--kb', `${Math.round(vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0)}px`);
  document.body.classList.toggle('compact', h < 820);
  document.body.classList.toggle('tiny', h < 440); // very short: the logo row goes too
  document.body.classList.toggle('kb-open', window.innerHeight - h > 120); // on-screen keyboard: slim the chrome down
}
vv?.addEventListener('resize', fitViewport);
vv?.addEventListener('scroll', fitViewport);
window.addEventListener('resize', fitViewport);
fitViewport();

/* ---------- service worker ---------- */
window.addEventListener('beforeinstallprompt', (e) => e.preventDefault()); // no "install the app" banner anywhere
if (!inApp && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); // the game works without it
// The app's WebView has no share sheet of its own.
if (inApp) {
  if (window.AndroidApp && !navigator.share) navigator.share = async ({ text, url }) => window.AndroidApp.share([text, url].filter(Boolean).join('\n'));
  if (!SR) $('btn-mic').hidden = true; // the phone keyboard's own voice typing still works
}

setLang(getLang());
applyI18n();
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) openSetup('join', roomParam.toUpperCase().slice(0, 5)); else show('home');
requestAnimationFrame(frame);

// Monetization extras on the home screen: each appears only when it is actually set up.
function showSupport(price) {
  const buy = $('btn-adfree');
  const don = $('btn-donate');
  if (price) { buy.textContent = t('adfree', price); buy.hidden = false; }
  if (donateUrl()) { don.href = donateUrl(); don.hidden = false; }
  $('support').hidden = buy.hidden && don.hidden;
}
$('btn-adfree').addEventListener('click', async () => {
  if (await buyAdFree()) { toast(t('adfreeDone')); $('support').hidden = !donateUrl(); $('btn-adfree').hidden = true; document.querySelectorAll('[data-ad]').forEach((e) => { e.replaceChildren(); }); }
  else toast(t('adfreeFail'), true);
});
showSupport(null);
initBilling().then((b) => showSupport(b?.price ?? null));
