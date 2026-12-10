// Saves your progress in this browser (IndexedDB), so reloading the page picks
// up where you left off. Everything saved is read once when the site starts;
// after that, load() answers instantly and save() writes in the background.
// Nothing leaves your computer.
const DB_NAME = 'llm-from-scratch';
const STORE = 'progress';
const cache = new Map();
let db = null;

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function openAndRead() {
  const opening = indexedDB.open(DB_NAME, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const database = await done(opening);
  const store = database.transaction(STORE).objectStore(STORE);
  const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
  keys.forEach((key, i) => cache.set(key, values[i]));
  return database;
}

// Every module that imports this one waits for it, so saved progress is there
// before the first chapter is drawn. Without IndexedDB (or if it hangs), the
// site still works: it just won't remember anything.
try {
  db = await Promise.race([
    openAndRead(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('IndexedDB did not answer')), 3000)),
  ]);
} catch (err) {
  console.warn('Progress will not be saved in this browser:', err);
}

export function load(key) {
  return cache.get(key);
}

export function save(key, value) {
  cache.set(key, value);
  write((store) => store.put(value, key), key);
}

export function forget(key) {
  cache.delete(key);
  write((store) => store.delete(key), key);
}

// Forget everything, for "Start fresh". Nothing is saved after this, so a save
// still on its way (say, from training) can't bring old progress back.
export async function clearAll() {
  cache.clear();
  const database = db;
  db = null;
  if (!database) return;
  const tx = database.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).clear();
  await new Promise((resolve) => {
    tx.oncomplete = resolve;
    tx.onerror = resolve;
    tx.onabort = resolve;
  });
}

function write(action, key) {
  if (!db) return;
  try {
    const request = action(db.transaction(STORE, 'readwrite').objectStore(STORE));
    request.onerror = (e) => {
      e.preventDefault();
      console.warn(`Could not save "${key}":`, request.error);
    };
  } catch (err) {
    console.warn(`Could not save "${key}":`, err);
  }
}
