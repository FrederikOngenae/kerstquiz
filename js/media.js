// Browser-side media processing. Nothing here leaves the user's device.

const TARGET_DPI = 220; // sharp on a projector, without shipping camera originals

export function bytesOf(blob) {
  return blob.arrayBuffer().then((b) => new Uint8Array(b));
}

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function toJpeg(c, quality) {
  const blob = c.convertToBlob
    ? await c.convertToBlob({ type: 'image/jpeg', quality })
    : await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  return bytesOf(blob);
}

/** Decode an image file, honouring EXIF orientation (phone photos). */
export async function decodeImage(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`IMAGE_DECODE:${file.name}`);
  }
}

/**
 * Crop to `aspect` (width/height) around the centre ("cover") and encode as JPEG,
 * sized for a frame `frameInches` wide on the slide.
 */
export async function cropToJpeg(file, aspect, frameLongInches, quality = 0.86) {
  const bmp = await decodeImage(file);
  let sw = bmp.width;
  let sh = bmp.height;
  let sx = 0;
  let sy = 0;
  if (sw / sh > aspect) {
    const w = sh * aspect;
    sx = (sw - w) / 2;
    sw = w;
  } else {
    const h = sw / aspect;
    sy = (sh - h) / 2;
    sh = h;
  }
  const maxLong = Math.max(600, Math.min(2400, Math.ceil(frameLongInches * TARGET_DPI)));
  const scale = Math.min(1, maxLong / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const c = canvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs get a white background in JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
  bmp.close?.();
  return toJpeg(c, quality);
}

function waitFor(el, event, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    el.addEventListener(event, () => { clearTimeout(t); resolve(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); reject(new Error('media error')); }, { once: true });
  });
}

/**
 * Video codec of an mp4/mov file: 'hevc', 'h264' or null (unknown). Reads only the
 * box headers and the 'moov' box (the index, at the start or the end of the file),
 * never the whole video. iPhones record HEVC by default; not every Windows PC can
 * play that in PowerPoint, so the form shows a tip.
 */
export async function videoCodec(file) {
  try {
    const read = async (start, len) => new Uint8Array(await file.slice(start, start + len).arrayBuffer());
    let pos = 0;
    for (let guard = 0; guard < 64 && pos + 8 <= file.size; guard++) {
      const head = await read(pos, 16);
      const dv = new DataView(head.buffer);
      let size = dv.getUint32(0);
      const type = String.fromCharCode(...head.subarray(4, 8));
      let headerLen = 8;
      if (size === 1) { size = Number(dv.getBigUint64(8)); headerLen = 16; } else if (size === 0) size = file.size - pos;
      if (size < headerLen) return null;
      if (type === 'moov') {
        const moov = await read(pos, Math.min(size, 32 * 1048576));
        const text = new TextDecoder('latin1').decode(moov); // fourcc codes are plain ASCII
        if (/hvc1|hev1/.test(text)) return 'hevc';
        if (/avc1|avc3/.test(text)) return 'h264';
        return null;
      }
      pos += size;
    }
  } catch { /* unreadable: no tip */ }
  return null;
}

/**
 * Video dimensions, duration and a poster frame (JPEG bytes).
 * If the browser cannot decode the codec, returns 16:9 with no poster;
 * the deck still embeds the file, PowerPoint may well be able to play it.
 */
export async function videoInfo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.src = url;
  try {
    await waitFor(v, 'loadedmetadata', 15000);
    const width = v.videoWidth || 16;
    const height = v.videoHeight || 9;
    const duration = Number.isFinite(v.duration) ? v.duration : null;
    let poster = null;
    try {
      v.currentTime = duration ? Math.min(1, duration / 3) : 0.5;
      await waitFor(v, 'seeked', 10000);
      const scale = Math.min(1, 1280 / Math.max(width, height));
      const c = canvas(Math.round(width * scale), Math.round(height * scale));
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      poster = await toJpeg(c, 0.85);
    } catch {
      poster = null;
    }
    return { width, height, duration, poster };
  } catch {
    return { width: 16, height: 9, duration: null, poster: null };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

export async function audioDuration(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('audio');
  a.preload = 'metadata';
  a.src = url;
  try {
    await waitFor(a, 'loadedmetadata', 10000);
    return Number.isFinite(a.duration) ? a.duration : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Plain poster used when a video frame cannot be captured: cream with a play triangle. */
export async function fallbackPoster(width = 1280, height = 720) {
  const c = canvas(width, height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0B423D';
  ctx.fillRect(0, 0, width, height);
  const r = Math.min(width, height) * 0.16;
  ctx.fillStyle = '#FC3629';
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFF6D1';
  ctx.beginPath();
  ctx.moveTo(width / 2 - r * 0.35, height / 2 - r * 0.5);
  ctx.lineTo(width / 2 + r * 0.55, height / 2);
  ctx.lineTo(width / 2 - r * 0.35, height / 2 + r * 0.5);
  ctx.closePath();
  ctx.fill();
  return toJpeg(c, 0.85);
}

export function extOf(file) {
  const m = /\.([a-z0-9]+)$/i.exec(file.name || '');
  return m ? m[1].toLowerCase() : '';
}
