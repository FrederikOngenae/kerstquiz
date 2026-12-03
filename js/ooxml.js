// OOXML package helpers: XML parsing, relationships, content types, media parts.
// Rules (see "PPTX Package Structure"): never hardcode an rId -- always max+1;
// a new part is always file + content type + relationship, written together.

export const NS = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  p14: 'http://schemas.microsoft.com/office/powerpoint/2010/main',
  a16: 'http://schemas.microsoft.com/office/drawing/2014/main',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
};

const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL = {
  slide: `${OD}/slide`,
  image: `${OD}/image`,
  video: `${OD}/video`,
  audio: `${OD}/audio`,
  media: 'http://schemas.microsoft.com/office/2007/relationships/media',
  notesSlide: `${OD}/notesSlide`,
};

export const CT_SLIDE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
// Main part of a PowerPoint Show (.ppsx); a .pptx uses presentation.main+xml instead.
export const CT_SLIDESHOW_MAIN = 'application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml';
export const MIME_PPSX = 'application/vnd.openxmlformats-officedocument.presentationml.slideshow';

const MEDIA_TYPES = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  mp4: 'video/mp4',
  mov: 'video/quicktime', // as PowerPoint itself writes an inserted .mov
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

const utf8 = new TextEncoder();

const XML_DECL ='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export function parseXml(str) {
  const doc = new DOMParser().parseFromString(str, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(`XML parse error: ${err.textContent.slice(0, 200)}`);
  return doc;
}

export function serializeXml(doc) {
  return XML_DECL + new XMLSerializer().serializeToString(doc.documentElement);
}

/** All descendants with namespace + local name. */
export function all(el, ns, local) {
  return Array.from(el.getElementsByTagNameNS(ns, local));
}

export function first(el, ns, local) {
  return el.getElementsByTagNameNS(ns, local)[0] || null;
}

/** Direct children only. */
export function kids(el, ns, local) {
  return Array.from(el.children).filter((c) => c.namespaceURI === ns && (!local || c.localName === local));
}

export function kid(el, ns, local) {
  return kids(el, ns, local)[0] || null;
}

export function remove(el) {
  if (el && el.parentNode) el.parentNode.removeChild(el);
}

/**
 * Parse an XML fragment in the context of `doc` and return the imported root element.
 * The fragment may use the p:, a:, r:, p14: prefixes freely.
 */
export function fragment(doc, xml) {
  const wrapped =
    `<w xmlns:p="${NS.p}" xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p14="${NS.p14}">${xml}</w>`;
  const frag = parseXml(wrapped);
  return doc.importNode(frag.documentElement.firstElementChild, true);
}

export function guid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}}`;
}

export function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

/** Directory of a part path: "ppt/slides/slide1.xml" -> "ppt/slides". */
export function dirOf(path) {
  return path.slice(0, path.lastIndexOf('/'));
}

export function relsPathOf(partPath) {
  const i = partPath.lastIndexOf('/');
  return `${partPath.slice(0, i)}/_rels/${partPath.slice(i + 1)}.rels`;
}

/** Resolve a relationship target relative to the source part's directory. */
export function resolveTarget(baseDir, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = baseDir ? baseDir.split('/') : [];
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

/** Relative path from a directory to a part: ("ppt/slides", "ppt/media/x.png") -> "../media/x.png". */
export function relativeTarget(fromDir, toPath) {
  const from = fromDir.split('/');
  const to = toPath.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/');
}

// ---- relationships -------------------------------------------------------

export function emptyRels() {
  return parseXml(`<Relationships xmlns="${NS.rel}"/>`);
}

export function relList(relsDoc) {
  return Array.from(relsDoc.documentElement.children).map((el) => ({
    el,
    id: el.getAttribute('Id'),
    type: el.getAttribute('Type'),
    target: el.getAttribute('Target'),
    external: el.getAttribute('TargetMode') === 'External',
  }));
}

/** Next free rId in this rels file: max(used) + 1, never a guess. */
export function nextRid(relsDoc) {
  let max = 0;
  for (const r of relList(relsDoc)) {
    const m = /^rId(\d+)$/.exec(r.id || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `rId${max + 1}`;
}

export function addRel(relsDoc, type, target, external = false) {
  const id = nextRid(relsDoc);
  const el = relsDoc.createElementNS(NS.rel, 'Relationship');
  el.setAttribute('Id', id);
  el.setAttribute('Type', type);
  el.setAttribute('Target', target);
  if (external) el.setAttribute('TargetMode', 'External');
  relsDoc.documentElement.appendChild(el);
  return id;
}

// ---- package ---------------------------------------------------------------

export class Package {
  constructor(zip) {
    this.zip = zip;
    this.mediaByKey = new Map();
    this.mediaCounter = 0;
  }

  static async load(bytes) {
    const zip = await window.JSZip.loadAsync(bytes);
    const pkg = new Package(zip);
    pkg.contentTypes = parseXml(await zip.file('[Content_Types].xml').async('string'));
    await pkg.dropForeignParts();
    return pkg;
  }

  /**
   * Remove parts that are not part of the presentation: SharePoint library metadata
   * (customXml/*, docProps/custom.xml), Office's [trash]/*.dat (no content type) and the
   * co-authoring history (ppt/changesInfos/*, ppt/revisionInfo.xml: editors' names and
   * account ids). The SharePoint sync client adds some of them to the template file again
   * whenever it touches it, and every visitor's deck would inherit them.
   */
  async dropForeignParts() {
    const foreign = (p) => p.startsWith('[trash]/') || p.startsWith('customXml/') || p.startsWith('ppt/changesInfos/')
      || p === 'docProps/custom.xml' || p === 'ppt/revisionInfo.xml';
    const parts = Object.keys(this.zip.files).filter(foreign);
    if (!parts.length) return;
    for (const p of parts) {
      this.zip.remove(p);
      this.removeOverride(`/${p}`);
    }
    for (const rp of ['_rels/.rels', 'ppt/_rels/presentation.xml.rels']) {
      if (!this.has(rp)) continue;
      const doc = await this.xml(rp);
      const drop = [...doc.documentElement.childNodes].filter((el) => el.nodeType === 1
        && /\/(?:customXml|custom-properties|changesInfo|revisionInfo)$/.test(el.getAttribute('Type') || ''));
      drop.forEach(remove);
      if (drop.length) this.writeXml(rp, doc);
    }
  }

  has(path) {
    return !!this.zip.file(path);
  }

  async text(path) {
    const f = this.zip.file(path);
    if (!f) throw new Error(`missing part ${path}`);
    return f.async('string');
  }

  async xml(path) {
    return parseXml(await this.text(path));
  }

  async rels(partPath) {
    const p = relsPathOf(partPath);
    return this.has(p) ? this.xml(p) : emptyRels();
  }

  writeXml(path, doc) {
    // Stored as UTF-8 bytes: a JS string can take two bytes per character, and a
    // long quiz holds hundreds of 200-340 KB slides until the zip is written.
    this.zip.file(path, utf8.encode(serializeXml(doc)));
  }

  removePart(path) {
    this.zip.remove(path);
    const rp = relsPathOf(path);
    if (this.has(rp)) this.zip.remove(rp);
    this.removeOverride(`/${path}`);
  }

  // content types
  addOverride(partName, type) {
    this.removeOverride(partName);
    const el = this.contentTypes.createElementNS(NS.ct, 'Override');
    el.setAttribute('PartName', partName);
    el.setAttribute('ContentType', type);
    this.contentTypes.documentElement.appendChild(el);
  }

  removeOverride(partName) {
    for (const el of kids(this.contentTypes.documentElement, NS.ct, 'Override')) {
      if (el.getAttribute('PartName') === partName) remove(el);
    }
  }

  ensureDefault(ext, type) {
    const exists = kids(this.contentTypes.documentElement, NS.ct, 'Default').some(
      (el) => el.getAttribute('Extension').toLowerCase() === ext.toLowerCase(),
    );
    if (exists) return;
    const el = this.contentTypes.createElementNS(NS.ct, 'Default');
    el.setAttribute('Extension', ext);
    el.setAttribute('ContentType', type);
    // Defaults must precede Overrides.
    const firstOverride = kid(this.contentTypes.documentElement, NS.ct, 'Override');
    this.contentTypes.documentElement.insertBefore(el, firstOverride);
  }

  /**
   * Add a media part once per `key` and return its package path.
   * Already-compressed media (video, audio, jpeg) is stored, not deflated.
   */
  addMedia(bytes, ext, key) {
    if (key && this.mediaByKey.has(key)) return this.mediaByKey.get(key);
    ext = ext.toLowerCase();
    const type = MEDIA_TYPES[ext];
    if (!type) throw new Error(`unsupported media type .${ext}`);
    this.ensureDefault(ext, type);
    let path;
    do {
      this.mediaCounter += 1;
      path = `ppt/media/kq${this.mediaCounter}.${ext}`;
    } while (this.has(path));
    this.zip.file(path, bytes, { compression: 'STORE' });
    if (key) this.mediaByKey.set(key, path);
    return path;
  }

  /** Remove media no relationship points at any more (e.g. replaced placeholders). */
  async sweepOrphanMedia() {
    const referenced = new Set();
    const relFiles = Object.keys(this.zip.files).filter((p) => p.endsWith('.rels'));
    for (const rp of relFiles) {
      const doc = await this.xml(rp);
      // "ppt/slides/_rels/slide1.xml.rels" -> source dir "ppt/slides"
      const srcDir = rp.replace(/\/?_rels\/[^/]+$/, '');
      for (const r of relList(doc)) {
        if (!r.external) referenced.add(resolveTarget(srcDir, r.target));
      }
    }
    let removed = 0;
    for (const p of Object.keys(this.zip.files)) {
      if (p.startsWith('ppt/media/') && !this.zip.files[p].dir && !referenced.has(p)) {
        this.zip.remove(p);
        this.removeOverride(`/${p}`);
        removed++;
      }
    }
    return removed;
  }

  flushContentTypes() {
    this.writeXml('[Content_Types].xml', this.contentTypes);
  }
}
