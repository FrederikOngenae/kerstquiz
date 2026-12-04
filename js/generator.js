// Builds the quiz deck from the KERSTQUIZ template, entirely in the browser.
//
// Template slides are found by their PowerPoint section name, so the designer
// can restyle a slide freely as long as the section and the `!!` shape names stay.
import {
  NS, REL, CT_SLIDE, CT_SLIDESHOW_MAIN, MIME_PPSX, Package, parseXml, serializeXml, all, first, kids, kid, remove, fragment,
  guid, relList, addRel, resolveTarget, relativeTarget, dirOf, relsPathOf,
} from './ooxml.js?v=ad8bc45fca';
import {
  EMU_PER_IN, setMetrics, xfrmOf, insets, textStyle, pillSize, applyPill, fitLabel, planTitle,
  applyTitle, moveBy,
} from './textfit.js?v=ad8bc45fca';
import { cropToJpeg, videoInfo, audioDuration, fallbackPoster, bytesOf, extOf } from './media.js?v=ad8bc45fca';
import { SLIDE_TEXT } from './i18n.js?v=ad8bc45fca';
import { cleanText } from './text.js?v=ad8bc45fca';

const SECTION = {
  cover: 'startslide',
  participants: 'deelnemers',
  round: 'slide ronde',
  mc: 'meerkeuzevraag',
  mc_a: 'antwoord meerkeuzevraag',
  open: 'open vraag',
  open_a: 'antwoord open vraag',
  open_img: 'open vraag afbeelding',
  open_img_a: 'antwoord open vraag afbeelding',
  mc_img: 'meerkeuzevraag afbeelding',
  mc_img_a: 'antwoord meerkeuzevraag afbeelding',
  video: 'vraag video',
  video_a: 'antwoord vraag video',
  audio: 'vraag geluidsfragment',
  audio_a: 'antwoord vraag geluidsfragment',
  pause: 'pauze',
  end: 'eindslide',
  credits: 'made by smartpresentations',
};

const IN = EMU_PER_IN;
const ANSWER_SHAPES = ['!!Antwoord1', '!!Antwoord2', '!!Antwoord3', '!!Antwoord4', '!!Letter1', '!!Letter2', '!!Letter3', '!!Letter4'];

// Where a question title may grow. maxRight: right edge it may widen to (clear of
// decoration). floor: lowest edge the title or the content it pushes down may reach.
const TITLE_LAYOUT = {
  mc: { maxRight: 9.25, floor: 5.35, below: ANSWER_SHAPES },
  mc_a: { maxRight: 9.25, floor: 5.35, below: ANSWER_SHAPES },
  audio: { maxRight: 9.25, floor: 5.9, below: ANSWER_SHAPES },
  audio_a: { maxRight: 9.25, floor: 5.9, below: ANSWER_SHAPES },
  mc_img: { maxRight: 6.95, floor: 7.2, below: ANSWER_SHAPES },
  mc_img_a: { maxRight: 6.95, floor: 7.2, below: ANSWER_SHAPES },
  open: { maxRight: 12.3, floor: 5.45, below: [] },
  open_a: { maxRight: 12.3, floor: 5.75, below: ['!!juiste antwoord'] },
  open_img: { maxRight: 9.25, floor: 7.2, below: ['!!Afbeelding1', '!!Afbeelding2'] },
  open_img_a: { maxRight: 9.25, floor: 7.45, below: ['!!juiste antwoord', '!!Afbeelding1', '!!Afbeelding2'] },
  video: { maxRight: 4.3, floor: 7.0, below: [] },
  video_a: { maxRight: 4.3, floor: 7.0, below: ['!!juiste antwoord'] },
};

export const LIMITS = {
  videoMB: 100,
  audioMB: 20,
  imageMB: 30,
  maxPhotos: 21,
  videoExt: ['mp4', 'm4v', 'mov'],
  // Total media in one deck (MB, estimated). Above `warnMB` the form warns; above
  // `maxMB` it refuses: the zip library cannot write files over 4 GB (no ZIP64).
  // Memory use while building is ~2.2x the media (measured, see README).
  totalWarnMB: 1024,      // 1 GB
  totalWarnMobileMB: 300,
  totalMaxMB: 3584,       // 3.5 GB: leaves 0.5 GB below the 4 GB zip limit for the slides
  audioExt: ['mp3', 'm4a', 'wav'],
  imageExt: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'],
};

// ---- slide work object ---------------------------------------------------------

class SlideWork {
  /**
   * tplDoc / tplRels: the template slide, parsed once per deck. Cloning a parsed
   * slide is ~20x cheaper than parsing its 200-340 KB of XML again.
   */
  constructor(kind, tplDoc, tplRels) {
    this.kind = kind;
    this.doc = tplDoc.cloneNode(true);
    this.rels = tplRels.cloneNode(true);
    this.spTree = first(this.doc, NS.p, 'spTree');
    this.removedIds = [];
  }

  /** Shape element by its cNvPr name (any depth). */
  shape(name) {
    for (const c of all(this.spTree, NS.p, 'cNvPr')) {
      if (c.getAttribute('name') === name) return c.parentNode.parentNode;
    }
    return null;
  }

  must(name) {
    const s = this.shape(name);
    if (!s) throw new Error(`template slide "${this.kind}" has no shape "${name}"`);
    return s;
  }

  idOf(shapeEl) {
    return first(shapeEl, NS.p, 'cNvPr').getAttribute('id');
  }

  removeShape(name) {
    const s = this.shape(name);
    if (!s) return;
    for (const c of all(s, NS.p, 'cNvPr')) this.removedIds.push(c.getAttribute('id'));
    remove(s);
  }

  addRel(type, partPath) {
    return addRel(this.rels, type, relativeTarget('ppt/slides', partPath));
  }

  /**
   * Every animation timeline on the slide. PowerPoint often writes two copies
   * inside mc:AlternateContent (a p14 "Choice" and a "Fallback"); edits must hit both.
   */
  timings() {
    return all(this.doc, NS.p, 'timing');
  }
}

const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

/** Remove a timeline; if it sat in mc:AlternateContent, remove the whole wrapper. */
function removeTiming(timing) {
  let el = timing.parentNode;
  while (el && el.nodeType === 1) {
    if (el.namespaceURI === MC && el.localName === 'AlternateContent') return remove(el);
    el = el.parentNode;
  }
  remove(timing);
}

// ---- text --------------------------------------------------------------------

/** Replace the text of a shape, keeping the formatting of its first run. */
function setText(shapeEl, text, lang) {
  const txBody = kid(shapeEl, NS.p, 'txBody');
  const paras = kids(txBody, NS.a, 'p');
  const p0 = paras[0];
  paras.slice(1).forEach(remove);
  const firstRun = kid(p0, NS.a, 'r');
  let rPr = firstRun && kid(firstRun, NS.a, 'rPr');
  if (!rPr) {
    const end = kid(p0, NS.a, 'endParaRPr');
    rPr = p0.ownerDocument.createElementNS(NS.a, 'a:rPr');
    if (end) for (const at of Array.from(end.attributes)) rPr.setAttribute(at.name, at.value);
    if (end) for (const c of Array.from(end.children)) rPr.appendChild(c.cloneNode(true));
  }
  rPr = rPr.cloneNode(true);
  rPr.removeAttribute('dirty');
  rPr.removeAttribute('err');
  rPr.setAttribute('lang', lang);
  for (const c of kids(p0, NS.a)) {
    if (['r', 'br', 'fld'].includes(c.localName)) remove(c);
  }
  const lines = String(text).split('\n');
  const template = p0.cloneNode(true);
  let prev = p0;
  lines.forEach((line, i) => {
    const para = i === 0 ? p0 : template.cloneNode(true);
    const r = p0.ownerDocument.createElementNS(NS.a, 'a:r');
    r.appendChild(rPr.cloneNode(true));
    const t = p0.ownerDocument.createElementNS(NS.a, 'a:t');
    t.textContent = line;
    r.appendChild(t);
    para.insertBefore(r, kid(para, NS.a, 'endParaRPr'));
    if (i > 0) {
      prev.parentNode.insertBefore(para, prev.nextSibling);
      prev = para;
    }
  });
}

// User text: one-line fields vs. the question (which may keep line breaks). See text.js.
const clean = (s) => cleanText(s);
const cleanQuestion = (s) => cleanText(s, { multiline: true });

// ---- timing --------------------------------------------------------------------

function hasPreset(par) {
  const c = kid(par, NS.p, 'cTn');
  return !!(c && c.hasAttribute('presetClass'));
}

/** Drop every animation that targets a removed shape, then collapse empty containers. */
function pruneTiming(work) {
  if (!work.removedIds.length) return;
  for (const timing of work.timings()) pruneOne(timing, new Set(work.removedIds));
}

function pruneOne(timing, ids) {
  for (const tgt of all(timing, NS.p, 'spTgt')) {
    if (!ids.has(tgt.getAttribute('spid')) || !tgt.isConnected) continue;
    let el = tgt.parentNode;
    while (el && !(el.localName === 'par' && el.namespaceURI === NS.p && hasPreset(el))) el = el.parentNode;
    if (el) remove(el);
  }
  for (const b of all(timing, NS.p, 'bldP')) if (ids.has(b.getAttribute('spid'))) remove(b);
  // Collapse containers left without children (click groups, then the main sequence).
  let changed = true;
  while (changed) {
    changed = false;
    for (const lst of all(timing, NS.p, 'childTnLst')) {
      if (lst.children.length) continue;
      const cTn = lst.parentNode;
      if (cTn.getAttribute('nodeType') === 'tmRoot') continue;
      const holder = cTn.parentNode; // p:par or p:seq
      remove(holder);
      changed = true;
    }
  }
  const bldLst = kid(timing, NS.p, 'bldLst');
  if (bldLst && !bldLst.children.length) remove(bldLst);
  const root = first(timing, NS.p, 'cTn');
  if (root && !first(root, NS.p, 'childTnLst')?.children.length) removeTiming(timing);
}

/** Swap two animation targets (used to move the "correct answer" highlight from A). */
function swapTargets(work, idA, idB) {
  if (idA === idB) return;
  for (const timing of work.timings()) {
    for (const el of [...all(timing, NS.p, 'spTgt'), ...all(timing, NS.p, 'bldP')]) {
      const v = el.getAttribute('spid');
      if (v === idA) el.setAttribute('spid', idB);
      else if (v === idB) el.setAttribute('spid', idA);
    }
  }
}

/** The tmRoot child list of one timeline. */
function rootList(timing) {
  const tnLst = kid(timing, NS.p, 'tnLst');
  const rootCTn = first(tnLst, NS.p, 'cTn');
  let lst = kid(rootCTn, NS.p, 'childTnLst');
  if (!lst) {
    lst = timing.ownerDocument.createElementNS(NS.p, 'p:childTnLst');
    rootCTn.appendChild(lst);
  }
  return lst;
}

function ensureTimings(work) {
  const existing = work.timings();
  if (existing.length) return existing;
  const timing = fragment(work.doc,
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">' +
    '<p:childTnLst/></p:cTn></p:par></p:tnLst></p:timing>');
  // Slide child order: cSld, clrMapOvr, transition, timing, extLst.
  const ext = kid(work.doc.documentElement, NS.p, 'extLst');
  work.doc.documentElement.insertBefore(timing, ext);
  return [timing];
}

/** cTn ids must be unique within one timeline. */
function nextCTnId(timing) {
  let max = 0;
  for (const c of all(timing, NS.p, 'cTn')) max = Math.max(max, Number(c.getAttribute('id') || 0));
  return max + 1;
}

/** Click-to-play trigger on the media shape, exactly as PowerPoint writes it. */
function addMediaTiming(work, spid, kind, durSec) {
  for (const timing of ensureTimings(work)) addMediaTimingTo(work, timing, spid, kind, durSec);
}

function addMediaTimingTo(work, timing, spid, kind, durSec) {
  const lst = rootList(timing);
  let id = nextCTnId(timing);
  const cmd = kind === 'video'
    ? `<p:cmd type="call" cmd="togglePause"><p:cBhvr><p:cTn id="${id + 4}" dur="1" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:cmd>`
    : `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${id + 4}" dur="${durSec ? Math.round(durSec * 1000) : 'indefinite'}" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:cmd>`;
  const preset = kind === 'video' ? 2 : 1;
  const seq = fragment(work.doc,
    `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${id}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq">` +
    `<p:stCondLst><p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cond></p:stCondLst>` +
    '<p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>' +
    `<p:par><p:cTn id="${id + 1}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="${id + 2}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="${id + 3}" presetID="${preset}" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="clickEffect">` +
    `<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${cmd}</p:childTnLst></p:cTn></p:par>` +
    '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn>' +
    `<p:nextCondLst><p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cond></p:nextCondLst></p:seq>`);
  id += 5;
  const end = kind === 'audio'
    ? '<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>'
    : '';
  const node = fragment(work.doc,
    `<p:${kind}><p:cMediaNode vol="80000"><p:cTn id="${id}" fill="hold" display="0">` +
    `<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>${end}</p:cTn>` +
    `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cMediaNode></p:${kind}>`);
  lst.appendChild(seq);
  lst.appendChild(node);
}

// ---- identity & cleanup -----------------------------------------------------------

/** A cloned slide must not share per-slide / per-shape identity with its source. */
function freshIdentity(work) {
  for (const c of all(work.doc, NS.a16, 'creationId')) c.setAttribute('id', guid());
  for (const c of all(work.doc, NS.p14, 'creationId')) {
    c.setAttribute('val', String(crypto.getRandomValues(new Uint32Array(1))[0]));
  }
  for (const c of all(work.doc, NS.p, 'custDataLst')) remove(c);
}

/** Remove relationships the slide XML no longer references (e.g. replaced placeholder photos). */
function dropUnusedRels(work) {
  const used = new Set();
  const walk = (el) => {
    for (const at of Array.from(el.attributes)) if (at.namespaceURI === NS.r && at.value) used.add(at.value);
    for (const c of Array.from(el.children)) walk(c);
  };
  walk(work.doc.documentElement);
  const removable = new Set([REL.image, REL.media, REL.video, REL.audio, REL.notesSlide,
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags']);
  for (const r of relList(work.rels)) {
    if (removable.has(r.type) && !used.has(r.id)) remove(r.el);
  }
}

// ---- media -------------------------------------------------------------------------

let fileIds = new WeakMap();
let fileCounter = 0;
const fileKey = (f) => {
  if (!fileIds.has(f)) fileIds.set(f, ++fileCounter);
  return fileIds.get(f);
};

function blipFillOf(el) {
  const spPr = kid(el, NS.p, 'spPr');
  return kid(el, NS.p, 'blipFill') || (spPr && kid(spPr, NS.a, 'blipFill'));
}

/** The shape carrying the picture fill: the shape itself, or (for a group) the filled child. */
function photoTarget(shapeEl) {
  if (blipFillOf(shapeEl)) return shapeEl;
  for (const local of ['sp', 'pic']) {
    for (const el of all(shapeEl, NS.p, local)) if (blipFillOf(el)) return el;
  }
  return shapeEl;
}

/** Put a (cropped) photo into a shape's picture fill. */
async function fillImage(ctx, work, shapeEl, file) {
  shapeEl = photoTarget(shapeEl);
  const g = xfrmOf(shapeEl);
  const aspect = g.cx / g.cy;
  const longIn = Math.max(g.cx, g.cy) / IN;
  const key = `img:${fileKey(file)}:${aspect.toFixed(3)}:${Math.round(longIn * 4)}`;
  let path = ctx.pkg.mediaByKey.get(key);
  if (!path) {
    const bytes = await cropToJpeg(file, aspect, longIn);
    path = ctx.pkg.addMedia(bytes, 'jpeg', key);
  }
  const rid = work.addRel(REL.image, path);
  const blipFill = blipFillOf(shapeEl);
  if (!blipFill) throw new Error(`shape ${first(shapeEl, NS.p, 'cNvPr').getAttribute('name')} has no picture fill`);
  let blip = kid(blipFill, NS.a, 'blip');
  for (const c of Array.from(blip.children)) remove(c); // drops svgBlip / effects that point at the placeholder
  blip.setAttributeNS(NS.r, 'r:embed', rid);
  remove(kid(blipFill, NS.a, 'srcRect'));
  remove(kid(blipFill, NS.a, 'tile'));
  let stretch = kid(blipFill, NS.a, 'stretch');
  if (!stretch) {
    stretch = work.doc.createElementNS(NS.a, 'a:stretch');
    blipFill.appendChild(stretch);
  }
  for (const c of Array.from(stretch.children)) remove(c);
  stretch.appendChild(work.doc.createElementNS(NS.a, 'a:fillRect'));
}

/**
 * Replace a placeholder shape with an embedded video/audio picture, keeping its
 * shape id and name so the template's own entrance animations still apply.
 */
function placeMedia(ctx, work, shapeEl, { kind, mediaPath, posterPath, box, geometryXml }) {
  const cNvPr = first(shapeEl, NS.p, 'cNvPr');
  const id = cNvPr.getAttribute('id');
  const name = cNvPr.getAttribute('name');
  const rMedia = work.addRel(REL.media, mediaPath);
  const rLink = work.addRel(kind === 'video' ? REL.video : REL.audio, mediaPath);
  const rPoster = work.addRel(REL.image, posterPath);
  const pic = fragment(work.doc,
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>` +
    '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>' +
    `<p:nvPr><a:${kind}File r:link="${rLink}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}">` +
    `<p14:media r:embed="${rMedia}"/></p:ext></p:extLst></p:nvPr></p:nvPicPr>` +
    `<p:blipFill><a:blip r:embed="${rPoster}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
    `<p:spPr><a:xfrm><a:off x="${Math.round(box.x)}" y="${Math.round(box.y)}"/><a:ext cx="${Math.round(box.cx)}" cy="${Math.round(box.cy)}"/></a:xfrm>` +
    `${geometryXml}<a:ln><a:noFill/></a:ln></p:spPr></p:pic>`);
  shapeEl.parentNode.replaceChild(pic, shapeEl);
  return id;
}

async function videoAssets(ctx, file) {
  const key = `video:${fileKey(file)}`;
  if (ctx.cache.has(key)) return ctx.cache.get(key);
  const info = await videoInfo(file);
  // QuickTime (.mov, e.g. from an iPhone) keeps its own extension and content type,
  // exactly as PowerPoint embeds it; mp4/m4v go in as .mp4.
  const ext = extOf(file) === 'mov' ? 'mov' : 'mp4';
  const mediaPath = ctx.pkg.addMedia(await bytesOf(file), ext, key);
  const poster = info.poster || (await fallbackPoster());
  const posterPath = ctx.pkg.addMedia(poster, 'jpeg', `${key}:poster`);
  const res = { info, mediaPath, posterPath };
  ctx.cache.set(key, res);
  return res;
}

async function audioAssets(ctx, file) {
  const key = `audio:${fileKey(file)}`;
  if (ctx.cache.has(key)) return ctx.cache.get(key);
  const ext = extOf(file);
  const duration = await audioDuration(file);
  const mediaPath = ctx.pkg.addMedia(await bytesOf(file), ext, key);
  const posterPath = ctx.pkg.addMedia(ctx.speakerPng, 'png', 'speaker-icon');
  const res = { duration, mediaPath, posterPath };
  ctx.cache.set(key, res);
  return res;
}

// ---- builders ------------------------------------------------------------------------

function buildCover(ctx, w) {
  const S = ctx.S;
  const naam = w.must('!!Naam');
  setText(naam, clean(ctx.quiz.name) || ' ', S.lang);
  applyPill(naam, pillSize(naam, clean(ctx.quiz.name), 10));
  if (S.quizTitle !== 'Kerstquiz') {
    const t = w.must('!!Titel2');
    setText(t, S.quizTitle, S.lang);
    // Stay clear of the tree, which starts at x = 7.16 in.
    fitLabel(t, S.quizTitle, 7.05 * IN - xfrmOf(t).x, { resizeBox: false });
  }
}

async function buildParticipants(ctx, w) {
  const photos = ctx.quiz.participants;
  const t = w.shape('!!Titel');
  if (t) setText(t, ctx.S.participants, ctx.S.lang);
  for (let i = 1; i <= LIMITS.maxPhotos; i++) {
    const s = w.shape(`!!Foto${i}`);
    if (!s) continue;
    await fillImage(ctx, w, s, photos[(i - 1) % photos.length]);
    ctx.progress();
  }
}

function buildRound(ctx, w, item) {
  const S = ctx.S;
  const t1 = w.must('!!Titel1');
  const t2 = w.must('!!Titel2');
  const nr = w.must('!!nummer');
  const top = item.answers ? S.answers : S.quizTitle;
  setText(t1, top, S.lang);
  const bauble = w.shape('!!kerstbal');
  const baubleLeft = bauble ? xfrmOf(bauble).x : null;
  fitLabel(t1, top, 6 * IN, { maxRightEmu: baubleLeft });
  setText(t2, S.round, S.lang);
  fitLabel(t2, S.round, 4.2 * IN);
  const num = String(item.n);
  setText(nr, num, S.lang);
  fitLabel(nr, num, 1.45 * IN); // must stay inside the bauble
}

/** Shared title planning, so a question and its answer slide get the same title. */
function titleGeo(work, kind) {
  const cfg = TITLE_LAYOUT[kind];
  const t = work.must('!!Titel2');
  const g = xfrmOf(t);
  const geo = {
    x: g.x, y: g.y, cx: g.cx, cy: g.cy, ins: insets(t), style: textStyle(t),
    maxRightEmu: cfg.maxRight * IN, floorEmu: cfg.floor * IN, belowTop: null, belowBottom: null,
  };
  const below = cfg.below.map((n) => work.shape(n)).filter(Boolean).map(xfrmOf);
  if (below.length) {
    geo.belowTop = Math.min(...below.map((b) => b.y));
    geo.belowBottom = Math.max(...below.map((b) => b.y + b.cy));
  }
  return geo;
}

function applyQuestionTitle(ctx, w, item, plan) {
  const S = ctx.S;
  setText(w.must('!!Titel1'), `${S.question} ${item.n}`, S.lang);
  const t = w.must('!!Titel2');
  setText(t, cleanQuestion(item.q.question), S.lang);
  applyTitle(t, plan);
  if (plan.shift) {
    for (const n of TITLE_LAYOUT[w.kind].below) {
      const s = w.shape(n);
      if (s) moveBy(s, plan.shift);
    }
  }
}

function applyOptions(ctx, w, q, isAnswer) {
  const opts = q.options.map(clean);
  const n = opts.length;
  if (isAnswer) {
    const k = Math.min(Math.max(0, q.correct | 0), n - 1) + 1;
    if (k !== 1) {
      swapTargets(w, w.idOf(w.must('!!Letter1')), w.idOf(w.must(`!!Letter${k}`)));
      swapTargets(w, w.idOf(w.must('!!Antwoord1')), w.idOf(w.must(`!!Antwoord${k}`)));
    }
  }
  // One text size for all options on a slide, so the pills look like a set.
  let size = Infinity;
  for (let i = 1; i <= n; i++) {
    const s = w.must(`!!Antwoord${i}`);
    setText(s, opts[i - 1], ctx.S.lang);
    size = Math.min(size, pillSize(s, opts[i - 1]));
  }
  for (let i = 1; i <= n; i++) applyPill(w.must(`!!Antwoord${i}`), size);
  for (let i = n + 1; i <= 4; i++) {
    w.removeShape(`!!Antwoord${i}`);
    w.removeShape(`!!Letter${i}`);
  }
}

function applyAnswerPill(ctx, w, q) {
  const s = w.must('!!juiste antwoord');
  const txt = clean(q.answer);
  setText(s, txt, ctx.S.lang);
  applyPill(s, pillSize(s, txt));
}

async function applyImages(ctx, w, q) {
  const files = q.images.filter(Boolean);
  const a1 = w.must('!!Afbeelding1');
  if (files.length === 1) {
    // One image: let it span both frames.
    const a2 = w.must('!!Afbeelding2');
    const g1 = xfrmOf(a1);
    const g2 = xfrmOf(a2);
    g1.cx = g2.x + g2.cx - g1.x;
    w.removeShape('!!Afbeelding2');
    await fillImage(ctx, w, a1, files[0]);
  } else {
    await fillImage(ctx, w, a1, files[0]);
    await fillImage(ctx, w, w.must('!!Afbeelding2'), files[1]);
  }
}

async function applyVideo(ctx, w, q) {
  const sp = w.must('!!video');
  w.removeShape('Rechthoek 1'); // the red "video" label in the template
  const { info, mediaPath, posterPath } = await videoAssets(ctx, q.video);
  const g = xfrmOf(sp);
  // Fit the video inside the frame without distorting it.
  const aspect = info.width / info.height;
  let cx = g.cx;
  let cy = g.cx / aspect;
  if (cy > g.cy) {
    cy = g.cy;
    cx = g.cy * aspect;
  }
  const box = { x: g.x + (g.cx - cx) / 2, y: g.y + (g.cy - cy) / 2, cx, cy };
  const prst = first(sp, NS.a, 'prstGeom');
  const geometryXml = prst ? new XMLSerializer().serializeToString(prst) : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  const id = placeMedia(ctx, w, sp, { kind: 'video', mediaPath, posterPath, box, geometryXml });
  addMediaTiming(w, id, 'video');
}

async function applyAudio(ctx, w, q) {
  const icon = w.must('!!geluid');
  const { duration, mediaPath, posterPath } = await audioAssets(ctx, q.audio);
  const g = xfrmOf(icon);
  const box = { x: g.x, y: g.y, cx: g.cx, cy: g.cy };
  const id = placeMedia(ctx, w, icon, {
    kind: 'audio', mediaPath, posterPath, box, geometryXml: '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>',
  });
  addMediaTiming(w, id, 'audio', duration);
}

async function buildQuestion(ctx, w, item, plan) {
  const { q } = item;
  const isAnswer = item.kind.endsWith('_a');
  applyQuestionTitle(ctx, w, item, plan);
  const t = q.type;
  if (t === 'mc' || t === 'mc_img' || t === 'audio') applyOptions(ctx, w, q, isAnswer);
  if ((t === 'open' || t === 'open_img' || t === 'video') && isAnswer) applyAnswerPill(ctx, w, q);
  if (t === 'mc_img') await fillImage(ctx, w, w.must('!!beeld'), q.image);
  if (t === 'open_img') await applyImages(ctx, w, q);
  if (t === 'video') await applyVideo(ctx, w, q);
  if (t === 'audio') await applyAudio(ctx, w, q);
}

function buildPause(ctx, w) {
  const t = w.must('!!Titel');
  setText(t, ctx.S.pause, ctx.S.lang);
  applyPill(t, pillSize(t, ctx.S.pause, 28));
}

function buildEnd(ctx, w) {
  const t = w.must('!!einde');
  setText(t, ctx.S.end, ctx.S.lang);
  fitLabel(t, ctx.S.end, 11 * IN);
}

// ---- plan ------------------------------------------------------------------------------

export function planSlides(quiz) {
  const items = [{ kind: 'cover', section: 'start' }];
  if (quiz.participants.length) items.push({ kind: 'participants', section: 'start' });
  quiz.rounds.forEach((round, ri) => {
    const sec = `round:${ri + 1}`;
    items.push({ kind: 'round', n: ri + 1, section: sec });
    round.questions.forEach((q, qi) => {
      items.push({ kind: q.type, q, n: qi + 1, section: sec });
      if (quiz.answerMode !== 'round') items.push({ kind: `${q.type}_a`, q, n: qi + 1, section: sec });
    });
    if (quiz.answerMode === 'round' && round.questions.length) {
      items.push({ kind: 'round', n: ri + 1, answers: true, section: sec });
      round.questions.forEach((q, qi) => items.push({ kind: `${q.type}_a`, q, n: qi + 1, section: sec }));
    }
    if (round.pauseAfter) items.push({ kind: 'pause', section: sec });
  });
  items.push({ kind: 'end', section: 'end' }, { kind: 'credits', section: 'end' });
  return items;
}

// ---- main ------------------------------------------------------------------------------

/**
 * quiz: { lang, name, answerMode: 'question'|'round', participants: File[],
 *         rounds: [{ pauseAfter, questions: [{ type, question, options[], correct,
 *                    answer, images[], image, video, audio }] }] }
 * env:  { templateBytes, metrics, speakerPng, onProgress(fraction, stepKey) }
 * Returns a Blob (.ppsx: opens straight into the slideshow; still editable from PowerPoint).
 */
export async function buildDeck(quiz, env) {
  fileIds = new WeakMap();
  fileCounter = 0;
  setMetrics(env.metrics);
  const report = env.onProgress || (() => {});
  report(0.02, 'template');

  const pkg = await Package.load(env.templateBytes);
  const pres = await pkg.xml('ppt/presentation.xml');
  const presRels = await pkg.rels('ppt/presentation.xml');
  const relById = new Map(relList(presRels).map((r) => [r.id, r]));

  // Template slides by section name.
  const sldIds = all(pres, NS.p, 'sldId');
  const pathBySldId = new Map(sldIds.map((s) => {
    const r = relById.get(s.getAttributeNS(NS.r, 'id'));
    return [s.getAttribute('id'), resolveTarget('ppt', r.target)];
  }));
  const sectionLst = first(pres, NS.p14, 'sectionLst');
  if (!sectionLst) throw new Error('template has no sections');
  const tpl = {};
  for (const sec of all(sectionLst, NS.p14, 'section')) {
    const firstId = first(sec, NS.p14, 'sldId');
    if (!firstId) continue;
    const path = pathBySldId.get(firstId.getAttribute('id'));
    // Parsed once; every slide of this kind is a clone (see SlideWork).
    tpl[sec.getAttribute('name').trim().toLowerCase()] = {
      path,
      doc: parseXml(await pkg.text(path)),
      rels: parseXml(pkg.has(relsPathOf(path)) ? await pkg.text(relsPathOf(path)) : '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'),
    };
  }
  for (const [kind, name] of Object.entries(SECTION)) {
    if (!tpl[name]) throw new Error(`template section "${name}" (${kind}) not found`);
  }

  const S = SLIDE_TEXT[quiz.lang] || SLIDE_TEXT.nl;
  const items = planSlides(quiz);
  const mediaSteps = Math.max(1, items.length + (quiz.participants.length ? 21 : 0));
  let done = 0;
  const ctx = {
    pkg, quiz, S, cache: new Map(), speakerPng: env.speakerPng,
    progress: () => report(0.05 + 0.8 * Math.min(1, ++done / mediaSteps), 'media'),
  };

  // Title plans: computed against both the question and the answer template,
  // the smaller size wins so both slides show the question identically.
  // The title geometry depends only on the template slide, so it is measured once per kind.
  const geoCache = new Map();
  const geoFor = (k) => {
    if (!geoCache.has(k)) geoCache.set(k, titleGeo(new SlideWork(k, tpl[SECTION[k]].doc, tpl[SECTION[k]].rels), k));
    return geoCache.get(k);
  };
  const titlePlans = new Map();
  const planFor = (q) => {
    if (titlePlans.has(q)) return titlePlans.get(q);
    const text = cleanQuestion(q.question);
    const kinds = [q.type, `${q.type}_a`];
    const size = Math.min(...kinds.map((k) => planTitle(text, geoFor(k)).size));
    const res = {};
    for (const k of kinds) {
      const geo = geoFor(k);
      res[k] = planTitle(text, { ...geo, style: { ...geo.style, sizePt: size } });
    }
    titlePlans.set(q, res);
    return res;
  };

  // Remove the template's own slides first, so each generated slide can be written
  // to its final place as soon as it is built (and its DOM released right away).
  const sldIdLst = first(pres, NS.p, 'sldIdLst');
  for (const s of sldIds) {
    const rid = s.getAttributeNS(NS.r, 'id');
    pkg.removePart(pathBySldId.get(s.getAttribute('id')));
    const r = relById.get(rid);
    if (r) remove(r.el);
    remove(s);
  }

  report(0.05, 'slides');
  const newIds = [];
  for (const [i, item] of items.entries()) {
    const t = tpl[SECTION[item.kind]];
    const w = new SlideWork(item.kind, t.doc, t.rels);
    switch (item.kind) {
      case 'cover': buildCover(ctx, w); break;
      case 'participants': await buildParticipants(ctx, w); break;
      case 'round': buildRound(ctx, w, item); break;
      case 'pause': buildPause(ctx, w); break;
      case 'end': buildEnd(ctx, w); break;
      case 'credits': break;
      default: await buildQuestion(ctx, w, item, planFor(item.q)[item.kind]);
    }
    pruneTiming(w);
    freshIdentity(w);
    dropUnusedRels(w);
    // Write the slide now: part + rels + content type + relationship + sldId. Only the
    // serialized bytes stay in memory, not the ~9000-element DOM.
    const path = `ppt/slides/slide${i + 1}.xml`;
    pkg.writeXml(path, w.doc);
    pkg.writeXml(relsPathOf(path), w.rels);
    pkg.addOverride(`/${path}`, CT_SLIDE);
    const rid = addRel(presRels, REL.slide, `slides/slide${i + 1}.xml`);
    const el = pres.createElementNS(NS.p, 'p:sldId');
    const id = 256 + i;
    el.setAttribute('id', String(id));
    el.setAttributeNS(NS.r, 'r:id', rid);
    sldIdLst.appendChild(el);
    newIds.push(id);
    ctx.progress();
    // Let the page breathe (progress bar, garbage collection) on long quizzes.
    if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  report(0.86, 'zip');

  // Sections: Start, Ronde 1..n, Einde.
  for (const c of Array.from(sectionLst.children)) remove(c);
  const sectionName = (key) => {
    if (key === 'start') return S.sectionStart;
    if (key === 'end') return S.sectionEnd;
    return `${S.round} ${key.split(':')[1]}`;
  };
  let current = null;
  items.forEach((item, i) => {
    if (!current || current.key !== item.section) {
      const sec = pres.createElementNS(NS.p14, 'p14:section');
      sec.setAttribute('name', sectionName(item.section));
      sec.setAttribute('id', guid());
      const lst = pres.createElementNS(NS.p14, 'p14:sldIdLst');
      sec.appendChild(lst);
      sectionLst.appendChild(sec);
      current = { key: item.section, lst };
    }
    const sid = pres.createElementNS(NS.p14, 'p14:sldId');
    sid.setAttribute('id', String(newIds[i]));
    current.lst.appendChild(sid);
  });

  pkg.writeXml('ppt/presentation.xml', pres);
  pkg.writeXml(relsPathOf('ppt/presentation.xml'), presRels);
  await pkg.sweepOrphanMedia();
  // Deliver as a PowerPoint Show (.ppsx). The package is identical to a .pptx
  // except for the content type of the main part.
  pkg.addOverride('/ppt/presentation.xml', CT_SLIDESHOW_MAIN);
  pkg.flushContentTypes();

  const blob = await pkg.zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 },
      mimeType: MIME_PPSX },
    (meta) => report(0.86 + 0.14 * (meta.percent / 100), 'zip'),
  );
  report(1, 'zip');
  return blob;
}
