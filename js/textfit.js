// Text measurement against the real template fonts (advance widths shipped in
// assets/font-metrics.json), plus the two fitting policies the deck needs:
//   - pills shrink their text to fit
//   - titles grow (wrap onto more lines) and push the content below them down
import { NS, kid, kids, all } from './ooxml.js?v=aaa790247d';

export const EMU_PER_IN = 914400;
export const EMU_PER_PT = 12700;
// PowerPoint's single line pitch is ~1.2x the font size for these fonts
// (measured on the template's own autofit boxes).
const LINE_PITCH = 1.21;
const DEFAULT_SZ = 1800; // presentation defaultTextStyle lvl1

let METRICS = null;
export function setMetrics(m) {
  METRICS = m;
}

function fontOf(name) {
  return (METRICS && (METRICS[name] || METRICS['Segoe UI'])) || null;
}

/** Width of `text` in points. `spcPt` is extra letter spacing per character. */
export function textWidthPt(text, font, sizePt, spcPt = 0) {
  const f = fontOf(font);
  if (!f) return text.length * sizePt * 0.55;
  let units = 0;
  for (const ch of text) units += f.widths[ch] ?? f.fallback;
  return (units / f.unitsPerEm) * sizePt + spcPt * [...text].length;
}

/** Greedy word wrap, the way PowerPoint breaks lines at spaces. Returns lines. */
export function wrapText(text, font, sizePt, maxWidthPt, spcPt = 0) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (!line || textWidthPt(candidate, font, sizePt, spcPt) <= maxWidthPt) {
        line = candidate;
      } else {
        lines.push(line);
        line = w;
      }
      // A single word wider than the box is broken by PowerPoint mid-word.
      while (textWidthPt(line, font, sizePt, spcPt) > maxWidthPt && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && textWidthPt(line.slice(0, cut), font, sizePt, spcPt) > maxWidthPt) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line);
  }
  return lines;
}

export function lineHeightEmu(sizePt, lnSpcPct = 100) {
  return sizePt * LINE_PITCH * (lnSpcPct / 100) * EMU_PER_PT;
}

// ---- shape accessors -------------------------------------------------------

export function xfrmOf(shapeEl) {
  const spPr = kid(shapeEl, NS.p, 'spPr') || kid(shapeEl, NS.p, 'grpSpPr');
  const xfrm = spPr && kid(spPr, NS.a, 'xfrm');
  if (!xfrm) return null;
  const off = kid(xfrm, NS.a, 'off');
  const ext = kid(xfrm, NS.a, 'ext');
  return {
    xfrm,
    get x() { return Number(off.getAttribute('x')); },
    set x(v) { off.setAttribute('x', String(Math.round(v))); },
    get y() { return Number(off.getAttribute('y')); },
    set y(v) { off.setAttribute('y', String(Math.round(v))); },
    get cx() { return Number(ext.getAttribute('cx')); },
    set cx(v) { ext.setAttribute('cx', String(Math.round(v))); },
    get cy() { return Number(ext.getAttribute('cy')); },
    set cy(v) { ext.setAttribute('cy', String(Math.round(v))); },
  };
}

/** Move a shape (and, for groups, keep the child frame consistent). */
export function moveBy(shapeEl, dy) {
  if (!dy) return;
  const g = xfrmOf(shapeEl);
  if (g) g.y = g.y + dy;
  // Group: chOff stays as-is; moving off is enough because children are in chOff space.
}

function bodyPr(shapeEl) {
  const tx = kid(shapeEl, NS.p, 'txBody');
  return tx && kid(tx, NS.a, 'bodyPr');
}

export function insets(shapeEl) {
  const b = bodyPr(shapeEl);
  const g = (n, d) => (b && b.hasAttribute(n) ? Number(b.getAttribute(n)) : d);
  return { l: g('lIns', 91440), t: g('tIns', 45720), r: g('rIns', 91440), b: g('bIns', 45720) };
}

function runProps(shapeEl) {
  return all(shapeEl, NS.a, 'rPr')[0] || all(shapeEl, NS.a, 'endParaRPr')[0] || null;
}

/** Font, size (pt), letter spacing (pt) and caps of the shape's first run. */
export function textStyle(shapeEl) {
  const rPr = runProps(shapeEl);
  const latin = rPr && kid(rPr, NS.a, 'latin');
  let font = latin ? latin.getAttribute('typeface') : 'Segoe UI';
  if (font.startsWith('+')) font = 'Segoe UI';
  const sz = rPr && rPr.hasAttribute('sz') ? Number(rPr.getAttribute('sz')) : DEFAULT_SZ;
  const spc = rPr && rPr.hasAttribute('spc') ? Number(rPr.getAttribute('spc')) / 100 : 0;
  const caps = !!(rPr && rPr.getAttribute('cap') === 'all');
  const pPr = all(shapeEl, NS.a, 'pPr')[0];
  const lnSpc = pPr && kid(pPr, NS.a, 'lnSpc');
  const pct = lnSpc && kid(lnSpc, NS.a, 'spcPct');
  const lnPct = pct ? Number(pct.getAttribute('val')) / 1000 : 100;
  const algn = (pPr && pPr.getAttribute('algn')) || 'l';
  return { font, sizePt: sz / 100, spcPt: spc, caps, lnPct, algn };
}

/** Set the font size (pt) on every run and end-of-paragraph in the shape. */
export function setSize(shapeEl, sizePt) {
  const v = String(Math.round(sizePt * 100));
  for (const el of [...all(shapeEl, NS.a, 'rPr'), ...all(shapeEl, NS.a, 'endParaRPr')]) el.setAttribute('sz', v);
}

function setWrap(shapeEl, mode) {
  const b = bodyPr(shapeEl);
  if (b) b.setAttribute('wrap', mode);
}

/** Replace autofit mode: 'norm' (shrink on overflow), 'sp' (resize shape) or 'none'. */
export function setAutofit(shapeEl, mode) {
  const b = bodyPr(shapeEl);
  if (!b) return;
  for (const c of kids(b, NS.a)) {
    if (['normAutofit', 'spAutoFit', 'noAutofit'].includes(c.localName)) b.removeChild(c);
  }
  const name = { norm: 'a:normAutofit', sp: 'a:spAutoFit', none: 'a:noAutofit' }[mode];
  const el = b.ownerDocument.createElementNS(NS.a, name);
  // bodyPr children order: prstTxWarp?, autofit?, scene3d?, sp3d?, flatTx?, extLst?
  const after = kids(b, NS.a).find((c) => c.localName !== 'prstTxWarp');
  b.insertBefore(el, after || null);
}

const shown = (text, style) => (style.caps ? text.toUpperCase() : text);

// ---- policies ----------------------------------------------------------------

/**
 * Pill: keep the text on one line, shrinking it until it fits the inner width.
 * Below `minPt` the text may wrap onto a second line instead.
 * Returns the size used, so a group of pills can be equalised.
 */
export function pillSize(shapeEl, text, minPt = 11) {
  const st = textStyle(shapeEl);
  const g = xfrmOf(shapeEl);
  const ins = insets(shapeEl);
  const availPt = (g.cx - ins.l - ins.r) / EMU_PER_PT - 4; // small safety margin
  const t = shown(text, st);
  let size = st.sizePt;
  const w = textWidthPt(t, st.font, size, st.spcPt);
  if (w > availPt) size = Math.max(minPt, Math.floor((size * availPt) / w * 2) / 2);
  // Even at the minimum it does not fit on one line: check two lines fit in the height.
  if (textWidthPt(t, st.font, size, st.spcPt) > availPt) {
    const heightPt = (g.cy - ins.t - ins.b) / EMU_PER_PT;
    while (size > 8) {
      const lines = wrapText(t, st.font, size, availPt, st.spcPt).length;
      if (lines * size * LINE_PITCH <= heightPt) break;
      size -= 0.5;
    }
  }
  return size;
}

export function applyPill(shapeEl, sizePt) {
  const st = textStyle(shapeEl);
  setSize(shapeEl, sizePt);
  setWrap(shapeEl, 'square');
  // Let PowerPoint keep shrinking if the user edits the text later.
  setAutofit(shapeEl, sizePt < st.sizePt ? 'norm' : 'none');
}

/**
 * One-line label (wrap="none"): shrink to `maxWidthEmu` if needed and resize the
 * box to the text, keeping its alignment anchor (centre / left / right) and its
 * vertical centre.
 */
export function fitLabel(shapeEl, text, maxWidthEmu, { resizeBox = true, maxRightEmu = null } = {}) {
  const st = textStyle(shapeEl);
  const g = xfrmOf(shapeEl);
  const ins = insets(shapeEl);
  const t = shown(text, st);
  const availPt = (maxWidthEmu - ins.l - ins.r) / EMU_PER_PT;
  let size = st.sizePt;
  const w = textWidthPt(t, st.font, size, st.spcPt);
  if (w > availPt) {
    size = Math.floor((size * availPt) / w * 2) / 2;
    setSize(shapeEl, size);
  }
  if (!resizeBox) return size;
  const newCx = textWidthPt(t, st.font, size, st.spcPt) * EMU_PER_PT + ins.l + ins.r;
  const newCy = lineHeightEmu(size, st.lnPct) + ins.t + ins.b;
  const cxOld = g.cx;
  const cyOld = g.cy;
  if (st.algn === 'ctr') g.x = g.x + (cxOld - newCx) / 2;
  else if (st.algn === 'r') g.x = g.x + (cxOld - newCx);
  g.y = g.y + (cyOld - newCy) / 2;
  g.cx = newCx;
  g.cy = newCy;
  // Keep clear of decoration to the right (e.g. the bauble on the round slide).
  if (maxRightEmu != null && g.x + g.cx > maxRightEmu) g.x = maxRightEmu - g.cx;
  return size;
}

/**
 * Plan a growing title. Tries the template size first and steps down until the
 * wrapped title plus the shapes pushed below it stay above `floorEmu`.
 *
 * geo: { x, y, cx, cy, ins, style, maxRightEmu, floorEmu, belowTop, belowBottom }
 * Returns { size, lines, width, height, shift }.
 */
export function planTitle(text, geo, { minPt = 24, maxLines = 4, gapEmu = 0.25 * EMU_PER_IN } = {}) {
  const st = geo.style;
  const maxW = Math.max(geo.cx, geo.maxRightEmu - geo.x);
  const innerPt = (maxW - geo.ins.l - geo.ins.r) / EMU_PER_PT - 6;
  let best = null;
  for (let size = st.sizePt; size >= minPt; size -= 2) {
    const lines = wrapText(text, st.font, size, innerPt, st.spcPt);
    const height = lines.length * lineHeightEmu(size, st.lnPct) + geo.ins.t + geo.ins.b;
    const bottom = geo.y + height;
    let shift = 0;
    let ok;
    if (geo.belowTop != null) {
      shift = Math.max(0, bottom + gapEmu - geo.belowTop);
      ok = geo.belowBottom + shift <= geo.floorEmu;
    } else {
      ok = bottom <= geo.floorEmu;
    }
    const widest = Math.max(...lines.map((l) => textWidthPt(l, st.font, size, st.spcPt)));
    const width = Math.min(maxW, Math.max(geo.cx, widest * EMU_PER_PT + geo.ins.l + geo.ins.r + 12 * EMU_PER_PT));
    best = { size, lines: lines.length, width, height, shift };
    if (ok && lines.length <= maxLines) return best;
  }
  return best; // smallest size; may still push content low, but never stops generation
}

export function applyTitle(shapeEl, plan) {
  const g = xfrmOf(shapeEl);
  setSize(shapeEl, plan.size);
  setWrap(shapeEl, 'square');
  g.cx = plan.width;
  g.cy = plan.height;
}
