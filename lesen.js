// Öffentliches Liederbuch. Einstellungen und Lesezeichen bleiben auf dem Gerät des Lesers.
import { programmFilter } from './programm.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const book = $('book');
const GAP = 40;

const saved = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem('liederbuch.' + key)) ?? fallback; } catch { return fallback; }
};
const keep = (key, value) => {
  try { localStorage.setItem('liederbuch.' + key, JSON.stringify(value)); } catch { /* privater Modus */ }
};

const prefs = {
  size: saved('size', 20),
  theme: saved('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dunkel' : 'hell'),
  mode: saved('mode', 'blaettern'),
};
let marks = saved('marks', []);
let current = saved('position', null); // id des ersten sichtbaren Absatzes
let page = 0;

const node = (tag, text, attrs = {}) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

const paged = () => prefs.mode === 'blaettern';
const step = () => viewport.clientWidth - 40 + GAP; // Spaltenbreite + Abstand
const pageCount = () => Math.max(1, Math.round((book.scrollWidth + GAP) / step()));
const anchors = () => [...book.querySelectorAll('[data-anchor]')];

function offsetPage(el) {
  const x = el.getClientRects()[0].left - book.getBoundingClientRect().left;
  return Math.floor((x + 1) / step());
}

function firstVisible() {
  if (paged()) {
    // Erster Absatz, der auf dieser Seite beginnt; sonst der, der noch hineinläuft.
    const all = anchors();
    const here = all.find((a) => offsetPage(a) === page);
    return here || all.filter((a) => offsetPage(a) < page).pop() || all[0];
  }
  const top = viewport.getBoundingClientRect().top;
  return anchors().find((a) => a.getBoundingClientRect().bottom > top + 10);
}

function update() {
  const first = firstVisible();
  if (first) {
    current = first.dataset.anchor;
    keep('position', current);
  }
  if (paged()) {
    $('progress').textContent = `Seite ${page + 1} von ${pageCount()}`;
  } else {
    const max = viewport.scrollHeight - viewport.clientHeight;
    $('progress').textContent = `${max > 0 ? Math.round((viewport.scrollTop / max) * 100) : 100} %`;
  }
  const marked = marks.some((m) => m.anchor === current);
  $('markButton').textContent = marked ? '★' : '☆';
  $('markButton').setAttribute('aria-pressed', marked);
}

function showPage(n) {
  page = Math.min(pageCount() - 1, Math.max(0, n));
  book.style.transform = `translateX(${-page * step()}px)`;
  update();
}

function goTo(anchor) {
  const target = anchors().find((a) => a.dataset.anchor === anchor);
  if (paged()) showPage(target ? offsetPage(target) : 0);
  else {
    if (target) viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 8;
    else viewport.scrollTop = 0;
    update();
  }
}

function turn(d) {
  if (paged()) showPage(page + d);
  else viewport.scrollBy({ top: d * viewport.clientHeight * 0.85, behavior: 'smooth' });
}

function apply() {
  const keepAt = current;
  document.body.className = `${prefs.theme} ${prefs.mode}`;
  document.documentElement.style.setProperty('--size', prefs.size + 'px');
  book.style.transform = '';
  viewport.scrollTop = 0;
  book.style.columnWidth = paged() ? `${viewport.clientWidth - 40}px` : '';
  for (const b of document.querySelectorAll('[data-theme],[data-mode]'))
    b.setAttribute('aria-pressed', b.dataset.theme === prefs.theme || b.dataset.mode === prefs.mode);
  goTo(keepAt);
}

function set(key, value) {
  prefs[key] = value;
  keep(key, value);
  apply();
}

function renderMarks() {
  $('markList').replaceChildren(...marks.map((m) => {
    const li = node('li');
    const open = node('button', m.label, { class: 'link' });
    open.onclick = () => { closePanels(); goTo(m.anchor); };
    const del = node('button', '✕', { 'aria-label': 'Lesezeichen löschen' });
    del.onclick = () => { marks = marks.filter((x) => x !== m); keep('marks', marks); renderMarks(); update(); };
    li.append(open, del);
    return li;
  }));
  if (!marks.length) $('markList').append(node('li', 'Noch keine. Mit ☆ oben setzen.'));
}

function toggleMark() {
  if (!current) return;
  if (marks.some((m) => m.anchor === current)) marks = marks.filter((m) => m.anchor !== current);
  else {
    const a = anchors().find((x) => x.dataset.anchor === current);
    const title = a.closest('section').querySelector('h2').textContent;
    const start = a.tagName === 'P' ? ': ' + a.textContent.split('\n')[0].slice(0, 40) : '';
    marks.push({ anchor: current, label: title + start });
  }
  keep('marks', marks);
  renderMarks();
  update();
}

const closePanels = () => { $('toc').hidden = true; $('settings').hidden = true; };
const openPanel = (id) => { const was = $(id).hidden; closePanels(); $(id).hidden = !was; };

function render(data) {
  document.title = data.title;
  $('bookTitle').textContent = data.title;
  book.replaceChildren();
  $('tocList').replaceChildren();
  const wanted = programmFilter(location.hash);
  data.songs = data.songs.filter((s) => wanted(s.n)).map((s) => ({ ...s, id: s.n }));
  if (!data.songs.length) book.append(node('p', 'Noch keine Liedtexte vorhanden.'));
  for (const song of data.songs) {
    const section = node('section');
    section.append(node('h2', song.title, { 'data-anchor': `${song.id}:0` }));
    if (song.author) section.append(node('p', song.author, { class: 'author' }));
    if (song.text.trim()) {
      song.text.replace(/\r/g, '').trim().split(/\n\s*\n/).forEach((stanza, i) =>
        section.append(node('p', stanza, { 'data-anchor': `${song.id}:${i + 1}`, class: 'stanza' })));
    } else {
      section.append(node('p', 'Der Text dieses Liedes ist urheberrechtlich geschützt und wird hier nicht abgedruckt.', { class: 'author' }));
    }
    if (song.link) {
      const p = node('p');
      p.append(node('a', 'Text auf einer externen Seite lesen ↗', { href: song.link, target: '_blank', rel: 'noreferrer' }));
      section.append(p);
    }
    book.append(section);

    const li = node('li');
    const b = node('button', song.title, { class: 'link' });
    b.onclick = () => { closePanels(); goTo(`${song.id}:0`); };
    li.append(b);
    $('tocList').append(li);
  }
  renderMarks();
  apply();
}

$('tocButton').onclick = () => openPanel('toc');
$('settingsButton').onclick = () => openPanel('settings');
$('markButton').onclick = toggleMark;
$('prev').onclick = () => turn(-1);
$('next').onclick = () => turn(1);
$('smaller').onclick = () => set('size', Math.max(14, prefs.size - 2));
$('bigger').onclick = () => set('size', Math.min(40, prefs.size + 2));
document.querySelectorAll('.close').forEach((b) => { b.onclick = closePanels; });
document.querySelectorAll('[data-theme]').forEach((b) => { b.onclick = () => set('theme', b.dataset.theme); });
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => set('mode', b.dataset.mode); });

let touch = null;
viewport.addEventListener('touchstart', (e) => { touch = e.touches[0]; }, { passive: true });
viewport.addEventListener('touchend', (e) => {
  if (!touch || !paged()) return;
  const dx = e.changedTouches[0].clientX - touch.clientX;
  const dy = e.changedTouches[0].clientY - touch.clientY;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  touch = null;
});
viewport.addEventListener('click', (e) => {
  if (!paged() || e.target.closest('a')) return;
  turn(e.clientX < viewport.clientWidth * 0.3 ? -1 : 1);
});
let scrollTimer = 0;
viewport.addEventListener('scroll', () => {
  if (paged()) { viewport.scrollLeft = 0; return; }
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(update, 120);
});
document.addEventListener('keydown', (e) => {
  if (['ArrowRight', 'PageDown'].includes(e.key)) turn(1);
  if (['ArrowLeft', 'PageUp'].includes(e.key)) turn(-1);
  if (e.key === 'Escape') closePanels();
});
let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(apply, 150); });

window.addEventListener('hashchange', () => location.reload());
fetch('buch.json')
  .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
  .then(render)
  .catch(() => { book.textContent = 'Das Liederbuch konnte nicht geladen werden. Bitte neu laden.'; });
