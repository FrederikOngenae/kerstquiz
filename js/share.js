// The questions a visitor opted in to share (gate checkbox): only plain text questions
// (multiple choice and open), with names masked here in the browser (mask.js).
// They travel with the confirmation call (lead.js verifyToken) to the Make scenario.
import { cleanText } from './text.js?v=ad8bc45fca';
import { maskText, quizNameWords } from './mask.js?v=ad8bc45fca';

const SHARED_TYPES = ['mc', 'open'];
const LETTERS = ['A', 'B', 'C', 'D'];
const MAX_QUESTIONS = 50;
const MAX_CHARS = 30000;

/**
 * @returns {Array<{type: 'mc'|'open', q: string, options?: string[], correct?: string, answer?: string, masked: number}>}
 */
export function collectShared(rounds, { quizName, lang }) {
  const opts = { lang, extraWords: quizNameWords(quizName) };
  const out = [];
  for (const round of rounds || []) {
    for (const q of round.questions || []) {
      if (out.length >= MAX_QUESTIONS) return out;
      if (!SHARED_TYPES.includes(q.type)) continue;
      let masked = 0;
      const mask = (s, multiline = false) => {
        const t = cleanText(s, { multiline });
        // Options and answers of up to three words: a capitalised "Ben" or "Roos" is a name.
        const r = maskText(t, { ...opts, short: !multiline && t.split(/\s+/).length <= 3 });
        masked += r.count;
        return r.text;
      };
      if (!cleanText(q.question)) continue;
      const text = mask(q.question, true);
      if (q.type === 'mc') {
        const filled = (q.options || []).map((o, i) => ({ o: cleanText(o), i })).filter((x) => x.o);
        const correct = filled.findIndex((x) => x.i === q.correct);
        if (correct < 0) continue;
        const options = filled.map((x) => mask(x.o));
        out.push({ type: 'mc', q: text, options, correct: LETTERS[correct], masked });
      } else {
        const answer = mask(q.answer);
        out.push({ type: 'open', q: text, answer, masked });
      }
    }
  }
  return out;
}

/** JSON for the `questions` field: '' when empty; drops questions from the end to fit. */
export function sharePayload(list) {
  const items = [...(list || [])];
  while (items.length) {
    const json = JSON.stringify(items);
    if (json.length <= MAX_CHARS) return json;
    items.pop();
  }
  return '';
}
