// Autosave of the quiz in this browser (IndexedDB), including photos, video and
// audio, so a refresh or a closed tab does not lose the work. Nothing leaves the
// device. Files are written once when added (they never change) and deleted when
// no saved quiz refers to them any more; the quiz itself is one small record.

const DB_NAME = 'kerstquiz';
const DB_VERSION = 1;
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('state');
        req.result.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('indexedDB blocked'));
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

// ---- file ids ------------------------------------------------------------------------

const ids = new WeakMap();
let counter = 0;
export function fileId(file) {
  if (!ids.has(file)) ids.set(file, `f${Date.now().toString(36)}${(++counter).toString(36)}`);
  return ids.get(file);
}

const stored = new Set(); // file ids known to be in the database

/** Load the saved quiz: { snapshot, files: Map(id -> File) } or null. */
export async function loadDraft() {
  const d = await db();
  const tx = d.transaction(['state', 'files'], 'readonly');
  const snapshot = await result(tx.objectStore('state').get('quiz'));
  const keys = await result(tx.objectStore('files').getAllKeys());
  const values = await result(tx.objectStore('files').getAll());
  const files = new Map();
  keys.forEach((k, i) => {
    files.set(k, values[i]);
    ids.set(values[i], k);
    stored.add(k);
  });
  return snapshot ? { snapshot, files } : null;
}

/**
 * Save the quiz. snapshot refers to files by id; `files` lists every File it uses.
 * New files are written first (one transaction each, so a big video cannot block
 * the small record), then the record, then files nobody uses any more are removed.
 */
export async function saveDraft(snapshot, files) {
  const d = await db();
  const wanted = new Map(files.map((f) => [fileId(f), f]));
  for (const [id, f] of wanted) {
    if (stored.has(id)) continue;
    const tx = d.transaction('files', 'readwrite');
    tx.objectStore('files').put(f, id);
    await done(tx);
    stored.add(id);
  }
  const tx = d.transaction(['state', 'files'], 'readwrite');
  tx.objectStore('state').put(snapshot, 'quiz');
  for (const id of [...stored]) {
    if (!wanted.has(id)) {
      tx.objectStore('files').delete(id);
      stored.delete(id);
    }
  }
  await done(tx);
}

export async function clearDraft() {
  const d = await db();
  const tx = d.transaction(['state', 'files'], 'readwrite');
  tx.objectStore('state').clear();
  tx.objectStore('files').clear();
  await done(tx);
  stored.clear();
}
