// Printable answer sheet (for players) and answer key (for the quizmaster), as A4 PDF.
// Built in the browser with jsPDF; fonts and logo are embedded, nothing is uploaded.
import { SHEET_TEXT } from './i18n.js?v=e27e1f74a3';
import { cleanText } from './text.js?v=e27e1f74a3';

const MC_TYPES = ['mc', 'mc_img', 'audio'];
const LETTERS = ['A', 'B', 'C', 'D'];

const C = {
  green: [11, 66, 61],
  greenLight: [82, 154, 72],
  cream: [255, 246, 209],
  red: [252, 54, 41],
  line: [190, 200, 194],
  muted: [110, 128, 122],
};

const PAGE = { w: 210, h: 297, margin: 18, footer: 22 };

let libPromise = null;
let assetPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`could not load ${src}`));
    document.head.appendChild(s);
  });
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function loadAssets(base) {
  if (!libPromise) libPromise = window.jspdf ? Promise.resolve() : loadScript(`${base}vendor/jspdf.umd.min.js`);
  if (!assetPromise) {
    const get = (p) => fetch(`${base}${p}`).then((r) => {
      if (!r.ok) throw new Error(`${p}: ${r.status}`);
      return r.arrayBuffer();
    });
    assetPromise = Promise.all([
      get('assets/fonts/AbrilFatface-Regular.ttf'),
      get('assets/fonts/Cookie-Regular.ttf'),
      get('assets/fonts/Montserrat-Regular.ttf'),
      get('assets/fonts/Montserrat-Bold.ttf'),
      get('assets/logo.png'),
    ]).then((bufs) => ({ b64: bufs.map(toBase64), mont: bufs[2], montBold: bufs[3] }));
    assetPromise.catch(() => { assetPromise = null; });
  }
  await libPromise;
  return assetPromise;
}

// Characters the embedded PDF fonts can draw. User text with anything else (emoji,
// Arabic, Chinese, Greek, ...) is drawn by the browser onto a canvas and placed as a
// sharp image, so it is never silently dropped.
const PDF_SAFE = /^[\u0020-\u024F\u2013\u2014\u2018-\u201E\u2026\u20AC\n]*$/;
const PT_MM = 0.352778;
const PX_PER_MM = 12; // ~300 dpi

let canvasFontsPromise = null;
/** Montserrat for canvas text too, so mixed text looks like the rest of the sheet. */
function loadCanvasFonts(mont, montBold) {
  if (!canvasFontsPromise) {
    canvasFontsPromise = (async () => {
      if (typeof FontFace === 'undefined' || !document.fonts) return;
      for (const [buf, weight] of [[mont, '400'], [montBold, '700']]) {
        const face = new FontFace('KQ Sheet', buf.slice(0), { weight });
        await face.load();
        document.fonts.add(face);
      }
    })().catch(() => { /* system font fallback is fine */ });
  }
  return canvasFontsPromise;
}

/**
 * quiz: same object the deck generator takes. opts: { key: boolean, base: './' }.
 * Returns a Blob (application/pdf).
 */
export async function buildAnswerSheet(quiz, { key = false, base = '' } = {}) {
  const assets = await loadAssets(base);
  const [abril, cookie, mont, montBold, logo] = assets.b64;
  await loadCanvasFonts(assets.mont, assets.montBold);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  doc.addFileToVFS('Abril.ttf', abril);
  doc.addFont('Abril.ttf', 'Abril', 'normal');
  doc.addFileToVFS('Cookie.ttf', cookie);
  doc.addFont('Cookie.ttf', 'Cookie', 'normal');
  doc.addFileToVFS('Mont.ttf', mont);
  doc.addFont('Mont.ttf', 'Mont', 'normal');
  doc.addFileToVFS('MontB.ttf', montBold);
  doc.addFont('MontB.ttf', 'Mont', 'bold');

  const T = SHEET_TEXT[quiz.lang] || SHEET_TEXT.nl;
  const docTitle = key ? T.keyTitle : T.sheetTitle;
  const accent = key ? C.red : C.green;
  const left = PAGE.margin;
  const right = PAGE.w - PAGE.margin;
  const bottom = PAGE.h - PAGE.footer;
  let y = 0;

  const fill = (c) => doc.setFillColor(...c);
  const stroke = (c) => doc.setDrawColor(...c);
  const ink = (c) => doc.setTextColor(...c);
  const font = (family, size, style = 'normal') => { doc.setFont(family, style); doc.setFontSize(size); };

  // ---- user text: real PDF text when the fonts can draw it, a canvas image otherwise ----
  const measure = document.createElement('canvas').getContext('2d');
  const cssFont = (style, sizePt) => `${style === 'bold' ? 700 : 400} ${sizePt * PT_MM * PX_PER_MM}px "KQ Sheet", "Segoe UI", system-ui, sans-serif`;
  const widthMm = (text, style, sizePt) => { measure.font = cssFont(style, sizePt); return measure.measureText(text).width / PX_PER_MM; };
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const graphemes = (str) => (segmenter ? [...segmenter.segment(str)].map((x) => x.segment) : Array.from(str));

  function wrapCanvas(text, style, sizePt, width) {
    const out = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const cand = line ? `${line} ${word}` : word;
        if (widthMm(cand, style, sizePt) <= width) { line = cand; continue; }
        if (line) { out.push(line); line = ''; }
        if (widthMm(word, style, sizePt) <= width) { line = word; continue; }
        for (const g of graphemes(word)) { // no spaces (Chinese) or one very long word
          if (line && widthMm(line + g, style, sizePt) > width) { out.push(line); line = g; } else line += g;
        }
      }
      out.push(line);
    }
    return out;
  }

  /** Lay out user text: { lines, rich, style, sizePt }. */
  function layout(raw, { style = 'normal', sizePt, width, maxLines = 1, multiline = false }) {
    const text = cleanText(raw, { multiline });
    const rich = !PDF_SAFE.test(text);
    let lines;
    if (!text) lines = [];
    else if (rich) lines = wrapCanvas(text, style, sizePt, width);
    else { font('Mont', sizePt, style); lines = doc.splitTextToSize(text, width); }
    return { lines: lines.slice(0, maxLines), rich, style, sizePt };
  }

  function drawText(lay, x, y0, color, align = 'left') {
    if (!lay.lines.length) return;
    if (!lay.rich) {
      font('Mont', lay.sizePt, lay.style);
      ink(color);
      doc.text(lay.lines, x, y0, { align });
      return;
    }
    const sizeMm = lay.sizePt * PT_MM;
    const step = sizeMm * doc.getLineHeightFactor();
    const ascent = sizeMm * 1.1;
    const descent = sizeMm * 0.45;
    lay.lines.forEach((line, i) => {
      if (!line) return;
      const w = widthMm(line, lay.style, lay.sizePt);
      const c = document.createElement('canvas');
      c.width = Math.ceil((w + sizeMm * 0.3) * PX_PER_MM);
      c.height = Math.ceil((ascent + descent) * PX_PER_MM);
      const g = c.getContext('2d');
      g.font = cssFont(lay.style, lay.sizePt);
      g.fillStyle = `rgb(${color.join(',')})`;
      g.textBaseline = 'alphabetic';
      g.fillText(line, 0, ascent * PX_PER_MM);
      const x0 = align === 'right' ? x - w : x;
      doc.addImage(c.toDataURL('image/png'), 'PNG', x0, y0 + i * step - ascent, c.width / PX_PER_MM, c.height / PX_PER_MM, undefined, 'FAST');
    });
  }

  function header(first) {
    if (first) {
      fill(accent);
      doc.rect(0, 0, PAGE.w, 46, 'F');
      ink(C.cream);
      font('Cookie', 26);
      doc.text('Smartpresentations', left, 17);
      font('Abril', 32);
      doc.text(T.quizTitle, left, 32);
      // Pill with the document type, like the name pill on the cover slide.
      font('Mont', 9, 'bold');
      const label = docTitle.toUpperCase();
      const spacing = 0.6;
      const pw = doc.getTextWidth(label) + spacing * label.length + 12;
      fill(key ? C.green : C.red);
      doc.roundedRect(left, 36.5, pw, 7, 3.5, 3.5, 'F');
      ink(C.cream);
      doc.setCharSpace(spacing);
      doc.text(label, left + 6, 41.3);
      doc.setCharSpace(0);
      drawText(layout(quiz.name, { sizePt: 10, width: 100 }), right, 41.3, C.cream, 'right');
      y = 58;
    } else {
      fill(accent);
      doc.rect(0, 0, PAGE.w, 16, 'F');
      ink(C.cream);
      font('Abril', 14);
      doc.text(`${T.quizTitle} · ${docTitle}`, left, 10.5);
      y = 28;
    }
  }

  function newPage() {
    doc.addPage();
    header(false);
  }

  function ensure(height) {
    if (y + height > bottom) newPage();
  }

  // ---- first page -------------------------------------------------------------
  header(true);
  if (!key) {
    font('Mont', 11, 'bold');
    ink(C.green);
    doc.text(T.team, left, y);
    stroke(C.line);
    doc.setLineWidth(0.4);
    doc.line(left + doc.getTextWidth(T.team) + 4, y + 1, right, y + 1);
    font('Mont', 8.5);
    ink(C.muted);
    y += 7;
    doc.text(T.tickHint, left, y);
    y += 10;
  } else {
    font('Mont', 9);
    ink(C.muted);
    doc.text(T.keyNote, left, y);
    y += 10;
  }

  // ---- rounds ------------------------------------------------------------------
  let grandTotal = 0;
  quiz.rounds.forEach((round, ri) => {
    const qs = round.questions;
    if (!qs.length) return;
    grandTotal += qs.length;
    if (ri > 0) y += 6; // breathing room after the previous round's score box
    ensure(16 + rowHeight(qs[0]));
    // Round heading: number in a red bauble, title in Abril.
    fill(C.red);
    doc.circle(left + 4.5, y - 2.2, 4.5, 'F');
    ink(C.cream);
    font('Abril', 12);
    // baseline = circle centre + half the cap height, so the digit sits centred
    doc.text(String(ri + 1), left + 4.5, y - 2.2 + 1.55, { align: 'center' });
    ink(C.green);
    font('Abril', 18);
    doc.text(`${T.round} ${ri + 1}`, left + 12, y + 0.6);
    y += 8;

    qs.forEach((q, qi) => {
      const h = rowHeight(q);
      ensure(h);
      drawRow(q, qi + 1, h);
      y += h;
    });

    // Score box for the round.
    ensure(14);
    y += 2;
    drawScore(`${T.score} ${T.round.toLowerCase()} ${ri + 1}`, qs.length, false);
    y += 14;
  });

  // ---- total --------------------------------------------------------------------
  ensure(18);
  y += 2;
  drawScore(T.total, grandTotal, true);

  // ---- footer on every page -------------------------------------------------------------
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const lw = 24;
    const lh = lw * (615 / 1456);
    doc.addImage(`data:image/png;base64,${logo}`, 'PNG', right - lw, PAGE.h - 8 - lh, lw, lh, 'logo', 'FAST');
    font('Mont', 8);
    ink(C.muted);
    doc.text(`${p} / ${pages}`, left, PAGE.h - 9.5);
  }

  return doc.output('blob');

  // ---- helpers -------------------------------------------------------------------------------
  function questionLayout(q) {
    if (!key) return { lines: [] };
    return layout(q.question, { sizePt: 8.5, width: right - left - 14, maxLines: 2, multiline: true });
  }

  function rowHeight(q) {
    return 13 + questionLayout(q).lines.length * 3.8;
  }

  function drawRow(q, n, h) {
    const qLay = questionLayout(q);
    let top = y;
    // Question text (answer key only), small and muted.
    if (qLay.lines.length) {
      drawText(qLay, left + 12, top + 3.2, C.muted);
      top += qLay.lines.length * 3.8;
    }
    const mid = top + 6.5;
    // Number badge.
    fill(C.green);
    doc.circle(left + 4.5, mid, 4.2, 'F');
    ink(C.cream);
    font('Mont', 10, 'bold');
    doc.text(String(n), left + 4.5, mid + 1.3, { align: 'center' });

    const x0 = left + 12;
    if (MC_TYPES.includes(q.type)) {
      const count = Math.min(4, Math.max(2, q.options.length));
      for (let i = 0; i < count; i++) {
        const bx = x0 + i * 15;
        const isCorrect = key && i === q.correct;
        doc.setLineWidth(0.45);
        stroke(isCorrect ? C.greenLight : C.green);
        fill(isCorrect ? C.greenLight : [255, 255, 255]);
        doc.roundedRect(bx, mid - 4.5, 9, 9, 2.2, 2.2, isCorrect ? 'FD' : 'D');
        ink(isCorrect ? C.cream : C.green);
        font('Abril', 12);
        doc.text(LETTERS[i], bx + 4.5, mid + 1.6, { align: 'center' });
      }
      if (key) {
        const ax = x0 + count * 15 + 4;
        drawText(layout(q.options[q.correct], { style: 'bold', sizePt: 10.5, width: right - ax }), ax, mid + 1.4, C.greenLight);
      }
    } else {
      stroke(C.line);
      doc.setLineWidth(0.35);
      doc.line(x0, mid + 3, right, mid + 3);
      if (key) {
        drawText(layout(q.answer, { style: 'bold', sizePt: 10.5, width: right - x0 - 2 }), x0 + 1, mid + 1.6, C.greenLight);
      }
    }
    // Hairline between rows keeps long sheets readable.
    if (h) {
      stroke([232, 236, 233]);
      doc.setLineWidth(0.2);
      doc.line(left + 12, y + h - 0.6, right, y + h - 0.6);
    }
  }

  function drawScore(label, max, big) {
    const bw = big ? 34 : 26;
    const bh = big ? 12 : 9;
    const bx = right - bw;
    font('Mont', big ? 12 : 10, 'bold');
    ink(C.green);
    doc.text(label, bx - 4, y + bh / 2 + 1.4, { align: 'right' });
    stroke(big ? C.red : C.green);
    doc.setLineWidth(big ? 0.7 : 0.45);
    fill([255, 255, 255]);
    doc.roundedRect(bx, y, bw, bh, bh / 2, bh / 2, 'FD');
    font('Mont', big ? 11 : 9);
    ink(C.muted);
    doc.text(`/ ${max}`, bx + bw - 5, y + bh / 2 + 1.3, { align: 'right' });
  }
}
