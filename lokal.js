// Ersatz für den Server: Songs und Noten liegen nur im Speicher dieses Geräts (IndexedDB).
import { programmCode } from './programm.js';

let dbPromise;
function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const open = indexedDB.open('notenpult', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('meta');
      open.result.createObjectStore('dateien');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function tx(store, mode, run) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const request = run(t.objectStore(store));
    t.oncomplete = () => resolve(request?.result);
    t.onerror = t.onabort = () => reject(new Error(
      t.error?.name === 'QuotaExceededError' ? 'Der Speicher des Handys ist voll.' : 'Speichern fehlgeschlagen.'));
  });
}

let state;
async function loadState() {
  state ||= (await tx('meta', 'readonly', (s) => s.get('stand'))) || { songs: [] };
  return state;
}
const saveState = () => tx('meta', 'readwrite', (s) => s.put(state, 'stand'));

let catalogPromise;
export function catalog() {
  catalogPromise ||= fetch('buch.json')
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .catch(() => { catalogPromise = null; return { title: 'Unser Liederbuch', songs: [] }; });
  return catalogPromise;
}

const key = (title) => title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
const PUBLIC_RIGHTS = ['gemeinfrei', 'eigen', 'lizenziert'];

async function create(title) {
  const entry = (await catalog()).songs.find((s) => key(s.title) === key(title));
  const song = {
    id: newId(),
    n: entry?.n ?? null, // Nummer im veröffentlichten Liederbuch
    title: entry?.title || title.trim() || 'Neuer Song',
    author: entry?.author || '',
    lyrics: entry?.text || '',
    link: entry?.link || '',
    rights: entry?.text ? 'gemeinfrei' : 'geschuetzt',
    active: true,
    speed: 20,
    zoom: 100,
    files: [],
  };
  state.songs.push(song);
  state.songs.sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
  return song;
}

const isPdf = (head) => head.startsWith('%PDF-');
async function fileType(blob) {
  const b = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  if (isPdf(String.fromCharCode(...b))) return 'pdf';
  if (b[0] === 0x89 && b[1] === 0x50) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  return null;
}

export async function fileUrl(file) {
  const blob = await tx('dateien', 'readonly', (s) => s.get(file));
  if (!blob) throw new Error('Datei fehlt auf diesem Gerät.');
  return URL.createObjectURL(blob);
}

export async function api(method, url, body) {
  await loadState();
  const [path, query] = url.split('?');
  const [, , what, id, sub, file] = path.split('/');
  const song = id && state.songs.find((s) => s.id === id);

  if (what === 'songs' && !id) {
    if (method === 'GET') return { songs: structuredClone(state.songs) };
    const created = await create(body.title);
    await saveState();
    return structuredClone(created);
  }
  if (what === 'order') {
    const pos = new Map(body.ids.map((x, i) => [x, i]));
    state.songs.sort((a, b) => pos.get(a.id) - pos.get(b.id));
    await saveState();
    return {};
  }
  if (!song) throw new Error('Song nicht gefunden.');

  if (sub === 'files' && method === 'POST') {
    const type = await fileType(body);
    if (!type) throw new Error('Nur PDF, JPG oder PNG.');
    const name = `${newId()}.${type}`;
    const mime = type === 'pdf' ? 'application/pdf' : type === 'png' ? 'image/png' : 'image/jpeg';
    const data = new Blob([await body.arrayBuffer()], { type: mime });
    await tx('dateien', 'readwrite', (s) => s.put(data, name));
    song.files.push({ file: name, name: new URLSearchParams(query).get('name') || name });
  } else if (sub === 'files' && method === 'DELETE') {
    await tx('dateien', 'readwrite', (s) => s.delete(file));
    song.files = song.files.filter((f) => f.file !== file);
  } else if (method === 'PATCH') {
    if ('link' in body && body.link && !/^https?:\/\//i.test(body.link)) body.link = '';
    Object.assign(song, body);
  } else if (method === 'DELETE') {
    for (const f of song.files) await tx('dateien', 'readwrite', (s) => s.delete(f.file));
    state.songs = state.songs.filter((s) => s !== song);
  }
  await saveState();
  return structuredClone(song);
}

// Adresse für den QR-Code: das Liederbuch, beschränkt auf die angehakten Songs.
export async function bookUrl() {
  await loadState();
  const all = (await catalog()).songs;
  const chosen = state.songs.filter((s) => s.active && s.n !== null).map((s) => s.n);
  const base = new URL('lesen.html', location.href);
  base.hash = chosen.length && chosen.length < all.length ? 'p=' + programmCode(chosen) : '';
  return { url: base.href, count: chosen.length || all.length };
}

// Neue buch.json zum Hochladen, wenn auf dem Handy Texte oder Links geändert wurden.
export async function exportBook() {
  await loadState();
  const book = structuredClone(await catalog());
  let next = Math.max(-1, ...book.songs.map((s) => s.n)) + 1;
  for (const s of state.songs) {
    if (s.n === null && !s.lyrics.trim() && !s.link) continue;
    const entry = {
      n: s.n ?? next++,
      title: s.title,
      author: s.author,
      text: PUBLIC_RIGHTS.includes(s.rights) ? s.lyrics : '',
      link: s.link,
    };
    const i = book.songs.findIndex((b) => b.n === entry.n);
    if (i >= 0) book.songs[i] = entry;
    else book.songs.push(entry);
    s.n = entry.n;
  }
  await saveState();
  return JSON.stringify(book, null, 1);
}
