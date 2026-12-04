// Masks people's names and contact details in quiz text before it is shared (share.js).
// A first pass only: Smartpresentations reviews every shared question by hand.
// Keep non-ASCII characters in regexes as \uXXXX escapes (see CLAUDE.md).
import { FIRST_NAMES, COLLIDING, NEVER_MASK, FAMOUS } from './names.js?v=ad8bc45fca';

const TOKEN = { nl: '[naam]', en: '[name]' };

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/g;
const HANDLE = /(^|[^\p{L}\p{N}_])@[\p{L}\p{N}_.]{2,}/gu;
// Phone numbers: start with + or 0, digits with spaces/dots/slashes/dashes, 9+ digits.
const PHONE = /(?:\+|(?<![\p{N}.,])0)\d[\d \/.\-]{6,}\d/gu;
const WORD = /\p{L}+(?:-\p{L}+)*/gu;
const PARTICLES = new Set(['van', 'de', 'der', 'den', 'te', 'ter', 'ten', 'le', 'la', 'du', 'di', 'da', 'von', 'del']);
const QUIZ_STOP = new Set(['kerstquiz', 'quiz', 'team', 'kerst', 'christmas', 'xmas', 'de', 'het', 'van', 'the', 'and', 'en',
  'night', 'nacht', 'grote', 'groot', 'kleine', 'afdeling', 'department', 'party', 'feest', 'kerstfeest', 'editie', 'edition',
  'avond', 'evening', 'office', 'kantoor', 'familie', 'family', 'vrienden', 'friends', 'collega', 'collegas', 'colleagues',
  'eindejaar', 'jaar', 'year', 'special', 'fun', 'leuke', 'great', 'big', 'little']);
// A name right after one of these is a public figure or saint (koning Filip, St. Nicholas).
const TITLES = new Set(['koning', 'koningin', 'prins', 'prinses', 'king', 'queen', 'prince', 'princess', 'sint', 'saint',
  'st', 'sir', 'lady', 'lord', 'paus', 'pope', 'president']);
const SENTENCE_END = /(^|[.!?:;\u2026(\u201c\u201e"'])\s*$/;

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const capitalised = (w) => w[0] !== w[0].toLowerCase();

/** Words of the quiz's own name worth masking (often a team or company name). */
export function quizNameWords(quizName) {
  return [...String(quizName || '').matchAll(WORD)].map((m) => m[0])
    .filter((w) => w.length >= 3 && capitalised(w) && !QUIZ_STOP.has(plain(w)));
}

function isFirstName(key) {
  if (NEVER_MASK.has(key)) return false;
  if (FIRST_NAMES.has(key)) return true;
  const parts = key.split('-'); // Jan-Willem, Anne-Sophie; not Sint-Nicolaas
  return parts.length > 1 && parts.every((p) => FIRST_NAMES.has(p) && !NEVER_MASK.has(p));
}

/**
 * Replace names, emails, phone numbers and @handles by [naam] / [name].
 * short: an answer option or answer (a few words), where a capitalised first word that is
 * also an ordinary word (Ben, Mark, Roos) is most likely a name.
 * @returns {{ text: string, count: number }}
 */
export function maskText(text, { lang = 'nl', extraWords = [], short = false } = {}) {
  const token = TOKEN[lang] || TOKEN.nl;
  let count = 0;
  const swap = () => { count++; return token; };
  let s = String(text || '')
    .replace(EMAIL, swap)
    .replace(HANDLE, (m, pre) => pre + swap())
    .replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 9 ? swap() : m));

  const extra = new Set(extraWords.map(plain));
  const words = [...s.matchAll(WORD)].map((m) => ({ w: m[0], start: m.index, end: m.index + m[0].length }));
  const spans = [];
  for (let i = 0; i < words.length; i++) {
    const { w, start } = words[i];
    const key = plain(w);
    if (key === plain(token.slice(1, -1)) && s[start - 1] === '[') continue; // our own token
    if (i > 0 && TITLES.has(plain(words[i - 1].w)) && /^[\s.]+$/.test(s.slice(words[i - 1].end, start))) continue;
    let hit = extra.has(key) && capitalised(w); // company names are written with a capital
    if (!hit && isFirstName(key)) {
      hit = !COLLIDING.has(key) || (capitalised(w) && (short || !SENTENCE_END.test(s.slice(0, start))));
    }
    if (!hit) continue;
    // Take a following surname along: particles (van den ...) plus one capitalised word.
    let end = words[i].end;
    let k = i + 1;
    const joined = (a, b) => /^\s+$/.test(s.slice(words[a].end, words[b].start));
    while (k < words.length && PARTICLES.has(words[k].w) && joined(k - 1, k)) k++;
    if (k < words.length && joined(k - 1, k) && capitalised(words[k].w) && !PARTICLES.has(plain(words[k].w))
        && !NEVER_MASK.has(plain(words[k].w))) {
      if (FAMOUS.has(plain(s.slice(start, words[k].end)).replace(/\s+/g, ' '))) { i = k; continue; }
      end = words[k].end;
      i = k;
    }
    spans.push([start, end]);
  }
  for (let j = spans.length - 1; j >= 0; j--) {
    const [a, b] = spans[j];
    s = s.slice(0, a) + token + s.slice(b);
    count++;
  }
  return { text: s, count };
}
