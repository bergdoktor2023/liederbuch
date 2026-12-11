// Handy-Version: Songliste, Bearbeiten, Noten-Ansicht mit Autoscroll, QR-Code.
import { api, fileUrl, bookUrl, exportBook, catalog } from './lokal.js';
import qrcode from './qrcode.mjs';
import * as drive from './drive.js';
const view = document.getElementById('view');
let songs = [];
let cleanup = null;
let driveMessage = '';
let syncing = null;
let syncDue = false;

// Läuft höchstens einmal gleichzeitig; die Liste zeigt den Fortschritt.
function syncDrive() {
  const report = (text) => {
    driveMessage = text;
    const line = document.getElementById('driveStatus');
    if (line) line.textContent = text;
  };
  syncing ||= drive.sync(report)
    .then(report, (err) => report(err.message))
    .finally(() => {
      syncing = null;
      if (!location.hash || location.hash === '#') route();
    });
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== false));
  return node;
}

async function load() {
  songs = (await api('GET', '/api/songs')).songs;
}

function show(...nodes) {
  view.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}

/* ---------- Songliste ---------- */

function showList() {
  const search = el('input', { type: 'search', placeholder: 'Song suchen …', oninput: () => renderRows() });
  const rows = el('ul', { className: 'songs' });

  function renderRows() {
    const q = search.value.toLowerCase();
    const found = songs.filter((s) => s.title.toLowerCase().includes(q));
    rows.replaceChildren(...found.map((s) => {
      const i = songs.indexOf(s);
      return el('li', { className: s.active ? '' : 'off' },
        el('input', {
          type: 'checkbox', checked: s.active, title: 'Im Programm', 'aria-label': `${s.title} im Programm`,
          onchange: async (e) => {
            Object.assign(s, await api('PATCH', `/api/songs/${s.id}`, { active: e.target.checked }));
            renderRows();
          },
        }),
        el('a', { href: `#spielen/${s.id}`, className: 'title' }, s.title,
          el('small', {}, s.files.length ? `${s.files.length} Notendatei${s.files.length > 1 ? 'en' : ''}` : 'noch keine Noten')),
        el('button', { title: 'Nach oben', 'aria-label': 'Nach oben', disabled: i === 0 || !!q, onclick: () => move(i, -1) }, '↑'),
        el('a', { href: `#bearbeiten/${s.id}`, className: 'button', 'aria-label': 'Bearbeiten' }, '✎'));
    }));
    if (!found.length) rows.append(el('li', {}, q ? 'Nichts gefunden.' : 'Noch keine Songs. Tippe unten auf „Noten hinzufügen“ und wähle alle PDFs auf einmal aus.'));
  }

  async function move(i, d) {
    [songs[i], songs[i + d]] = [songs[i + d], songs[i]];
    renderRows();
    await api('POST', '/api/order', { ids: songs.map((s) => s.id) });
  }

  const status = el('p', { className: 'hint' });
  const picker = el('input', {
    type: 'file', accept: 'application/pdf,image/png,image/jpeg', multiple: true, hidden: true,
    onchange: async () => {
      const files = [...picker.files];
      try {
        const known = new Set(songs.flatMap((s) => s.files.map((x) => x.name)));
        navigator.storage?.persist?.();
        for (const [n, f] of files.entries()) {
          if (known.has(f.name)) continue;
          status.textContent = `Lade ${n + 1} von ${files.length}: ${f.name}`;
          const song = await api('POST', '/api/songs', { title: f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ') });
          await api('POST', `/api/songs/${song.id}/files?name=${encodeURIComponent(f.name)}`, f, true);
        }
        await load();
        showList();
      } catch (err) {
        status.textContent = err.message;
      }
    },
  });

  show(
    el('header', {}, el('h1', {}, '🎹 Notenpult'), el('a', { href: '#qr', className: 'button primary' }, 'QR-Code')),
    drive.configured
      ? el('div', { className: 'actions drive' },
        el('button', { onclick: () => (drive.signedIn() ? syncDrive() : drive.signIn()) }, '↻ Aus Drive laden'),
        el('p', { className: 'hint', id: 'driveStatus', role: 'status' }, driveMessage))
      : null,
    search,
    el('p', { className: 'hint' }, 'Haken = im Programm (zum Durchblättern und im Liederbuch). Titel antippen = Noten abspielen.'),
    rows,
    el('div', { className: 'actions' },
      el('button', { className: 'primary', onclick: () => picker.click() }, 'Noten hinzufügen (PDF/Foto)'),
      el('button', {
        onclick: async () => {
          const title = prompt('Titel des Songs');
          if (!title) return;
          const song = await api('POST', '/api/songs', { title });
          await load();
          location.hash = `#bearbeiten/${song.id}`;
        },
      }, 'Song ohne Noten anlegen'),
      picker),
    status);
  renderRows();
}

/* ---------- Bearbeiten ---------- */

function showEdit(song) {
  const title = el('input', { value: song.title, required: true });
  const author = el('input', { value: song.author, placeholder: 'Text / Musik: Name, Jahr' });
  const lyrics = el('textarea', { value: song.lyrics, rows: 14, placeholder: 'Strophen durch eine Leerzeile trennen.' });
  const link = el('input', { type: 'url', value: song.link, placeholder: 'https://… (lizenzierte Textseite)' });
  const rights = el('select', {},
    [['geschuetzt', 'Geschützt, keine Lizenz → öffentlich nur Titel und Link'],
      ['gemeinfrei', 'Gemeinfrei → Text öffentlich'],
      ['eigen', 'Eigener Text → Text öffentlich'],
      ['lizenziert', 'Ich habe eine Lizenz → Text öffentlich']]
      .map(([value, label]) => el('option', { value, selected: song.rights === value }, label)));
  const status = el('p', { className: 'hint', role: 'status' });
  const picker = el('input', {
    type: 'file', accept: 'application/pdf,image/png,image/jpeg', multiple: true,
    onchange: async () => {
      try {
        for (const f of picker.files) {
          status.textContent = `Lade ${f.name} …`;
          Object.assign(song, await api('POST', `/api/songs/${song.id}/files?name=${encodeURIComponent(f.name)}`, f, true));
        }
        status.textContent = 'Hochgeladen.';
        renderFiles();
        picker.value = '';
      } catch (err) {
        status.textContent = err.message;
      }
    },
  });
  const files = el('ul', { className: 'files' });
  function renderFiles() {
    files.replaceChildren(...song.files.map((f) => el('li', {}, el('span', {}, f.name || f.file),
      el('button', {
        type: 'button',
        onclick: async () => {
          if (!confirm(`„${f.name}“ entfernen?`)) return;
          Object.assign(song, await api('DELETE', `/api/songs/${song.id}/files/${f.file}`));
          renderFiles();
        },
      }, 'Entfernen'))));
  }
  renderFiles();

  const q = encodeURIComponent(`${song.title} Songtext`);
  show(
    el('header', {}, el('a', { href: '#', className: 'button' }, '← Liste'),
      el('a', { href: `#spielen/${song.id}`, className: 'button primary' }, '▶ Noten')),
    el('form', {
      className: 'edit',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          Object.assign(song, await api('PATCH', `/api/songs/${song.id}`, {
            title: title.value, author: author.value, lyrics: lyrics.value, link: link.value, rights: rights.value,
          }));
          status.textContent = 'Gespeichert.';
        } catch (err) {
          status.textContent = err.message;
        }
      },
    },
    el('label', {}, 'Titel', title),
    el('label', {}, 'Urheber', author),
    el('label', {}, 'Noten (PDF, JPG, PNG), bleiben nur auf diesem Handy', picker), files,
    el('label', {}, 'Liedtext', lyrics),
    el('label', {}, 'Rechte am Text', rights),
    el('label', {}, 'Link zum Text', link),
    el('p', { className: 'hint' },
      el('a', { href: `https://duckduckgo.com/?q=${q}`, target: '_blank', rel: 'noreferrer' }, 'Text im Web suchen'),
      '. Wer geschützte Texte öffentlich zeigt, braucht eine Erlaubnis (VG Musikedition bzw. Verlag; GEMA für die Aufführung).'),
    el('p', { className: 'hint' }, 'Änderungen an Text oder Link sehen Gäste erst, wenn du die neue Liederbuch-Datei veröffentlichst (Seite „QR-Code“).'),
    el('button', { className: 'primary' }, 'Speichern'),
    status,
    el('button', {
      type: 'button', className: 'danger',
      onclick: async () => {
        if (!confirm(`Song „${song.title}“ löschen?`)) return;
        await api('DELETE', `/api/songs/${song.id}`);
        await load();
        location.hash = '';
      },
    }, 'Song löschen')));
}

/* ---------- Noten-Ansicht ---------- */

// Weiße Ränder abschneiden, damit die Noten auf dem Handy größer werden.
function trimMargins(source) {
  const { width: w, height: h } = source;
  const px = source.getContext('2d').getImageData(0, 0, w, h).data;
  let left = w, right = 0, top = h, bottom = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (px[i] + px[i + 1] + px[i + 2] < 600) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right <= left || bottom <= top) return source;
  const pad = Math.round(w * 0.012);
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  const cw = Math.min(w, right + pad) - left;
  const ch = Math.min(h, bottom + pad) - top;
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d').drawImage(source, left, top, cw, ch, 0, 0, cw, ch);
  return out;
}

function blankCanvas(width, height) {
  const c = document.createElement('canvas');
  c.width = Math.round(width);
  c.height = Math.round(height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

const RENDER_WIDTH = 1800; // scharf genug auch bei starker Vergrößerung

async function renderSheets(song, container, isCurrent) {
  for (const f of song.files) {
    const url = await fileUrl(f.file);
    if (f.file.endsWith('.pdf')) {
      const pdfjs = await import('./pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.mjs';
      const task = pdfjs.getDocument({ url, isEvalSupported: false });
      const doc = await task.promise;
      for (let n = 1; n <= doc.numPages && isCurrent(); n++) {
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: RENDER_WIDTH / page.getViewport({ scale: 1 }).width });
        const canvas = blankCanvas(viewport.width, viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        container.append(trimMargins(canvas));
      }
      await task.destroy();
      URL.revokeObjectURL(url);
    } else {
      const img = new Image();
      img.src = url;
      await img.decode();
      URL.revokeObjectURL(url);
      const scale = Math.min(1, RENDER_WIDTH / img.naturalWidth);
      const canvas = blankCanvas(img.naturalWidth * scale, img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      container.append(trimMargins(canvas));
    }
    if (!isCurrent()) return;
  }
}

function showPlayer(song) {
  let alive = true;
  let playing = false;
  let last = 0;
  let pos = 0;
  let frame = 0;
  let wakeLock = null;
  let saveTimer = 0;
  let holdUntil = 0;

  const pages = el('div', { className: 'pages' });
  const scroller = el('div', { className: 'scroller' }, pages);
  const playButton = el('button', { className: 'play primary', onclick: () => toggle() }, '▶');
  const speedLabel = el('output', {}, String(song.speed));
  const speed = el('input', {
    type: 'range', min: 1, max: 100, value: song.speed, 'aria-label': 'Geschwindigkeit',
    oninput: () => setSpeed(Number(speed.value)),
  });

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api('PATCH', `/api/songs/${song.id}`, { speed: song.speed, zoom: song.zoom }).catch(() => {}), 600);
  }
  function setSpeed(v) {
    song.speed = Math.min(100, Math.max(1, v));
    speed.value = song.speed;
    speedLabel.textContent = String(song.speed);
    save();
  }
  function setZoom(v) {
    const ratio = scroller.scrollTop / Math.max(1, scroller.scrollHeight);
    song.zoom = Math.min(300, Math.max(100, v));
    pages.style.width = song.zoom + '%';
    scroller.scrollTop = pos = ratio * scroller.scrollHeight;
    scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
    save();
  }

  function step(now) {
    if (!playing) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // Wer von Hand scrollt, verschiebt damit auch die Startposition.
    if (now < holdUntil || Math.abs(scroller.scrollTop - pos) > 3) {
      pos = scroller.scrollTop;
      frame = requestAnimationFrame(step);
      return;
    }
    // Tempo wächst mit der Vergrößerung, so bleibt die Zeit je Notenzeile gleich.
    pos += dt * song.speed * (song.zoom / 100) * (scroller.clientWidth / 390);
    scroller.scrollTop = pos;
    if (pos >= scroller.scrollHeight - scroller.clientHeight - 1) return toggle(false);
    frame = requestAnimationFrame(step);
  }

  async function toggle(on = !playing) {
    playing = on;
    playButton.textContent = on ? '❚❚' : '▶';
    playButton.setAttribute('aria-label', on ? 'Pause' : 'Start');
    cancelAnimationFrame(frame);
    if (on) {
      if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) scroller.scrollTop = 0;
      pos = scroller.scrollTop;
      holdUntil = 0;
      last = performance.now();
      frame = requestAnimationFrame(step);
      wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
    } else {
      wakeLock?.release().catch(() => {});
      wakeLock = null;
    }
  }

  // Antippen = Start/Pause. Beim Wischen kurz warten und von der neuen Stelle weiterlaufen.
  scroller.addEventListener('touchstart', () => { holdUntil = Infinity; }, { passive: true });
  const release = () => { holdUntil = performance.now() + 700; };
  scroller.addEventListener('touchend', release, { passive: true });
  scroller.addEventListener('touchcancel', release, { passive: true });
  scroller.addEventListener('click', (e) => { if (!e.target.closest('a')) toggle(); });

  const program = songs.filter((s) => s.active || s === song);
  const at = program.indexOf(song);
  const neighbour = (d, label, name) => program[at + d]
    ? el('a', { className: 'button', href: `#spielen/${program[at + d].id}`, 'aria-label': name }, label)
    : el('button', { disabled: true, 'aria-label': name }, label);

  const onKey = (e) => {
    if (e.target.tagName === 'INPUT' && e.key !== ' ') return;
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    if (e.key === '+') setSpeed(song.speed + 2);
    if (e.key === '-') setSpeed(song.speed - 2);
  };
  document.addEventListener('keydown', onKey);

  show(el('div', { className: 'player' },
    el('div', { className: 'bar top' },
      el('a', { href: '#', className: 'button', 'aria-label': 'Zur Liste' }, '←'),
      el('strong', {}, song.title),
      neighbour(-1, '‹', 'Voriger Song'), neighbour(1, '›', 'Nächster Song')),
    scroller,
    el('div', { className: 'bar bottom' },
      playButton,
      el('button', { 'aria-label': 'Zum Anfang', onclick: () => { scroller.scrollTop = pos = 0; } }, '⤒'),
      el('label', { className: 'speed' }, 'Tempo ', speedLabel, speed),
      el('button', { 'aria-label': 'Kleiner', onclick: () => setZoom(song.zoom - 20) }, 'A−'),
      el('button', { 'aria-label': 'Größer', onclick: () => setZoom(song.zoom + 20) }, 'A+'))));
  pages.style.width = song.zoom + '%';

  if (!song.files.length) {
    pages.append(el('p', { className: 'empty' }, 'Für diesen Song sind noch keine Noten hochgeladen. ',
      el('a', { href: `#bearbeiten/${song.id}` }, 'Jetzt hochladen')));
  } else {
    const loading = el('p', { className: 'empty' }, 'Noten werden geladen …');
    const sheets = el('div', {});
    pages.append(sheets, loading);
    renderSheets(song, sheets, () => alive)
      .then(() => {
        loading.remove();
        // Platz am Ende, damit auch die letzte Zeile nach oben wandert.
        pages.append(el('div', { className: 'tail' }));
      })
      .catch((err) => { loading.textContent = 'Noten konnten nicht geladen werden: ' + err.message; });
  }

  cleanup = () => {
    alive = false;
    toggle(false);
    document.removeEventListener('keydown', onKey);
  };
}

/* ---------- QR-Code ---------- */

async function showQr() {
  const { url, count } = await bookUrl();
  const { title } = await catalog();
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  const svg = code.createSvgTag({ cellSize: 8, margin: 16, scalable: true });
  show(
    el('header', { className: 'noprint' }, el('a', { href: '#', className: 'button' }, '← Liste'),
      el('button', { onclick: () => window.print() }, 'Drucken')),
    el('section', { className: 'qr' },
      el('h1', {}, title),
      el('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), alt: 'QR-Code zum Liederbuch' }),
      el('p', {}, 'Scannen und mitsingen'),
      el('a', { href: url }, 'Liederbuch öffnen')),
    el('p', { className: 'hint noprint' }, `Der Code zeigt deine angehakten Songs (${count}). Änderst du die Auswahl, ändert sich auch der Code.`),
    el('button', {
      className: 'noprint',
      onclick: async () => {
        const blob = new Blob([await exportBook()], { type: 'application/json' });
        el('a', { href: URL.createObjectURL(blob), download: 'buch.json' }).click();
      },
    }, 'Liederbuch-Datei speichern (nach Textänderungen)'));
}

/* ---------- Navigation ---------- */

async function route() {
  cleanup?.();
  cleanup = null;
  try {
    await load();
    const [page, id] = location.hash.slice(1).split('/');
    const song = songs.find((s) => s.id === id);
    if (page === 'spielen' && song) showPlayer(song);
    else if (page === 'bearbeiten' && song) showEdit(song);
    else if (page === 'qr') await showQr();
    else showList();
  } catch (err) {
    show(el('p', { className: 'error' }, err.message));
  }
}

window.addEventListener('hashchange', route);
navigator.serviceWorker?.register('sw.js');
// Beim Start abgleichen, solange die Anmeldung noch gilt.
syncDue = drive.takeToken() || (drive.configured && drive.signedIn() && navigator.onLine);
route().then(() => { if (syncDue) syncDrive(); });
