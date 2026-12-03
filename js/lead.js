// Email confirmation before the download. The only data that leaves the browser is
// name, email, consent and language (never quiz content). The endpoint mails a link
// <site>?verify=<token>; opening it in this browser confirms the address, and the
// quiz (autosaved here by draft.js) is built right away.
//
// Endpoint contract: POST, form-encoded fields (a "simple" request: no CORS preflight,
// and Make.com webhooks parse it into fields); the reply is JSON and must carry
// Access-Control-Allow-Origin.
//   action=request, name, email, consent (true|false), lang (nl|en), page
//       -> { "ok": true } | { "ok": false, "error": "..." }
//   action=verify, token
//       -> { "ok": true, "email": "..." } | { "ok": false, "error": "..." }
//   error: invalid | expired | rate | send
// `page` is only used by the local stand-in; the real endpoint links to its own fixed
// site URL (Workflow/HOSTING.md), so it cannot be made to mail other links.

export const CONFIG = {
  // The Make.com webhook URL (Workflow/HOSTING.md, part 2).
  // null: on localhost the stand-in /mock-lead of serve.py and the test runner is used;
  // anywhere else the gate shows an error, so a deploy without endpoint cannot be skipped.
  leadEndpoint: null,
};

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const endpoint = () => CONFIG.leadEndpoint || (LOCAL ? '/mock-lead' : null);

const DAY = 86400000;
const PENDING_DAYS = 7; // same lifetime as the token in the mail

async function call(body) {
  const url = endpoint();
  if (!url) {
    console.error('lead.js: CONFIG.leadEndpoint is not set');
    return { ok: false, error: 'send' };
  }
  let res;
  try {
    res = await fetch(url, { method: 'POST', body: new URLSearchParams(body) });
  } catch (e) {
    console.warn('lead endpoint unreachable', e);
    return { ok: false, error: 'network' };
  }
  try {
    // A scenario that failed half-way answers with plain text ("Accepted") or an error page.
    const data = JSON.parse(await res.text());
    return data && typeof data.ok === 'boolean' ? data : { ok: false, error: 'send' };
  } catch (e) {
    console.warn('lead endpoint gave no usable answer', res.status, e);
    return { ok: false, error: 'send' };
  }
}

/** Ask the endpoint to mail a confirmation link. */
export function requestLink({ name, email, consent }, lang) {
  return call({ action: 'request', name, email, consent: consent ? 'true' : 'false', lang, page: location.origin + location.pathname });
}

/** Check the token from a mailed link. */
export function verifyToken(token) {
  return call({ action: 'verify', token });
}

// ---- remembered in this browser --------------------------------------------------------

const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
};
const write = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable: the gate simply asks again next time */ }
};

/** A confirmed address on this device skips the gate for later downloads. */
export const isVerified = () => !!(read('kq-verified') || {}).email;
export const rememberVerified = (email) => write('kq-verified', { email, at: Date.now() });

/** The address a link was sent to, so a reopened gate shows "check your inbox". */
export function pendingLead() {
  const p = read('kq-pending');
  return p && p.email && Date.now() - (p.at || 0) < PENDING_DAYS * DAY ? p : null;
}
export const setPending = (lead) => write('kq-pending', { name: lead.name, email: lead.email, consent: !!lead.consent, at: Date.now() });
export const clearPending = () => write('kq-pending', null);

// ---- other tabs ------------------------------------------------------------------------
// The link usually opens in a new tab while the first tab still shows "check your inbox".
// The new tab announces the confirmation; a waiting tab answers "claimed" and builds,
// so the quiz is not built twice.

export const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kq-verify') : null;

/** Announce a confirmation; resolves true if a waiting tab takes over the build. */
export function announceVerified(email) {
  if (!channel) return Promise.resolve(false);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const finish = (v) => { channel.removeEventListener('message', onMessage); clearTimeout(timer); resolve(v); };
    const onMessage = (e) => { if (e.data && e.data.type === 'claimed' && e.data.id === id) finish(true); };
    const timer = setTimeout(() => finish(false), 700);
    channel.addEventListener('message', onMessage);
    channel.postMessage({ type: 'verified', id, email });
  });
}
