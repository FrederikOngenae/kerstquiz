// Cleaning of user text before it goes into slide XML or the answer-sheet PDF.
//
// XML 1.0 forbids most control characters, U+FFFE/U+FFFF and unpaired surrogate
// halves; one of those in a slide makes PowerPoint refuse the whole file. They
// arrive through copy-paste (Word, PDFs, web pages), never on purpose.

const LINE_BREAKS = /\r\n?|[\u000B\u000C\u0085\u2028\u2029]/g; // Word's Shift+Enter is \v
const INVALID = /[\u0000-\u0008\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * multiline: keep line breaks (question text); otherwise they become spaces
 * (names, options, answers live on one line in a pill).
 */
export function cleanText(s, { multiline = false } = {}) {
  let t = String(s ?? '').replace(LINE_BREAKS, '\n').replace(/\t/g, ' ').replace(INVALID, '');
  t = multiline ? t.replace(/[ \u00A0]+\n/g, '\n') : t.replace(/\s*\n\s*/g, ' ');
  return t.trim();
}
