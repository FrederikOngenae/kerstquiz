// Kerstquiz builder UI. All content stays in the browser; only the email gate
// (lead.js) sends name + email, never quiz content. The download starts after the
// address is confirmed via the mailed link, opened in this browser.
import { buildDeck, LIMITS } from './generator.js?v=aaa790247d';
import { UI, QUESTION_TYPES } from './i18n.js?v=aaa790247d';
import { collectShared, sharePayload } from './share.js?v=aaa790247d';
import { extOf, videoCodec } from './media.js?v=aaa790247d';
import { buildAnswerSheet } from './answersheet.js?v=aaa790247d';
import { loadDraft, saveDraft, clearDraft, fileId } from './draft.js?v=aaa790247d';
import {
  requestLink, verifyToken, isVerified, rememberVerified, pendingLead, setPending, clearPending, updatePendingShare,
  channel, announceVerified,
} from './lead.js?v=aaa790247d';

const LETTERS = ['A', 'B', 'C', 'D'];
const MC_TYPES = ['mc', 'mc_img', 'audio'];

// ---- state ------------------------------------------------------------------------

let uid = 0;
const newId = () => ++uid;
const newQuestion = (type = 'mc') => ({
  id: newId(), type, question: '', options: ['', '', '', ''], correct: 0, answer: '',
  images: [], image: null, video: null, audio: null,
});
const newRound = () => ({ id: newId(), pauseAfter: false, questions: [newQuestion()] });

function detectLang() {
  try {
    const saved = localStorage.getItem('kq-lang');
    if (saved === 'nl' || saved === 'en') return saved;
  } catch { /* storage unavailable */ }
  return /^(nl|fr)/i.test(navigator.language || '') ? 'nl' : 'en';
}

const state = {
  lang: detectLang(),
  name: '',
  participants: [],
  answerMode: 'question',
  rounds: [newRound()],
  errors: [],
  invalid: new Set(),
  fieldErrors: new Map(),
  notice: null, // 'restored' | 'cleared' | null -- the autosave notice above the form
};

// ---- autosave (draft.js): the quiz survives a refresh or a closed tab -----------------

const draft = {
  loaded: false,   // only save after the saved quiz was read, or a blank form would wipe it
  ok: true,        // false: browser storage unavailable -> warn before leaving instead
  timer: null,
  pending: false,
  running: null,
  undo: null,      // the quiz as it was before "Start over"
};

function hasContent() {
  return !!(state.name.trim() || state.participants.length || state.rounds.some((r) => r.questions.some((q) =>
    q.question.trim() || q.answer.trim() || q.options.some((o) => o.trim())
    || q.images.length || q.image || q.video || q.audio)));
}

function snapshot() {
  const files = [];
  const ref = (f) => { if (!f) return null; files.push(f); return fileId(f); };
  const snap = {
    v: 1,
    savedAt: Date.now(),
    name: state.name,
    answerMode: state.answerMode,
    participants: state.participants.map(ref),
    rounds: state.rounds.map((r) => ({
      pauseAfter: r.pauseAfter,
      questions: r.questions.map((q) => ({
        type: q.type, question: q.question, options: [...q.options], correct: q.correct, answer: q.answer,
        images: q.images.map(ref), image: ref(q.image), video: ref(q.video), audio: ref(q.audio),
      })),
    })),
  };
  return { snap, files };
}

function applySnapshot(snap, files) {
  const get = (id) => (id && files.get(id)) || null;
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
  state.name = String(snap.name || '');
  state.answerMode = snap.answerMode === 'round' ? 'round' : 'question';
  state.participants = (snap.participants || []).map(get).filter(Boolean);
  state.rounds = (snap.rounds || []).map((r) => ({
    id: newId(),
    pauseAfter: !!r.pauseAfter,
    questions: (r.questions || []).map((q) => ({
      ...newQuestion(QUESTION_TYPES.includes(q.type) ? q.type : 'mc'),
      question: String(q.question || ''),
      options: Array.isArray(q.options) && q.options.length >= 2 ? q.options.map(String) : ['', '', '', ''],
      correct: Number.isInteger(q.correct) ? q.correct : 0,
      answer: String(q.answer || ''),
      images: (q.images || []).map(get).filter(Boolean),
      image: get(q.image),
      video: get(q.video),
      audio: get(q.audio),
    })),
  })).filter((r) => r.questions.length);
  if (!state.rounds.length) state.rounds = [newRound()];
  state.errors = [];
  state.invalid = new Set();
  state.fieldErrors = new Map();
}

function scheduleSave() {
  if (!draft.loaded) return;
  draft.pending = true;
  clearTimeout(draft.timer);
  draft.timer = setTimeout(flushSave, 250);
}

async function flushSave() {
  clearTimeout(draft.timer);
  while (draft.running) await draft.running; // one save at a time
  if (!draft.pending) return;
  draft.pending = false;
  const { snap, files } = snapshot();
  draft.running = (hasContent() ? saveDraft(snap, files) : clearDraft())
    .then(() => { draft.ok = true; }, (e) => { console.warn('quiz not saved in this browser', e); draft.ok = false; })
    .finally(() => { draft.running = null; });
  await draft.running;
}

function startOver() {
  const { snap, files } = snapshot();
  draft.undo = { snap, files: new Map(files.map((f) => [fileId(f), f])) };
  applySnapshot({}, new Map());
  state.notice = 'cleared';
  render();
}

function undoStartOver() {
  if (draft.undo) applySnapshot(draft.undo.snap, draft.undo.files);
  draft.undo = null;
  state.notice = null;
  render();
}

// Leaving the page: the quiz is normally saved already. Warn only when it is not
// (no browser storage, or a big file is still being written).
window.addEventListener('beforeunload', (e) => {
  if (!hasContent()) return;
  if (draft.pending) flushSave();
  if (draft.loaded && draft.ok && !draft.running) return;
  e.preventDefault();
  e.returnValue = '';
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && draft.pending) flushSave(); });
document.addEventListener('input', scheduleSave, true);
document.addEventListener('change', scheduleSave, true);

const t = () => UI[state.lang];
const urls = new Map();
const urlOf = (file) => {
  if (!urls.has(file)) urls.set(file, URL.createObjectURL(file));
  return urls.get(file);
};
const forget = (file) => {
  if (file && urls.has(file)) {
    URL.revokeObjectURL(urls.get(file));
    urls.delete(file);
  }
};

// ---- assets (prefetched while the user types) ----------------------------------------

let assetsPromise = null;
function loadAssets() {
  if (!assetsPromise) {
    const bytes = (u) => fetch(u).then((r) => {
      if (!r.ok) throw new Error(`${u}: ${r.status}`);
      return r.arrayBuffer();
    }).then((b) => new Uint8Array(b));
    assetsPromise = Promise.all([
      bytes('assets/kerstquiz-template.pptx'),
      fetch('assets/font-metrics.json').then((r) => r.json()),
      bytes('assets/speaker.png'),
    ]).then(([templateBytes, metrics, speakerPng]) => ({ templateBytes, metrics, speakerPng }));
    assetsPromise.catch(() => { assetsPromise = null; });
  }
  return assetsPromise;
}

// ---- tiny DOM helper -------------------------------------------------------------------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="#FFF6D1" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// One line-icon set in the style of the check mark: cream strokes, round ends.
const ICON_PATHS = {
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5',
  close: 'M7 7l10 10M17 7L7 17',
  lock: 'M7.5 11V8.5a4.5 4.5 0 0 1 9 0V11M6 11h12v9H6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevron: 'M6 9.5l6 6 6-6',
  list: 'M9.5 7h10M9.5 12h10M9.5 17h10M5 7h.01M5 12h.01M5 17h.01',
  pencil: 'M5 19l1-4L16 5l3 3L9 18l-4 1zM14 7l3 3',
  image: 'M4 6h16v12H4zM4 15l4.5-4.5 4 4 2.5-2.5L20 17M15.5 9.5h.01',
  sound: 'M4.5 10v4h3l4.5 3.5v-11L7.5 10h-3zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
  video: 'M4 7h11v10H4zM15 10.5l5-2.5v8l-5-2.5',
  doc: 'M7 3.5h7l4 4v13H7zM14 3.5v4h4M9.5 12h6M9.5 15.5h6',
  key: 'M14.5 9.5a4 4 0 1 1-1.2 2.8L5 20.5M7.5 18l2 2M9.5 16l2 2',
  // Warning triangle, drawn slightly high so it sits optically centred in a circle.
  alert: 'M12 3.6L21 19H3zM12 9.4v4.2M12 16.4h.01',
};
const TYPE_ICON = { mc: 'list', open: 'pencil', open_img: 'image', mc_img: 'image', audio: 'sound', video: 'video' };
function icon(name, size = 18) {
  const s = document.createElement('span');
  s.className = `icon icon-${name}`;
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}"><path d="${ICON_PATHS[name]}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return s;
}

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

const mb = (bytes) => `${(bytes / 1048576).toFixed(bytes > 10485760 ? 0 : 1)} MB`;

// ---- file validation -------------------------------------------------------------------

function checkFile(file, kind) {
  const T = t();
  const ext = extOf(file);
  const rules = {
    image: { exts: LIMITS.imageExt, max: LIMITS.imageMB, label: 'jpg, png, webp' },
    video: { exts: LIMITS.videoExt, max: LIMITS.videoMB, label: 'mp4, mov' },
    audio: { exts: LIMITS.audioExt, max: LIMITS.audioMB, label: 'mp3, m4a, wav' },
  }[kind];
  if (!rules.exts.includes(ext)) return T.errors.badType(file.name, rules.label);
  if (file.size > rules.max * 1048576) return T.errors.tooBig(file.name, rules.max);
  return null;
}

// ---- rendering --------------------------------------------------------------------------

const root = () => document.getElementById('app');

function render(focusSelector) {
  const T = t();
  document.documentElement.lang = state.lang;
  document.title = state.lang === 'nl' ? 'Kerstquiz Builder' : 'Christmas Quiz Builder';
  const app = h('div', { class: 'app' },
    h('div', { class: 'topbar' },
      h('button', { class: 'lang-btn', type: 'button', onclick: switchLang }, T.langSwitch)),
    renderHero(T),
    h('div', { class: 'form' },
      renderNotice(T),
      renderStepParticipants(T),
      renderStepRounds(T),
      renderStepAnswers(T),
      renderGenerate(T)),
  );
  root().replaceChildren(app);
  root().querySelectorAll('textarea').forEach(autoGrow);
  fitPreviewName();
  if (focusSelector) root().querySelector(focusSelector)?.focus();
  scheduleSave();
}

/** "Your quiz is back" after a refresh, with a way to start over (and undo that). */
function renderNotice(T) {
  if (!state.notice) return null;
  const restored = state.notice === 'restored';
  return h('div', { class: 'notice', role: 'status' },
    h('span', { class: 'notice-badge' }, icon(restored ? 'check' : 'trash', 16)),
    h('span', { class: 'notice-text' }, restored ? T.draftRestored : T.draftCleared),
    h('button', { class: 'text-btn', type: 'button', onclick: restored ? startOver : undoStartOver }, restored ? T.startOver : T.undo),
    h('button', { class: 'icon-btn notice-close', type: 'button', title: T.close, 'aria-label': T.close,
      onclick: () => { state.notice = null; draft.undo = null; render(); } }, icon('close', 16)));
}

/**
 * Hero: the real cover slide, live. The name typed below appears in the red pill
 * exactly where the deck will put it (geometry of the template's !!Naam shape).
 */
function renderHero(T) {
  const name = state.name.trim();
  return h('header', { class: 'hero' },
    h('div', { class: 'hero-text' },
      h('div', { class: 'kicker' }, 'Smartpresentations'),
      h('h1', {}, T.pageTitle),
      h('p', { class: 'lead' }, T.intro),
      h('ol', { class: 'steps' }, ...T.introSteps.map((t) => h('li', {}, t))),
      h('p', { class: 'privacy' }, h('span', { class: 'privacy-badge' }, icon('lock', 15)), h('span', {}, T.privacy))),
    h('div', { class: 'hero-preview' },
      h('figure', { class: 'preview' },
        h('img', { src: `assets/cover-${state.lang}.jpg`, alt: T.previewAlt, width: '1600', height: '900' }),
        h('span', { class: `pill-name${name ? '' : ' empty'}`, 'aria-hidden': 'true' }, name || T.previewEmpty)),
      h('input', {
        class: `pill-input${state.invalid.has('name') ? ' invalid' : ''}`, type: 'text', maxlength: '40', id: 'quiz-name',
        placeholder: T.namePlaceholder, value: state.name, 'aria-label': T.namePlaceholder, autocomplete: 'organization',
        oninput: (e) => {
          state.name = e.target.value;
          const pill = root().querySelector('.pill-name');
          const v = state.name.trim();
          pill.textContent = v || T.previewEmpty;
          pill.classList.toggle('empty', !v);
          fitPreviewName();
        },
      })));
}

/** Shrink the preview name until it fits the pill, like the deck engine does. */
function fitPreviewName() {
  const pill = root().querySelector('.pill-name');
  if (!pill) return;
  let size = 1.875; // 18 pt on a 960 pt wide slide, in cqw
  pill.style.fontSize = `${size}cqw`;
  while (pill.scrollWidth > pill.clientWidth && size > 0.8) {
    size *= 0.94;
    pill.style.fontSize = `${size}cqw`;
  }
}

function step(n, title, ...body) {
  return h('section', { class: 'step' },
    h('div', { class: 'step-head' }, h('div', { class: 'step-num', 'aria-hidden': 'true' }, String(n)), h('h2', {}, title)),
    ...body);
}

function renderStepParticipants(T) {
  const photos = state.participants;
  const fe = state.fieldErrors.get('participants');
  return step(1, T.stepParticipants,
    h('div', { class: 'stack' },
      photos.length < LIMITS.maxPhotos && uploadRow({
        icon: 'images', label: T.addPhotos, accept: 'image/*', multiple: true,
        onfiles: (files) => addParticipants(files),
      }),
      photos.length ? h('div', { class: 'thumbs' }, photos.map((f, i) => h('div', { class: 'thumb' },
        h('img', { src: urlOf(f), alt: f.name }),
        h('button', { type: 'button', 'aria-label': `${T.removeFile} ${f.name}`, onclick: () => {
          forget(f);
          state.participants.splice(i, 1);
          render();
        } }, icon('close', 14))))) : null,
      photos.length ? h('div', { class: 'count' }, T.photosCount(photos.length)) : null,
      fe ? h('p', { class: 'field-error' }, fe) : null,
      h('p', { class: 'help' }, T.participantsHelp)));
}

function addParticipants(files) {
  const T = t();
  const errs = [];
  for (const f of files) {
    if (state.participants.length >= LIMITS.maxPhotos) {
      errs.push(T.errors.tooManyPhotos);
      break;
    }
    const e = checkFile(f, 'image');
    if (e) errs.push(e);
    else state.participants.push(f);
  }
  if (errs.length) state.fieldErrors.set('participants', [...new Set(errs)].join(' '));
  else state.fieldErrors.delete('participants');
  render();
}

function renderStepRounds(T) {
  return step(2, T.stepRounds,
    state.rounds.map((r, ri) => renderRound(T, r, ri)),
    h('button', {
      class: 'outline-btn add-round', type: 'button',
      onclick: () => {
        const r = newRound();
        state.rounds.push(r);
        render(`[data-q="${r.questions[0].id}"] .dd-trigger`);
      },
    }, `+ ${T.addRound}`));
}

function renderRound(T, round, ri) {
  return h('div', { class: 'round' },
    h('div', { class: 'round-head' },
      h('div', { class: 'round-title' }, h('h3', {}, T.round), h('span', { class: 'bauble' }, String(ri + 1))),
      state.rounds.length > 1 && h('button', {
        class: 'icon-btn danger', type: 'button', title: T.removeRound, 'aria-label': `${T.removeRound} ${ri + 1}`,
        onclick: () => {
          round.questions.forEach(forgetQuestionFiles);
          state.rounds.splice(ri, 1);
          render();
        },
      }, icon('trash'))),
    round.questions.map((q, qi) => renderQuestion(T, round, q, ri, qi)),
    h('hr', { class: 'divider' }),
    h('div', { class: 'add-q' },
      h('button', {
        class: 'plus', type: 'button', 'aria-label': `${T.addQuestion} (${T.round} ${ri + 1})`,
        onclick: () => {
          const prevType = round.questions.at(-1)?.type || 'mc';
          const q = newQuestion(prevType);
          round.questions.push(q);
          render(`[data-q="${q.id}"] textarea`);
        },
      }, '+'),
      h('span', {}, T.addQuestion)),
    h('div', { class: 'round-foot' },
      h('label', { class: 'toggle' },
        h('input', { type: 'checkbox', checked: round.pauseAfter, onchange: (e) => { round.pauseAfter = e.target.checked; } }),
        h('span', { class: 'track', 'aria-hidden': 'true' }),
        h('span', {}, T.pauseAfter))));
}

function forgetQuestionFiles(q) {
  [...q.images, q.image, q.video, q.audio].forEach(forget);
}

function renderQuestion(T, round, q, ri, qi) {
  const key = (f) => `${q.id}:${f}`;
  const inv = (f) => (state.invalid.has(key(f)) ? ' invalid' : '');
  const fe = state.fieldErrors.get(q.id);
  const isMC = MC_TYPES.includes(q.type);
  const isOpen = !isMC;
  return h('div', { class: 'question', 'data-q': String(q.id) },
    h('div', { class: 'q-head' },
      h('div', { class: 'q-label' }, `${T.question} ${qi + 1}`),
      h('div', { class: 'q-tools' },
        h('button', { class: 'icon-btn', type: 'button', title: T.moveUp, 'aria-label': T.moveUp, disabled: qi === 0,
          onclick: () => { [round.questions[qi - 1], round.questions[qi]] = [round.questions[qi], round.questions[qi - 1]]; render(); } }, icon('up')),
        h('button', { class: 'icon-btn', type: 'button', title: T.moveDown, 'aria-label': T.moveDown, disabled: qi === round.questions.length - 1,
          onclick: () => { [round.questions[qi + 1], round.questions[qi]] = [round.questions[qi], round.questions[qi + 1]]; render(); } }, icon('down')),
        h('button', { class: 'icon-btn danger', type: 'button', title: T.removeQuestion, 'aria-label': T.removeQuestion,
          disabled: round.questions.length === 1 && state.rounds.length === 1,
          onclick: () => {
            forgetQuestionFiles(q);
            round.questions.splice(qi, 1);
            if (!round.questions.length) state.rounds.splice(ri, 1);
            render();
          } }, icon('trash')))),
    h('div', { class: 'stack' },
      typeDropdown(T, q),
      h('textarea', {
        class: `pill-area${inv('question')}`, rows: '1', maxlength: '200', placeholder: T.questionPlaceholder,
        'aria-label': `${T.question} ${qi + 1}`, value: q.question,
        oninput: (e) => { q.question = e.target.value; autoGrow(e.target); },
      }),
      isMC && renderOptions(T, q, inv),
      isOpen && h('input', {
        class: `pill-input answer-pill${inv('answer')}`, type: 'text', maxlength: '80', placeholder: T.answerPlaceholder,
        'aria-label': T.answerPlaceholder, value: q.answer, oninput: (e) => { q.answer = e.target.value; },
      }),
      renderUploads(T, q, inv),
      fe ? h('p', { class: 'field-error' }, fe) : null));
}

/**
 * Question-type picker: a styled listbox instead of a native <select>, whose open
 * list browsers do not let us style. Keyboard: arrows, Home/End, Enter/Space, Esc.
 */
function typeDropdown(T, q) {
  const listId = `dd-${q.id}`;
  const optId = (tp) => `${listId}-${tp}`;
  const wrap = h('div', { class: 'dd' });
  const trigger = h('button', {
    class: 'dd-trigger', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': listId,
    'aria-label': `${T.slideType}: ${T.types[q.type]}`,
  },
  h('span', { class: 'dd-ico' }, icon(TYPE_ICON[q.type], 20)),
  h('span', { class: 'dd-label' }, T.types[q.type]),
  h('span', { class: 'dd-chev' }, icon('chevron', 22)));
  const list = h('ul', { class: 'dd-list', role: 'listbox', id: listId, tabindex: '-1', 'aria-label': T.slideType, hidden: true },
    QUESTION_TYPES.map((tp) => h('li', {
      id: optId(tp), role: 'option', 'data-value': tp, 'aria-selected': String(tp === q.type),
      class: tp === q.type ? 'selected' : null,
    },
    h('span', { class: 'dd-ico' }, icon(TYPE_ICON[tp], 18)),
    h('span', { class: 'dd-text' }, T.types[tp]),
    tp === q.type ? h('span', { class: 'dd-check' }, icon('check', 18)) : null)));
  wrap.append(trigger, list);

  const n = QUESTION_TYPES.length;
  let active = QUESTION_TYPES.indexOf(q.type);
  const highlight = (i) => {
    active = (i + n) % n;
    [...list.children].forEach((li, j) => li.classList.toggle('active', j === active));
    list.setAttribute('aria-activedescendant', optId(QUESTION_TYPES[active]));
    list.children[active].scrollIntoView({ block: 'nearest' });
  };
  const open = () => {
    closeDropdowns();
    list.hidden = false;
    wrap.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
    highlight(QUESTION_TYPES.indexOf(q.type));
    list.focus();
  };
  const close = (refocus = true) => {
    if (list.hidden) return;
    list.hidden = true;
    wrap.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
    if (refocus) trigger.focus();
  };
  const pick = (tp) => {
    close(false);
    if (tp !== q.type) {
      q.type = tp;
      render(`[data-q="${q.id}"] .dd-trigger`);
    } else trigger.focus();
  };
  wrap.closeDropdown = close;

  trigger.addEventListener('click', () => (list.hidden ? open() : close()));
  trigger.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
  });
  list.addEventListener('keydown', (e) => {
    const keys = {
      ArrowDown: () => highlight(active + 1),
      ArrowUp: () => highlight(active - 1),
      Home: () => highlight(0),
      End: () => highlight(n - 1),
      Enter: () => pick(QUESTION_TYPES[active]),
      ' ': () => pick(QUESTION_TYPES[active]),
      Escape: () => close(),
    };
    if (e.key === 'Tab') return close(false);
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-value]');
    if (li) pick(li.dataset.value);
  });
  list.addEventListener('pointermove', (e) => {
    const li = e.target.closest('li[data-value]');
    if (li) highlight(QUESTION_TYPES.indexOf(li.dataset.value));
  });
  return wrap;
}

function closeDropdowns(except) {
  document.querySelectorAll('.dd.open').forEach((d) => { if (d !== except) d.closeDropdown?.(false); });
}
document.addEventListener('pointerdown', (e) => closeDropdowns(e.target.closest?.('.dd')));

function renderOptions(T, q, inv) {
  const n = q.options.length;
  const groupName = `correct-${q.id}`;
  return h('div', { class: 'stack' },
    h('div', { class: 'options', role: 'radiogroup', 'aria-label': T.correctHint },
      q.options.map((opt, i) => h('div', { class: 'option' },
        h('span', { class: 'letter', 'aria-hidden': 'true' }, LETTERS[i]),
        h('input', {
          class: `pill-input${inv(`opt${i}`)}`, type: 'text', maxlength: '60', placeholder: T.optionPlaceholder(LETTERS[i]),
          'aria-label': T.optionPlaceholder(LETTERS[i]), value: opt, oninput: (e) => { q.options[i] = e.target.value; },
        }),
        h('label', { class: 'correct', title: T.correct },
          h('input', { type: 'radio', name: groupName, checked: q.correct === i, 'aria-label': `${T.correct}: ${LETTERS[i]}`,
            onchange: () => { q.correct = i; } }),
          h('span', { html: CHECK_SVG }))))),
    h('div', { class: 'option-tools' },
      h('span', { class: 'hint' }, `✓ ${T.correctHint}`),
      h('button', { class: 'text-btn', type: 'button', disabled: n >= 4,
        onclick: () => { q.options.push(''); render(`[data-q="${q.id}"] .option:last-child input`); } }, `+ ${T.addOption}`),
      h('button', { class: 'text-btn', type: 'button', disabled: n <= 2,
        onclick: () => { q.options.pop(); if (q.correct >= q.options.length) q.correct = q.options.length - 1; render(); } }, `− ${T.removeOption}`)));
}

function uploadRow({ icon, label, accept, multiple = false, onfiles, invalid = false }) {
  return h('label', { class: `upload${invalid ? ' invalid' : ''}` },
    h('span', { class: 'ico', 'aria-hidden': 'true' }, h('img', { src: `assets/icons/${icon}.svg`, alt: '' })),
    h('span', { class: 'label' }, label),
    h('img', { class: 'cloud', src: 'assets/icons/upload.svg', alt: '', 'aria-hidden': 'true' }),
    h('input', {
      type: 'file', accept, multiple, 'aria-label': label,
      onchange: (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) onfiles(files); },
    }));
}

function fileChip(T, file, preview, onremove) {
  return h('div', { class: 'file-chip' },
    preview,
    h('div', { class: 'meta' }, h('span', { class: 'name', title: file.name }, file.name), h('span', { class: 'size' }, mb(file.size))),
    h('button', { class: 'icon-btn danger', type: 'button', title: T.removeFile, 'aria-label': `${T.removeFile} ${file.name}`, onclick: onremove }, icon('close', 16)));
}

function setFieldError(q, msg) {
  if (msg) state.fieldErrors.set(q.id, msg);
  else state.fieldErrors.delete(q.id);
}

function renderUploads(T, q, inv) {
  const parts = [];
  if (q.type === 'open_img') {
    if (q.images.length < 2) {
      parts.push(uploadRow({
        icon: 'images', label: T.uploadImages, accept: 'image/*', multiple: true, invalid: inv('images'),
        onfiles: (files) => {
          const errs = [];
          for (const f of files) {
            if (q.images.length >= 2) break;
            const e = checkFile(f, 'image');
            if (e) errs.push(e); else q.images.push(f);
          }
          setFieldError(q, errs.join(' '));
          render();
        },
      }));
    }
    if (q.images.length) {
      parts.push(h('div', { class: 'files' }, q.images.map((f, i) => fileChip(T, f, h('img', { src: urlOf(f), alt: '' }),
        () => { forget(f); q.images.splice(i, 1); render(); }))));
    }
  }
  if (q.type === 'mc_img') {
    if (!q.image) {
      parts.push(uploadRow({ icon: 'images', label: T.uploadImage, accept: 'image/*', invalid: inv('image'),
        onfiles: ([f]) => { const e = checkFile(f, 'image'); setFieldError(q, e); if (!e) q.image = f; render(); } }));
    } else {
      parts.push(fileChip(T, q.image, h('img', { src: urlOf(q.image), alt: '' }), () => { forget(q.image); q.image = null; render(); }));
    }
  }
  if (q.type === 'video') {
    if (!q.video) {
      parts.push(uploadRow({ icon: 'play', label: T.uploadVideo, accept: 'video/mp4,video/quicktime,.mp4,.m4v,.mov', invalid: inv('video'),
        onfiles: ([f]) => { const e = checkFile(f, 'video'); setFieldError(q, e); if (!e) q.video = f; render(); } }));
    } else {
      parts.push(fileChip(T, q.video, h('video', { src: urlOf(q.video), muted: true, preload: 'metadata' }),
        () => { forget(q.video); q.video = null; render(); }));
      if (codecOf(q.video) === 'hevc') parts.push(h('p', { class: 'help file-tip' }, T.hevcHint));
    }
  }
  if (q.type === 'audio') {
    if (!q.audio) {
      parts.push(uploadRow({ icon: 'volume', label: T.uploadAudio, accept: 'audio/*,.mp3,.m4a,.wav', invalid: inv('audio'),
        onfiles: ([f]) => { const e = checkFile(f, 'audio'); setFieldError(q, e); if (!e) q.audio = f; render(); } }));
    } else {
      parts.push(fileChip(T, q.audio, h('audio', { src: urlOf(q.audio), controls: true, preload: 'metadata' }),
        () => { forget(q.audio); q.audio = null; render(); }));
    }
  }
  return parts.length ? h('div', { class: 'stack' }, parts) : null;
}

function renderStepAnswers(T) {
  const choice = (value, title, help) => h('label', { class: 'choice' },
    h('input', { type: 'radio', name: 'answer-mode', value, checked: state.answerMode === value,
      onchange: () => { state.answerMode = value; } }),
    h('strong', {}, title), h('span', {}, help));
  return step(3, T.stepAnswers,
    h('div', { class: 'choices' },
      choice('question', T.afterQuestion, T.afterQuestionHelp),
      choice('round', T.afterRound, T.afterRoundHelp)));
}

function renderGenerate(T) {
  const qCount = state.rounds.reduce((n, r) => n + r.questions.length, 0);
  const media = mediaBytes();
  const MB = 1048576;
  const mobile = isMobileDevice();
  const warnAt = (mobile ? LIMITS.totalWarnMobileMB : LIMITS.totalWarnMB) * MB;
  const tooBig = media > LIMITS.totalMaxMB * MB;
  return h('section', { class: 'step generate-bar' },
    state.errors.length ? h('div', { class: 'errors', role: 'alert' },
      h('strong', {}, T.errors.title), h('ul', {}, state.errors.map((e) => h('li', {}, e)))) : null,
    // Heavy quiz: warn before building (the build itself would block the page for a while).
    !tooBig && media > warnAt ? h('div', { class: 'notice notice-warn', role: 'status' },
      h('span', { class: 'notice-badge' }, icon('alert', 16)),
      h('span', { class: 'notice-text' }, T.mediaWarn(sizeLabel(media), mobile))) : null,
    h('button', { class: 'big-btn', type: 'button', onclick: onGenerate }, T.generate),
    h('div', { class: 'summary' }, T.summary(state.rounds.length, qCount, media >= MB ? sizeLabel(media) : null)));
}

// ---- deck size -----------------------------------------------------------------------------

/**
 * Estimated media in the deck: video and audio go in as they are; photos are
 * re-encoded to ~220 dpi JPEGs, roughly 0.5 MB each (never more than the original).
 */
function mediaBytes() {
  const seen = new Set();
  let total = 0;
  const add = (f, photo) => {
    if (!f || seen.has(f)) return;
    seen.add(f);
    total += photo ? Math.min(f.size, 512 * 1024) : f.size;
  };
  state.participants.forEach((f) => add(f, true));
  for (const r of state.rounds) {
    for (const q of r.questions) {
      if (q.type === 'open_img') q.images.forEach((f) => add(f, true));
      if (q.type === 'mc_img') add(q.image, true);
      if (q.type === 'video') add(q.video, false);
      if (q.type === 'audio') add(q.audio, false);
    }
  }
  return total;
}

/** Phones and tablets have far less memory per browser tab than a computer. */
function isMobileDevice() {
  if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean' && navigator.userAgentData.mobile) return true;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPadOS
}

function sizeLabel(bytes, digits = 1) {
  const gb = bytes / 1073741824;
  if (gb < 1) return `${Math.max(1, Math.round(bytes / 1048576))} MB`;
  const s = gb.toFixed(digits);
  return `${state.lang === 'nl' ? s.replace('.', ',') : s} GB`;
}

// ---- video codec (HEVC tip) ---------------------------------------------------------------

const codecs = new WeakMap(); // File -> 'hevc' | 'h264' | null, or a pending Promise
function codecOf(file) {
  const c = codecs.get(file);
  if (c === undefined) {
    codecs.set(file, videoCodec(file).then((res) => { codecs.set(file, res); if (res === 'hevc') render(); }));
    return null;
  }
  return c instanceof Promise ? null : c;
}

function switchLang() {
  state.lang = state.lang === 'nl' ? 'en' : 'nl';
  try { localStorage.setItem('kq-lang', state.lang); } catch { /* ignore */ }
  if (state.errors.length) validate();
  render();
}

// ---- validation --------------------------------------------------------------------------

function validate() {
  const T = t();
  const errors = [];
  const invalid = new Set();
  if (!state.name.trim()) {
    errors.push(state.lang === 'nl' ? 'Vul een naam in voor de titelslide.' : 'Enter a name for the title slide.');
    invalid.add('name');
  }
  let total = 0;
  state.rounds.forEach((r, ri) => {
    if (!r.questions.length) errors.push(T.errors.emptyRound(ri + 1));
    r.questions.forEach((q, qi) => {
      total++;
      const R = ri + 1;
      const Q = qi + 1;
      const k = (f) => invalid.add(`${q.id}:${f}`);
      if (!q.question.trim()) { errors.push(T.errors.question(R, Q)); k('question'); }
      if (MC_TYPES.includes(q.type)) {
        const empty = q.options.map((o, i) => (!o.trim() ? i : -1)).filter((i) => i >= 0);
        if (empty.length) { errors.push(T.errors.options(R, Q)); empty.forEach((i) => k(`opt${i}`)); }
      } else if (!q.answer.trim()) { errors.push(T.errors.answer(R, Q)); k('answer'); }
      if (q.type === 'open_img' && !q.images.length) { errors.push(T.errors.image(R, Q)); k('images'); }
      if (q.type === 'mc_img' && !q.image) { errors.push(T.errors.image(R, Q)); k('image'); }
      if (q.type === 'video' && !q.video) { errors.push(T.errors.video(R, Q)); k('video'); }
      if (q.type === 'audio' && !q.audio) { errors.push(T.errors.audio(R, Q)); k('audio'); }
    });
  });
  if (!total) errors.push(T.errors.noQuestions);
  const media = mediaBytes();
  if (media > LIMITS.totalMaxMB * 1048576) errors.push(T.errors.mediaTooBig(sizeLabel(media, 2), sizeLabel(LIMITS.totalMaxMB * 1048576)));
  state.errors = errors;
  state.invalid = invalid;
  return !errors.length;
}

// ---- generate flow -------------------------------------------------------------------------

let building = false;

function onGenerate() {
  // One build at a time: a second click (or a held Enter key) while the gate or a
  // build is open would start a parallel build and double the memory use.
  if (building || document.querySelector('.backdrop')) return;
  loadAssets();
  if (!validate()) {
    render();
    root().querySelector('.errors')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  state.errors = [];
  render();
  if (isVerified()) runBuild();
  else showGate();
}

function modal(...children) {
  const back = h('div', { class: 'backdrop', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'modal' }, ...children));
  document.body.appendChild(back);
  return back;
}

/** A modal whose content is swapped between steps; Escape closes it. */
function stepModal() {
  const box = h('div', { class: 'modal-body' });
  const back = modal(box);
  const close = () => { back.remove(); if (waiting && waiting.back === back) waiting = null; };
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return { box, back, close };
}

const saveNow = () => { if (draft.loaded) { draft.pending = true; return flushSave(); } return Promise.resolve(); };

// The "check your inbox" modal of this tab, if open: a confirmation in another tab
// of this browser hands the build to this tab (see lead.js, announceVerified).
let waiting = null;

function showGate() {
  const m = stepModal();
  const pending = pendingLead();
  if (pending) showMailSent(m, pending);
  else showGateForm(m, null);
}

function showGateForm(m, prefill) {
  const T = t();
  const err = h('p', { class: 'field-error', role: 'alert' });
  const nameIn = h('input', { class: 'pill-input', type: 'text', required: true, autocomplete: 'name', placeholder: T.gateName, 'aria-label': T.gateName });
  const mailIn = h('input', { class: 'pill-input', type: 'email', required: true, autocomplete: 'email', placeholder: T.gateEmail, 'aria-label': T.gateEmail });
  const consent = h('input', { type: 'checkbox' });
  const canShare = sharedQuestions().length > 0;
  // Unticking withdraws the opt-in at once, also for a link already mailed (even on Cancel).
  const share = canShare ? h('input', { type: 'checkbox', class: 'share', onchange: (e) => updatePendingShare(e.target.checked) }) : null;
  const honeypot = h('input', { type: 'text', tabindex: '-1', autocomplete: 'off', name: 'website' });
  const submit = h('button', { class: 'big-btn', type: 'submit' }, T.gateSubmit);
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      err.textContent = '';
      if (!nameIn.value.trim()) { err.textContent = T.errors.gateName; nameIn.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mailIn.value.trim())) { err.textContent = T.errors.email; mailIn.focus(); return; }
      const lead = { name: nameIn.value.trim().slice(0, 100), email: mailIn.value.trim().slice(0, 200), consent: consent.checked, shareQuestions: !!share?.checked };
      submit.disabled = true;
      submit.textContent = T.sending;
      // A filled honeypot is a bot: act as if the mail went out, send nothing.
      const res = honeypot.value ? { ok: true } : await requestLink(lead, state.lang);
      if (!res.ok) {
        err.textContent = T.errors[res.error] || T.errors.send;
        submit.disabled = false;
        submit.textContent = T.gateSubmit;
        return;
      }
      setPending(lead);
      await saveNow(); // the link may open in a new tab: the quiz must be stored by then
      showMailSent(m, lead);
    },
  },
  nameIn, mailIn,
  h('label', { class: 'consent' }, consent, h('span', {}, T.gateConsent)),
  canShare ? h('label', { class: 'consent' }, share, h('span', {}, T.gateShare)) : null,
  h('div', { class: 'hp', 'aria-hidden': 'true' }, honeypot),
  err,
  h('div', { class: 'row' },
    submit,
    h('button', { class: 'text-btn', type: 'button', onclick: m.close }, T.cancel)));
  m.box.replaceChildren(h('h2', {}, T.gateTitle), h('p', {}, T.gateText), form);
  nameIn.value = (prefill && prefill.name) || state.name.trim();
  mailIn.value = (prefill && prefill.email) || '';
  consent.checked = !!(prefill && prefill.consent);
  if (share) share.checked = !!(prefill && prefill.shareQuestions);
  (nameIn.value ? mailIn : nameIn).focus();
}

/** "Check your inbox": the link opens this site again; resend or use another address. */
function showMailSent(m, lead) {
  const T = t();
  const status = h('p', { class: 'gate-status', role: 'status' });
  const resend = h('button', { class: 'outline-btn', type: 'button' }, T.resend);
  resend.addEventListener('click', async () => {
    resend.disabled = true;
    status.className = 'gate-status';
    status.textContent = T.sending;
    const res = await requestLink(lead, state.lang);
    if (res.ok) setPending(lead);
    status.className = res.ok ? 'gate-status' : 'gate-status field-error';
    status.textContent = res.ok ? T.resent : (T.errors[res.error] || T.errors.send);
    setTimeout(() => { resend.disabled = false; }, 15000); // no rapid-fire mails
  });
  const [before, after] = T.mailText;
  m.box.replaceChildren(
    h('h2', {}, T.mailTitle),
    h('p', {}, before, h('strong', { class: 'gate-email' }, lead.email), after),
    h('p', { class: 'gate-note' }, T.mailTip),
    status,
    h('div', { class: 'row' }, resend),
    h('div', { class: 'row row-links' },
      h('button', { class: 'text-btn', type: 'button', onclick: () => { waiting = null; showGateForm(m, lead); } }, T.changeEmail),
      h('button', { class: 'text-btn', type: 'button', onclick: m.close }, T.close)));
  waiting = m;
  resend.focus();
}

channel?.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'verified' || !waiting || building) return;
  channel.postMessage({ type: 'claimed', id: e.data.id });
  waiting.close();
  runBuild();
});

/**
 * Opened via the mailed link (?verify=token): confirm the address, then build the
 * quiz saved in this browser, unless a tab that is waiting for it takes over.
 */
const sharedQuestions = () => collectShared(state.rounds, { quizName: state.name, lang: state.lang });

async function handleVerify(token) {
  const T = t();
  const m = stepModal();
  m.box.replaceChildren(h('h2', {}, T.verifying), h('div', { class: 'progress busy-bar' }, h('div')));
  // Opted in to share (gate checkbox)? Send the text questions of the quiz as it is now:
  // the version that gets downloaded. Names are masked here, before anything leaves.
  const lead = pendingLead();
  const res = await verifyToken(token, lead?.shareQuestions ? sharePayload(sharedQuestions()) : '', state.lang);
  if (!res.ok) {
    const network = res.error === 'network';
    m.box.replaceChildren(
      h('h2', {}, network ? T.verifyFailTitle : T.linkInvalidTitle),
      h('p', {}, network ? T.errors.network : T.linkInvalid),
      h('div', { class: 'row' },
        network
          ? h('button', { class: 'big-btn', type: 'button', onclick: () => { m.close(); handleVerify(token); } }, T.retry)
          : h('button', { class: 'big-btn', type: 'button', onclick: () => { m.close(); onGenerate(); } }, T.newLink),
        h('button', { class: 'text-btn', type: 'button', onclick: m.close }, T.close)));
    return;
  }
  rememberVerified(res.email);
  clearPending();
  const done = (...body) => m.box.replaceChildren(h('h2', {}, T.verifiedTitle), ...body,
    h('div', { class: 'row' }, h('button', { class: 'big-btn', type: 'button', onclick: m.close }, T.close)));
  if (await announceVerified(res.email)) { done(h('p', {}, T.verifiedOtherTab)); return; }
  if (!hasContent()) { done(h('p', {}, T.verifiedNoQuiz), h('p', { class: 'gate-note' }, T.phoneTip)); return; }
  if (!validate()) {
    m.box.replaceChildren(h('h2', {}, T.verifiedTitle), h('p', {}, T.verifiedIncomplete),
      h('div', { class: 'row' }, h('button', { class: 'big-btn', type: 'button', onclick: () => {
        m.close();
        render();
        root().querySelector('.errors')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } }, T.close)));
    return;
  }
  m.close();
  state.notice = null;
  render();
  runBuild();
}

function quizForEngine() {
  return {
    lang: state.lang,
    name: state.name.trim(),
    answerMode: state.answerMode,
    participants: state.participants,
    rounds: state.rounds.map((r) => ({
      pauseAfter: r.pauseAfter,
      questions: r.questions.map((q) => ({
        ...q,
        options: MC_TYPES.includes(q.type) ? q.options : [],
      })),
    })),
  };
}

/** Button that builds and downloads the answer sheet (key=false) or answer key (key=true). */
function pdfButton(T, quiz, key) {
  const label = key ? T.downloadKey : T.downloadSheet;
  const btn = h('button', { class: 'pdf-btn', type: 'button' }, icon(key ? 'key' : 'doc', 20), h('span', {}, label));
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      const pdf = await buildAnswerSheet(quiz, { key });
      const url = URL.createObjectURL(pdf);
      const a = h('a', { href: url, download: fileName(key ? 'key' : 'sheet') });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      console.error(e);
      btn.after(h('p', { class: 'field-error', role: 'alert' }, T.errors.generic));
    } finally {
      btn.disabled = false;
      btn.classList.remove('busy');
    }
  });
  return btn;
}

function fileName(kind = 'deck') {
  if (kind !== 'deck') {
    const nl = state.lang === 'nl';
    const base = kind === 'key' ? (nl ? 'Antwoordsleutel' : 'Answer key') : (nl ? 'Antwoordblad' : 'Answer sheet');
    const who = state.name.trim().replace(/[\\/:*?"<>|]+/g, '').slice(0, 40);
    return `${base}${who ? ` - ${who}` : ''}.pdf`;
  }
  const base = state.lang === 'nl' ? 'Kerstquiz' : 'Christmas Quiz';
  const who = state.name.trim().replace(/[\\/:*?"<>|]+/g, '').slice(0, 40);
  return `${base}${who ? ` - ${who}` : ''}.ppsx`;
}

async function runBuild() {
  if (building) return;
  building = true;
  try {
    await buildAndOffer();
  } finally {
    building = false;
  }
}

async function buildAndOffer() {
  const T = t();
  const bar = h('div');
  bar.style.width = '2%';
  const label = h('div', { class: 'progress-label', 'aria-live': 'polite' }, T.steps.template);
  const title = h('h2', {}, T.building);
  const body = h('div', {}, h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar), label);
  const back = modal(title, body);
  try {
    const assets = await loadAssets();
    const blob = await buildDeck(quizForEngine(), {
      ...assets,
      onProgress: (f, key) => {
        bar.style.width = `${Math.round(f * 100)}%`;
        label.textContent = T.steps[key] || '';
      },
    });
    const url = URL.createObjectURL(blob);
    const name = fileName();
    const download = () => {
      const a = h('a', { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    download();
    title.textContent = '';
    const quiz = quizForEngine();
    body.replaceChildren(
      h('div', { class: 'done-mark' }, state.lang === 'nl' ? 'Klaar!' : 'Done!'),
      h('p', {}, T.done),
      h('p', {}, T.showHint),
      h('p', { class: 'count' }, `${name} (${mb(blob.size)})`),
      h('div', { class: 'row' },
        h('button', { class: 'big-btn', type: 'button', onclick: download }, T.downloadAgain)),
      h('div', { class: 'printables' },
        h('div', { class: 'printables-label' }, T.printables),
        pdfButton(T, quiz, false),
        pdfButton(T, quiz, true)),
      h('div', { class: 'row' },
        h('button', { class: 'text-btn', type: 'button', onclick: () => { back.remove(); URL.revokeObjectURL(url); } }, T.close)));
  } catch (e) {
    console.error(e);
    const m = /IMAGE_DECODE:(.+)$/.exec(e && e.message || '');
    title.textContent = '';
    body.replaceChildren(
      h('p', { class: 'field-error', role: 'alert' }, m ? T.errors.imageDecode(m[1]) : T.errors.generic),
      h('div', { class: 'row' }, h('button', { class: 'outline-btn', type: 'button', onclick: () => back.remove() }, T.close)));
  }
}

// ---- start -----------------------------------------------------------------------------------

// Bring back the quiz saved in this browser, then show the form.
try {
  const saved = await Promise.race([loadDraft(), new Promise((_, reject) => setTimeout(() => reject(new Error('draft load timeout')), 3000))]);
  if (saved) {
    applySnapshot(saved.snapshot, saved.files);
    if (hasContent()) state.notice = 'restored';
  }
  draft.loaded = true;
} catch (e) {
  console.warn('no saved quiz available', e);
  draft.ok = false; // keep the "leave page?" warning as the safety net
}
render();
// Opened via the confirmation link: take the token out of the address bar (a refresh
// or a shared URL must not reuse it), then confirm and build.
const verifyParam = new URLSearchParams(location.search).get('verify');
if (verifyParam) {
  const url = new URL(location.href);
  url.searchParams.delete('verify');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  handleVerify(verifyParam);
}
// Prefetch the template once the page is idle, so generating feels instant.
(window.requestIdleCallback || ((fn) => setTimeout(fn, 1500)))(() => loadAssets());
