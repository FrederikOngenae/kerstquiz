// Email confirmation before the download. The only data that leaves the browser is
// name, email, consent and language, plus, only if the visitor ticked the share box,
// their text questions with names masked (share.js). The endpoint mails a link
// <site>?verify=<token>; opening it in this browser confirms the address, and the
// quiz (autosaved here by draft.js) is built right away.
//
// Endpoint contract: POST, form-encoded fields (a "simple" request: no CORS preflight,
// and Make.com webhooks parse it into fields); the reply is JSON and must carry
// Access-Control-Allow-Origin.
//   action=request, name, email, consent (true|false), lang (nl|en), page
//       -> { "ok": true } | { "ok": false, "error": "..." }
//   action=verify, token [, questions, lang]
//       -> { "ok": true, "email": "..." } | { "ok": false, "error": "..." }
//       questions (only with the visitor's opt-in): JSON array of masked text questions,
//       [{ "type": "mc"|"open", "q", "options"?, "correct"? (A-D), "answer"?, "masked" }],
//       at most 50 and 30,000 characters. Storing them never changes the answer.
//   error: invalid | expired | rate | send
// `page` is only used by the local stand-in; the real endpoint links to its own fixed
// site URL (Workflow/HOSTING.md), so it cannot be made to mail other links.

export const CONFIG = {
  // The Make.com webhook URL (Workflow/HOSTING.md, part 2). On localhost it is never used:
  // there the stand-in /mock-lead of serve.py and the test runner answers, so local tests
  // never send real mail. null on a real host: the gate shows an error.
  leadEndpoint: 'https://hook.eu2.make.com/punvvqq8viiypdsoxd7ba1qg1ou18lwx',
};

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const endpoint = () => (LOCAL ? '/mock-lead' : CONFIG.leadEndpoint);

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
export function verifyToken(token, questions = '', lang = '') {
  return call(questions ? { action: 'verify', token, questions, lang } : { action: 'verify', token });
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
export const setPending = (lead) => write('kq-pending', {
  name: lead.name, email: lead.email, consent: !!lead.consent, shareQuestions: !!lead.shareQuestions, at: Date.now(),
});
export const clearPending = () => write('kq-pending', null);
/** The share box was (un)ticked: a link that is already in the mailbox follows the new choice. */
export function updatePendingShare(shareQuestions) {
  const p = read('kq-pending');
  if (p) write('kq-pending', { ...p, shareQuestions: !!shareQuestions });
}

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
