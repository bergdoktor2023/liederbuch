// Hält die Songs im Handy auf dem Stand des Drive-Ordners (nur lesend).
import { CLIENT_ID, FOLDER_ID } from './drive-config.js';
import { api } from './lokal.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const FILES = 'https://www.googleapis.com/drive/v3/files';

export const configured = !!CLIENT_ID;

function token() {
  try {
    const t = JSON.parse(localStorage.getItem('drive.token'));
    return t && t.until > Date.now() + 60000 ? t.value : null;
  } catch {
    return null;
  }
}
export const signedIn = () => !!token();

// Zur Google-Anmeldung wechseln; Google schickt danach mit einem Zugang für eine Stunde zurück.
export function signIn() {
  const state = crypto.randomUUID();
  localStorage.setItem('drive.state', state);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: new URL('./', location.href).href,
    response_type: 'token',
    scope: SCOPE,
    state,
  });
}

// Liest den Zugang aus der Rücksprung-Adresse. Gibt true zurück, wenn gerade angemeldet wurde.
export function takeToken() {
  if (!/[#&](access_token|error)=/.test(location.hash)) return false;
  const p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  const expected = localStorage.getItem('drive.state');
  localStorage.removeItem('drive.state');
  if (!p.get('access_token') || !expected || p.get('state') !== expected) return false;
  localStorage.setItem('drive.token', JSON.stringify({
    value: p.get('access_token'),
    until: Date.now() + Number(p.get('expires_in') || 3600) * 1000,
  }));
  return true;
}

async function google(url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token()}` } });
  if (res.status === 401) {
    localStorage.removeItem('drive.token');
    throw new Error('Anmeldung abgelaufen. Bitte noch einmal auf „Aus Drive laden“ tippen.');
  }
  if (!res.ok) throw new Error(`Drive antwortet mit Fehler ${res.status}.`);
  return res;
}

async function listFolder() {
  const found = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({
      q: `'${FOLDER_ID}' in parents and trashed = false`,
      fields: 'nextPageToken, files(id, name, mimeType, md5Checksum)',
      pageSize: '1000',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      ...(pageToken && { pageToken }),
    });
    const data = await (await google(`${FILES}?${query}`)).json();
    found.push(...data.files);
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return found.filter((f) => /^(application\/pdf|image\/(png|jpeg))$/.test(f.mimeType));
}

const songs = async () => (await api('GET', '/api/songs')).songs;

export async function sync(progress) {
  progress('Sehe im Drive-Ordner nach …');
  const remote = await listFolder();
  // Ein leerer Ordner heißt meist: falsches Konto. Dann lieber nichts löschen.
  if (!remote.length) throw new Error('Im Ordner ist nichts zu sehen. Mit dem richtigen Google-Konto angemeldet?');

  const local = await songs();
  const todo = [];
  for (const f of remote) {
    const song = local.find((s) => s.drive?.id === f.id);
    if (song && song.drive.md5 === f.md5Checksum && song.files.some((x) => x.file === song.drive.file)) continue;
    // Schon von Hand hinzugefügt? Dann nur verknüpfen statt neu zu laden.
    const manual = !song && local.find((s) => !s.drive && s.files.some((x) => x.name === f.name));
    if (manual) {
      const file = manual.files.find((x) => x.name === f.name).file;
      await api('PATCH', `/api/songs/${manual.id}`, { drive: { id: f.id, md5: f.md5Checksum, file } });
      continue;
    }
    todo.push({ f, song });
  }

  for (let [i, { f, song }] of todo.entries()) {
    progress(`Lade ${i + 1} von ${todo.length}: ${f.name}`);
    const blob = await (await google(`${FILES}/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`)).blob();
    song ||= await api('POST', '/api/songs', { title: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ') });
    const old = song.drive?.file;
    const updated = await api('POST', `/api/songs/${song.id}/files?name=${encodeURIComponent(f.name)}`, blob);
    const file = updated.files.at(-1).file;
    if (old) await api('DELETE', `/api/songs/${song.id}/files/${old}`);
    await api('PATCH', `/api/songs/${song.id}`, { drive: { id: f.id, md5: f.md5Checksum, file } });
  }

  // Was im Ordner nicht mehr liegt, verschwindet auch hier.
  const ids = new Set(remote.map((f) => f.id));
  let removed = 0;
  for (const song of (await songs()).filter((s) => s.drive && !ids.has(s.drive.id))) {
    const updated = await api('DELETE', `/api/songs/${song.id}/files/${song.drive.file}`);
    if (!updated.files.length) await api('DELETE', `/api/songs/${song.id}`);
    removed++;
  }
  return todo.length || removed ? `${todo.length} geladen, ${removed} entfernt.` : 'Alles auf dem neuesten Stand.';
}
