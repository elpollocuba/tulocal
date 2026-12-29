'use strict';
/* TU LOCAL — interfaz. Todo el texto de usuarios se inserta con textContent (nunca innerHTML). */

const S = { boot: null, me: null };
const app = document.getElementById('app');
let renderToken = 0;
let navCount = 0; // páginas vistas dentro del sitio (para el botón Volver)

// ------------------------------------------------------------------ utilidades
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

async function api(path, method = 'GET', body) {
  const o = { method, headers: { 'X-TL': '1' } };
  if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  let r;
  try { r = await fetch('/api' + path, o); } catch { throw new Error('Sin conexión. Inténtalo de nuevo.'); }
  let d = {};
  try { d = await r.json(); } catch { /* vacío */ }
  if (!r.ok) { const e = new Error(d.error || 'Ocurrió un error'); e.status = r.status; throw e; }
  return d;
}

function toast(msg, bad) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}
// replaceChildren pero ignorando null/false (si no, aparecería el texto "null"/"false")
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false));
const money = (n) => Number(n).toLocaleString('es', { maximumFractionDigits: 2 });
const imgUrl = (n) => '/uploads/' + n;
// Visor de fotos a pantalla completa (superpuesto, sin abrir otra pestaña). Se desliza con el dedo o con las flechas.
function openLightbox(images, start, title) {
  let i = start, x0 = null, closed = false;
  const img = h('img', { alt: title || '', draggable: 'false' });
  const count = h('div', { class: 'lb-count' });
  const prev = h('button', { class: 'lb-nav prev', type: 'button', 'aria-label': 'Foto anterior' }, '‹');
  const next = h('button', { class: 'lb-nav next', type: 'button', 'aria-label': 'Foto siguiente' }, '›');
  const close = h('button', { class: 'lb-close', type: 'button', 'aria-label': 'Cerrar' }, '✕');
  const box = h('div', { class: 'lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Fotos' }, img, count, close, images.length > 1 && prev, images.length > 1 && next);
  const show = (n) => { i = (n + images.length) % images.length; img.src = imgUrl(images[i]); count.textContent = images.length > 1 ? `${i + 1} / ${images.length}` : ''; };
  function shut(fromPop) { if (closed) return; closed = true; document.removeEventListener('keydown', onKey); window.removeEventListener('popstate', onPop); box.remove(); document.body.style.overflow = ''; if (!fromPop) history.back(); }
  const onPop = () => shut(true);
  const onKey = (e) => { if (e.key === 'Escape') shut(); else if (e.key === 'ArrowLeft') show(i - 1); else if (e.key === 'ArrowRight') show(i + 1); };
  prev.onclick = (e) => { e.stopPropagation(); show(i - 1); };
  next.onclick = (e) => { e.stopPropagation(); show(i + 1); };
  close.onclick = (e) => { e.stopPropagation(); shut(); };
  box.addEventListener('click', (e) => { if (e.target === box || e.target === img) shut(); });
  box.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  box.addEventListener('touchend', (e) => { if (x0 == null || images.length < 2) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 45) { show(i + (dx < 0 ? 1 : -1)); e.preventDefault(); } });
  show(i);
  history.pushState({ lb: 1 }, '');  // el botón «atrás» del teléfono cierra el visor
  window.addEventListener('popstate', onPop); document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden'; document.body.append(box);
}
const star = (on) => (on ? ' ⭐' : ''); // estrellita de los locales destacados
const fmtDT = (iso) => (iso ? `${fmtDate(iso.slice(0, 10))} ${iso.slice(11, 16)}` : ''); // fecha y hora tal como las guarda el servidor
const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Havana' });
const waLink = (num, text) => `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
const qs = (o) => { const p = new URLSearchParams(); Object.entries(o).forEach(([k, v]) => v && p.set(k, v)); const s = p.toString(); return s ? '?' + s : ''; };
const listUrl = (o) => '#/anuncios' + qs(o);
const go = (p) => { location.hash = p; };
const locName = (id) => (S.boot.localities.find((l) => l.id == id) || {}).name || '';

const unitTag = (a) => a.unit && h('span', { class: 'unitpill' }, a.unit === 'C/U' ? 'C/U' : '/ ' + a.unit);
function Price(a, big) {
  return h('div', { class: big ? 'bigprice' : 'price' }, money(a.price), h('span', { class: 'cur ' + a.currency }, a.currency), unitTag(a));
}
function Empty(icon, title, sub, action) {
  return h('div', { class: 'empty' }, h('div', { class: 'big' }, icon), h('h3', null, title), sub && h('p', null, sub), action);
}
function Field(label, input, hint) {
  return h('label', { class: 'f' }, label, hint && h('span', { class: 'hint' }, ' ' + hint), input);
}
// Árbol de categorías (con subcategorías a cualquier nivel)
function catTree(list) { const by = {}; list.forEach((c) => { (by[c.parent_id || 0] = by[c.parent_id || 0] || []).push(c); }); const build = (pid) => (by[pid] || []).map((c) => ({ ...c, kids: build(c.id) })); return build(0); }
function catFlat(list) { const out = []; const walk = (nodes, d) => nodes.forEach((n) => { out.push({ id: n.id, name: '— '.repeat(d) + n.name, icon: n.icon, depth: d, raw: n }); walk(n.kids, d + 1); }); walk(catTree(list), 0); return out; }
const Opts = (list, sel, blank) => [blank != null && h('option', { value: '' }, blank), ...list.map((x) => h('option', { value: x.id, selected: String(x.id) === String(sel) }, x.name))];

const ADMIN_CONTACT = '5352892353'; // número de respaldo si el admin aún no guardó el suyo
const adminNum = () => (S.boot && S.boot.admin_whatsapp) || ADMIN_CONTACT; // el que el admin pone en Ajustes → Mi WhatsApp
const SHARE_TEXT = 'Clasificados TU LOCAL, perfecto y libre para ver anuncios locales, si deseas promover tu negocio solicita la creación de una cuenta al instante y organiza lo que propones por Categorías y crea también tus propias Etiquetas, para que sea más fácil a cualquiera ver o encontrar justo lo que desea.';

// ------------------------------------------------------------------ bienvenida
function welcome() {
  try { if (sessionStorage.getItem('tl_welcome')) return; } catch { /* sin almacenamiento: se muestra igual */ }
  const close = () => { try { sessionStorage.setItem('tl_welcome', '1'); } catch { /* nada */ } ov.remove(); };
  const ok = h('button', { class: 'btn accept', onclick: close }, 'Aceptar');
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Bienvenida' },
    h('div', { class: 'welcome' }, h('p', null, 'Estimado usuario, este sitio es libre para ver publicaciones, si deseas crearlas necesitarás una cuenta. El sitio irá creciendo paulatinamente, tu interacción aportará a ello.'), ok));
  document.body.append(ov); ok.focus();
}

// ------------------------------------------------------------------ estructura
function Shell(content, route) {
  const me = S.me;
  const nav = h('nav', { class: 'main', 'aria-label': 'Principal' },
    h('a', { href: '#/', class: route === undefined ? 'on' : '' }, 'INICIO'),
    h('a', { href: '#/anuncios', class: route === 'anuncios' ? 'on' : '' }, 'Anuncios'),
    h('a', { href: '#/locales', class: route === 'locales' ? 'on' : '' }, 'Locales'),
    h('a', { href: '#/destacados', class: route === 'destacados' ? 'on' : '' }, 'Destacados'),
    me && me.role === 'admin' && h('a', { href: '#/admin', class: route === 'admin' ? 'on' : '' }, 'Administrar'),
    me && me.role === 'seller' && h('a', { href: '#/panel', class: route === 'panel' ? 'on' : '' }, 'Mi local'),
    me ? h('button', { onclick: logout }, 'Salir') : h('a', { href: '#/ingresar', class: 'cta' }, 'Ingresar'));
  const wa = S.boot.admin_whatsapp;
  return h('div', null,
    h('div', { class: 'awning' }),
    h('header', { class: 'top' }, h('div', { class: 'container' }, h('div', { class: 'logo' }, h('b', null, 'TU'), h('i', null, 'LOCAL')), h('a', { class: 'share', target: '_blank', rel: 'noopener', href: waLink('', SHARE_TEXT + ' ' + location.origin + '/').replace('wa.me/?', 'wa.me/?') }, '📲 Compartir este sitio'), nav)),
    h('main', null, h('div', { class: 'container' }, content)),
    h('footer', { class: 'foot' }, h('div', { class: 'container row' },
      h('span', { class: 'grow' }, 'TU LOCAL · Compra y vende en tu localidad'))));
}

async function logout() {
  await api('/logout', 'POST', {}).catch(() => {});
  S.me = null; go('#/'); render();
}

// ------------------------------------------------------------------ tarjetas
function AdCard(a) {
  const off = !a.available;
  const pic = h('div', { class: 'pic' }, a.images[0] ? h('img', { src: imgUrl(a.images[0]), alt: '', loading: 'lazy' }) : (a.cat_icon || '📦'));
  return h(off ? 'div' : 'a', { class: 'card' + (off ? ' off' : ''), href: off ? null : '#/anuncio/' + a.id, 'aria-disabled': off ? 'true' : null },
    h('span', { class: 'ribbon' + (!off && !a.visible ? ' paused' : ''), style: !off && !a.visible ? 'display:block' : null }, off ? 'No disponible' : 'Oculto'),
    pic,
    h('div', { class: 'body' }, !off && Price(a), h('div', { class: 't' }, a.title), h('div', { class: 'meta' }, [a.locality, a.business_name + star(a.seller_featured)].filter(Boolean).join(' · ')), !off && a.created_at && h('div', { class: 'meta' }, fmtDT(a.created_at))));
}
// Bloques de destacados (se ocultan solos si no hay nada)
function featAds(locality) {
  const grid = h('div', { class: 'grid' }), sec = h('section', { class: 'section featsep hidden' }, h('h2', null, '⭐ Lo más destacado'), grid);
  api('/ads' + qs({ featured: 1, locality })).then((d) => { if (!d.ads.length) return; grid.replaceChildren(...d.ads.map(AdCard)); sec.classList.remove('hidden'); }).catch(() => {});
  return sec;
}
function featShops(locality, title = '⭐ Locales destacados') {
  const grid = h('div', { class: 'grid wide' }), sec = h('section', { class: 'section featsep hidden' }, h('h2', null, title), grid);
  api('/sellers' + qs({ featured: 1, locality })).then((d) => { if (!d.sellers.length) return; grid.replaceChildren(...d.sellers.map(ShopCard)); sec.classList.remove('hidden'); }).catch(() => {});
  return sec;
}
function ShopCard(s) {
  return h('a', { class: 'shopcard' + (s.active ? '' : ' off'), href: '#/local/' + s.id },
    h('div', { class: 'mini' }),
    h('div', { class: 'in' }, h('h3', null, s.business_name + star(s.featured)),
      h('div', { class: 'meta muted small' }, s.locality || ''),
      h('div', { style: 'margin-top:.4rem' }, s.active ? h('span', { class: 'badge' }, `${s.ad_count} anuncio${s.ad_count === 1 ? '' : 's'}`) : h('span', { class: 'badge' }, 'Cerrado temporalmente'))));
}
function Skeletons(n = 8) { return h('div', { class: 'grid' }, Array.from({ length: n }, () => h('div', { class: 'skeleton' }))); }

// ------------------------------------------------------------------ vistas públicas
async function Home() {
  const { localities, categories, admin_whatsapp: wa } = S.boot;
  const inp = h('input', { type: 'search', placeholder: '¿Qué buscas? pan, cargador, reparación…', 'aria-label': 'Buscar' });
  const sel = h('select', { 'aria-label': 'Localidad' }, h('option', { value: '' }, 'Todas las localidades'), ...localities.map((l) => h('option', { value: l.id }, l.name)));
  const form = h('form', { class: 'searchbar', onsubmit: (e) => { e.preventDefault(); go(listUrl({ q: inp.value.trim(), localidad: sel.value })); } },
    inp, sel, h('button', { class: 'btn' }, 'Buscar'));
  const root = h('div', null,
    h('section', { class: 'hero' }, h('h1', null, 'Solo Necesitas tener una cuenta para publicar'),
      h('p', null, 'Promueve Tu Negocio en nuestra página TU LOCAL : Organiza lo que propones por Categorías y crea tus propias Etiquetas, para que sea más fácil a cualquiera ver o encontrar justo lo que desea. Para comenzar a publicar:'),
      h('p', null, h('a', { class: 'btn wa', href: waLink(adminNum(), 'Hola, quiero una cuenta en TU LOCAL para publicar mi negocio.'), target: '_blank', rel: 'noopener' }, 'PIDE YA TU CUENTA AQUI')), form),
    h('section', { class: 'section' }, h('details', { class: 'catlist' }, h('summary', null, 'Localidades'),
      h('div', { class: 'catitems' }, localities.map((l) => h('a', { href: listUrl({ localidad: l.id }) }, h('b', { style: 'flex:1' }, l.name), h('span', { class: 'muted small' }, `${l.locals} local${l.locals === 1 ? '' : 'es'} activo${l.locals === 1 ? '' : 's'}`)))))),
    h('section', { class: 'section' }, h('details', { class: 'catlist' }, h('summary', null, 'Categorías'),
      h('div', { class: 'catitems' }, catTree(categories).map(function node(c) {
        const href = c.name === 'Empleos' ? '#/empleos' : listUrl({ categoria: c.id });
        if (!c.kids.length) return h('a', { href }, h('span', { class: 'ico' }, c.icon), c.name);
        return h('details', { class: 'catsub' }, h('summary', null, h('span', { class: 'ico' }, c.icon), c.name),
          h('div', { class: 'catitems' }, h('a', { href, class: 'all' }, `Ver todo en ${c.name}`), c.kids.map(node)));
      })))),
    h('section', { class: 'section featsep', id: 'featured', style: 'display:none' }, h('h2', null, '⭐ Lo más destacado'), h('div', { class: 'grid' })),
    h('section', { class: 'section', id: 'latest' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Lo más reciente'), h('a', { href: '#/anuncios' }, 'Ver todos →')), Skeletons(4)));
  api('/ads?featured=1').then((d) => {
    if (!d.ads.length) return;
    const f = root.querySelector('#featured'); f.style.display = ''; f.lastChild.replaceChildren(...d.ads.slice(0, 8).map(AdCard));
  }).catch(() => {});
  api('/ads').then((d) => {
    const sec = root.querySelector('#latest');
    sec.lastChild.replaceWith(d.ads.length ? h('div', { class: 'grid' }, d.ads.slice(0, 8).map(AdCard)) : Empty('🏪', 'Aún no hay anuncios', 'Pronto habrá novedades en tu localidad.'));
  }).catch(() => {});
  return root;
}

async function Listing(q) {
  const { localities, categories } = S.boot;
  const f = { localidad: q.localidad || '', categoria: q.categoria || '', q: q.q || '', etiqueta: q.etiqueta || '' };
  const jobsCat = categories.find((c) => c.name === 'Empleos');
  if (jobsCat && f.categoria == jobsCat.id) { go('#/empleos'); return h('div'); }
  const nav = (patch) => go(listUrl({ ...f, ...patch }));
  const inp = h('input', { type: 'search', value: f.q, placeholder: 'Buscar anuncios…', 'aria-label': 'Buscar' });
  const tagInp = h('input', { type: 'search', value: f.etiqueta, placeholder: '# Buscar etiqueta…', 'aria-label': 'Buscar etiqueta' });
  let last = f.etiqueta ? 'tag' : 'q'; // cuál de los dos cuadros escribiste último
  inp.addEventListener('input', () => { last = 'q'; });
  tagInp.addEventListener('input', () => { last = 'tag'; });
  const bar = h('form', { class: 'searchbar', onsubmit: (e) => { e.preventDefault(); if (last === 'tag') nav({ q: '', etiqueta: tagInp.value.trim().replace(/^#\s*/, '') }); else nav({ q: inp.value.trim(), etiqueta: '' }); } }, inp, tagInp,
    h('select', { 'aria-label': 'Localidad', onchange: (e) => nav({ localidad: e.target.value }) }, ...Opts(localities, f.localidad, 'Todas las localidades')),
    h('select', { 'aria-label': 'Categoría', onchange: (e) => { const c = categories.find((x) => x.id == e.target.value); if (c && c.name === 'Empleos') go('#/empleos'); else nav({ categoria: e.target.value }); } }, ...Opts(catFlat(categories), f.categoria, 'Todas las categorías')),
    h('button', { class: 'btn' }, 'Buscar'));
  const grid = h('div', { class: 'grid' });
  const count = h('div', { class: 'muted small' });
  const more = h('button', { class: 'btn alt hidden' }, 'Ver más');
  let page = 0;
  async function load() {
    more.disabled = true;
    const d = await api('/ads' + qs({ locality: f.localidad, category: f.categoria, q: f.q, tagq: f.etiqueta, page: page || '' }));
    if (!page) grid.replaceChildren();
    d.ads.forEach((a) => grid.append(AdCard(a)));
    if (!d.total) grid.replaceWith(Empty('🔎', 'No encontramos anuncios', 'Prueba con otra localidad o categoría.'));
    count.textContent = `${d.total} anuncio${d.total === 1 ? '' : 's'}${f.localidad ? ' en ' + locName(f.localidad) : ''}`;
    more.classList.toggle('hidden', (page + 1) * d.per_page >= d.total);
    more.disabled = false;
  }
  more.onclick = () => { page++; load().catch((e) => toast(e.message, true)); };
  load().catch((e) => toast(e.message, true));
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:.8rem' }, h('h1', { class: 'grow', style: 'font-size:1.8rem' }, f.localidad ? locName(f.localidad) : 'Anuncios'),
      h('div', { class: 'chips' }, h('a', { class: 'chip on', href: '#/anuncios' + qs({ localidad: f.localidad }) }, 'Anuncios'), h('a', { class: 'chip', href: '#/locales' + qs({ localidad: f.localidad }) }, 'Locales'))),
    bar, featAds(f.localidad), h('div', { style: 'margin:.8rem 0' }, count), grid, h('div', { class: 'row', style: 'justify-content:center;margin-top:1rem' }, more));
}

async function Shops(q) {
  const loc = q.localidad || '';
  const sel = h('select', { 'aria-label': 'Localidad', onchange: (e) => go('#/locales' + qs({ localidad: e.target.value })) }, ...Opts(S.boot.localities, loc, 'Todas las localidades'));
  const inp = h('input', { type: 'search', value: q.q || '', placeholder: '🔎 Buscar un local por nombre…', 'aria-label': 'Buscar local', autocomplete: 'off' });
  const box = h('div');
  const count = h('div', { class: 'muted small', style: 'margin:.2rem 0 .8rem' });
  let timer, seq = 0;
  async function load() {
    const my = ++seq;
    const text = inp.value.trim();
    const d = await api('/sellers' + qs({ locality: loc, q: text }));
    if (my !== seq) return;
    count.textContent = text ? `${d.sellers.length} local${d.sellers.length === 1 ? '' : 'es'} encontrado${d.sellers.length === 1 ? '' : 's'}` : '';
    const rest = d.sellers.filter((s) => !s.featured); // los destacados ya salen arriba
    put(box, rest.length ? h('div', { class: 'grid wide' }, rest.map(ShopCard))
      : d.sellers.length ? null
      : text ? Empty('🔎', 'No encontramos ningún local con ese nombre', 'Revisa cómo está escrito o prueba con otra localidad.')
      : Empty('🏪', 'Todavía no hay locales aquí', 'Cuando se registren, los verás en esta página.'));
  }
  inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch((e) => toast(e.message, true)), 250); });
  await load();
  return h('div', null,
    h('div', { class: 'row', style: 'margin-bottom:1rem' }, h('h1', { class: 'grow', style: 'font-size:1.8rem' }, loc ? 'Locales en ' + locName(loc) : 'Locales'),
      h('div', { class: 'chips' }, h('a', { class: 'chip', href: '#/anuncios' + qs({ localidad: loc }) }, 'Anuncios'), h('a', { class: 'chip on', href: '#/locales' + qs({ localidad: loc }) }, 'Locales'))),
    h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('div', { style: 'flex:1 1 260px' }, inp), h('div', { style: 'flex:0 1 260px' }, sel)),
    featShops(loc), count, box);
}

async function Featured() {
  const [s, ad] = await Promise.all([api('/sellers?featured=1'), api('/ads?featured=1')]);
  const none = !s.sellers.length && !ad.ads.length;
  return h('div', null, h('h1', { style: 'font-size:1.8rem' }, '⭐ Destacados'), h('p', { class: 'muted' }, 'Lo más destacado de TU LOCAL.'),
    none && Empty('⭐', 'Aún no hay nada destacado', 'Vuelve pronto.'),
    s.sellers.length > 0 && h('section', { class: 'section' }, h('h2', null, 'Locales'), h('div', { class: 'grid wide' }, s.sellers.map(ShopCard))),
    ad.ads.length > 0 && h('section', { class: 'section' }, h('h2', null, 'Artículos'), h('div', { class: 'grid' }, ad.ads.map(AdCard))));
}

async function Shop(id) {
  const s = await api('/sellers/' + id);
  const mine = S.me && (S.me.role === 'admin' || S.me.id === s.id);
  const st = { cat: '', tag: '' };
  const grid = h('div', { class: 'grid' });
  const chips = h('div');
  const more = h('button', { class: 'btn alt hidden' }, 'Ver más');
  let page = 0;
  async function load() {
    const d = await api('/ads' + qs({ seller: s.id, category: st.cat, tag: st.tag, page: page || '' }));
    if (!page) grid.replaceChildren();
    d.ads.forEach((a) => grid.append(AdCard(a)));
    if (!d.total && !page) grid.replaceChildren(Empty('🛒', 'Sin productos en esta sección'));
    more.classList.toggle('hidden', (page + 1) * d.per_page >= d.total);
  }
  let tagText = '';
  function drawChips() {
    const set = (k, v) => { st.cat = k === 'cat' ? v : ''; st.tag = k === 'tag' ? v : ''; page = 0; drawChips(); load().catch((e) => toast(e.message, true)); };
    put(chips,
      h('div', { class: 'chips', style: 'margin-bottom:.6rem' }, h('button', { class: 'chip' + (!st.cat && !st.tag ? ' on' : ''), onclick: () => set('cat', '') }, 'Todo'),
        s.categories.map((c) => h('button', { class: 'chip' + (st.cat == c.id ? ' on' : ''), onclick: () => set('cat', c.id) }, `${c.icon} ${c.name}`, h('small', null, c.n)))),
      s.tags.filter((t) => t.n).length ? h('div', { class: 'chips', style: 'margin-bottom:1rem' }, h('span', { class: 'muted small', style: 'align-self:center' }, 'Etiquetas:'),
        h('input', { type: 'search', value: tagText, placeholder: '# Buscar etiqueta…', 'aria-label': 'Buscar etiqueta', style: 'width:190px;margin:0;min-height:36px;padding:.3rem .7rem;border-radius:999px', oninput: (e) => { tagText = e.target.value; clearTimeout(drawChips._t); drawChips._t = setTimeout(() => { drawChips(); const n = chips.querySelector('input[type=search]'); if (n) { n.focus(); n.setSelectionRange(999, 999); } }, 200); } }),
        s.tags.filter((t) => t.n && t.name.toLowerCase().includes(tagText.trim().replace(/^#\s*/, '').toLowerCase())).map((t) => h('button', { class: 'chip' + (st.tag == t.id ? ' on' : ''), onclick: () => set('tag', t.id) }, '# ' + t.name, h('small', null, t.n)))) : null);
  }
  more.onclick = () => { page++; load().catch((e) => toast(e.message, true)); };
  drawChips(); load().catch((e) => toast(e.message, true));
  return h('div', null,
    h('div', { class: 'shop' + (s.active ? '' : ' off') }, h('div', { class: 'awning' }),
      h('div', { class: 'sign' },
        h('div', { class: 'row' }, h('h1', { class: 'grow', style: 'margin:0' }, s.business_name + star(s.featured)),
          s.active && s.whatsapp && h('a', { class: 'btn wa', href: waLink(s.whatsapp, `Hola, vi tu local ${s.business_name} en TU LOCAL.`), target: '_blank', rel: 'noopener' }, 'Escribir por WhatsApp')),
        h('p', { class: 'muted', style: 'margin:.4rem 0' }, '📍 ', s.locality || '', s.address ? ' · ' + s.address : ''),
        s.description && h('p', { class: 'desc' }, s.description))),
    !s.active && h('div', { class: 'alert warn', style: 'margin-top:1rem' }, 'Este local no está disponible por el momento.'),
    mine && h('div', { style: 'margin-top:1rem' }, h('a', { class: 'btn alt sm', href: '#/panel/' + s.id }, '✏️ Gestionar este local')),
    h('div', { style: 'margin-top:1.2rem' }, chips, grid, h('div', { class: 'row', style: 'justify-content:center;margin-top:1rem' }, more)));
}

async function AdPage(id) {
  const a = await api('/ads/' + id);
  const mine = S.me && (S.me.role === 'admin' || S.me.id === a.user_id);
  const main = h('div', { class: 'main' });
  const thumbs = h('div', { class: 'thumbs' });
  let cur = 0;
  const show = (i) => { cur = i; main.replaceChildren(a.images[i] ? h('img', { src: imgUrl(a.images[i]), alt: a.title }) : (a.cat_icon || '📦')); [...thumbs.children].forEach((b, j) => b.classList.toggle('on', j === i)); };
  a.images.forEach((im, i) => thumbs.append(h('button', { 'aria-label': 'Foto ' + (i + 1), onclick: () => show(i) }, h('img', { src: imgUrl(im), alt: '' }))));
  if (a.images.length < 2) thumbs.replaceChildren();
  show(0);
  if (a.images.length) { main.classList.add('zoomable'); main.addEventListener('click', () => openLightbox(a.images, cur, a.title)); }
  const info = a.available ? h('div', null,
    Price(a, true),
    h('div', { class: 'chips', style: 'margin:.5rem 0 1rem' }, h('a', { class: 'chip', href: listUrl({ categoria: a.category_id }) }, `${a.cat_icon} ${a.category}`), a.tag && h('a', { class: 'chip', href: '#/local/' + a.user_id }, '# ' + a.tag), a.locality && h('a', { class: 'chip', href: listUrl({ localidad: a.locality_id }) }, '📍 ' + a.locality)),
    a.created_at && h('div', { class: 'muted small', style: 'margin-bottom:.6rem' }, fmtDT(a.created_at)),
    a.description && h('p', { class: 'desc' }, a.description),
    h('div', { class: 'panel', style: 'margin-top:1rem' }, h('div', { class: 'muted small' }, 'Vendido por'), h('h3', null, h('a', { href: '#/local/' + a.user_id }, a.business_name + star(a.seller_featured))),
      h('div', { class: 'row', style: 'margin-top:.5rem' },
        a.whatsapp && h('a', { class: 'btn wa', href: waLink(a.whatsapp, `Hola, vi tu anuncio «${a.title}» en TU LOCAL. ¿Sigue disponible?`), target: '_blank', rel: 'noopener' }, 'Escribir por WhatsApp'),
        h('a', { class: 'btn alt', href: '#/local/' + a.user_id }, 'Ver el local')))
  ) : h('div', { class: 'alert warn' }, 'Este anuncio no está disponible por el momento.');
  return h('div', null, h('p', null, h('a', { href: '#/', onclick: (e) => { e.preventDefault(); navCount > 1 ? history.back() : go('#/'); } }, '← Volver')),
    h('h1', null, a.title),
    !a.visible && h('div', { class: 'alert warn' }, 'Este anuncio está oculto: solo tú puedes verlo.'),
    h('div', { class: 'detail' }, h('div', { class: 'gallery' }, main, thumbs), info),
    mine && h('div', { style: 'margin-top:1rem' }, h('a', { class: 'btn alt sm', href: '#/panel/' + a.user_id }, '✏️ Editar en mi panel')));
}

// ------------------------------------------------------------------ empleos (publica cualquiera, sin cuenta)
const JOB_KINDS = { oferta: 'Oferta de Empleos', busqueda: 'Búsqueda de Empleos' };
const jobCodes = {
  get() { try { return JSON.parse(localStorage.getItem('tl_jobs') || '{}'); } catch { return {}; } },
  set(id, code) { try { const m = this.get(); m[id] = code; localStorage.setItem('tl_jobs', JSON.stringify(m)); } catch { /* sin almacenamiento */ } },
  del(id) { try { const m = this.get(); delete m[id]; localStorage.setItem('tl_jobs', JSON.stringify(m)); } catch { /* nada */ } },
};
const ago = (iso) => { const d = Math.floor((Date.now() - new Date(iso.replace(' ', 'T')).getTime()) / 864e5); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };

function counter(input, max) {
  const el = h('div', { class: 'muted small', style: 'text-align:right;margin-top:.2rem' });
  const upd = () => { const r = max - input.value.length; el.textContent = `Te quedan ${r} ${r === 1 ? 'carácter' : 'caracteres'}`; };
  input.addEventListener('input', upd); upd();
  return el;
}

// Marca invisible del dispositivo (se guarda en el navegador; sirve para poder bloquear a quien se porta mal)
function deviceId() {
  try {
    let v = localStorage.getItem('tl_dev');
    if (!v) { v = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('tl_dev', v); }
    return v;
  } catch { return ''; }
}

// Solo en Empleos: no se permiten números en título ni descripción (para que no pongan ahí su WhatsApp)
function noDigits(input) {
  const el = h('div', { class: 'err' });
  input.addEventListener('keydown', (e) => { if (/^\d$/.test(e.key)) { e.preventDefault(); el.textContent = 'No se permiten números aquí'; } });
  input.addEventListener('input', () => { const v = input.value.replace(/\d/g, ''); if (v !== input.value) el.textContent = 'No se permiten números aquí'; input.value = v; });
  input.addEventListener('blur', () => { el.textContent = ''; });
  return el;
}

function JobForm(kind, onDone) {
  const st = { kind, currency: 'CUP' };
  const title = h('input', { maxlength: 60, required: true, placeholder: 'Ej: Se necesita dependiente con experiencia' });
  const wa = h('input', { inputmode: 'tel', required: true, placeholder: 'Ej: 53555123', autocomplete: 'tel' });
  const desc = h('textarea', { maxlength: 500, required: true, placeholder: 'Detalles: horario, lugar, requisitos, experiencia…' });
  const value = h('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: 'Opcional', 'aria-label': 'Valor', maxlength: 12 });
  const valueErr = h('div', { class: 'err' });
  const kseg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Tipo' });
  const cseg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Moneda' });
  const drawK = () => put(kseg, Object.entries(JOB_KINDS).map(([k, l]) => h('button', { type: 'button', class: st.kind === k ? 'on' : '', onclick: () => { st.kind = k; drawK(); } }, l)));
  const drawC = () => put(cseg, S.boot.currencies.map((c) => h('button', { type: 'button', class: st.currency === c ? 'on' : '', onclick: () => { st.currency = c; drawC(); } }, c)));
  drawK(); drawC();
  value.addEventListener('keydown', (e) => { if (e.key.length === 1 && !/[0-9.,]/.test(e.key) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); valueErr.textContent = 'Solo se permiten números'; } });
  value.addEventListener('input', () => {
    let v = value.value.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const i = v.indexOf('.'); if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, 2);
    let n = 0, out = ''; for (const ch of v) { if (ch !== '.') { if (n >= 5) continue; n++; } out += ch; }
    valueErr.textContent = out !== v ? 'Máximo 5 dígitos' : (v !== value.value.replace(/,/g, '.') ? 'Solo se permiten números' : ''); value.value = out;
  });
  const err = h('div'); const save = h('button', { class: 'btn' }, 'Publicar');
  return h('form', { class: 'panel', style: 'max-width:640px;margin-bottom:1.2rem', onsubmit: async (e) => {
    e.preventDefault(); put(err);
    if (value.value && (!/^\d{1,9}(\.\d{1,2})?$/.test(value.value) || value.value.replace(/\D/g, '').length > 5)) { valueErr.textContent = 'El valor solo lleva números (ej: 1500 o 25.50)'; return; }
    save.disabled = true;
    try {
      const r = await api('/jobs', 'POST', { kind: st.kind, title: title.value, whatsapp: wa.value, description: desc.value, value: value.value, currency: st.currency, dev: deviceId() });
      jobCodes.set(r.id, r.code); await onDone(st.kind, r.code, r.pending);
    } catch (ex) { put(err, h('div', { class: 'alert bad' }, ex.message)); save.disabled = false; }
  } },
    h('h2', null, 'Publicar un empleo'),
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Tipo'), kseg),
    h('label', { class: 'f' }, 'Título ', h('span', { class: 'hint' }, '(sin números)'), title, counter(title, 60), noDigits(title)),
    h('label', { class: 'f' }, 'Número de WhatsApp ', h('span', { class: 'hint' }, '(obligatorio)'), wa),
    h('label', { class: 'f' }, 'Descripción ', h('span', { class: 'hint' }, '(sin números)'), desc, counter(desc, 500), noDigits(desc)),
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Valor ', h('span', { class: 'hint', style: 'font-weight:400;color:var(--muted)' }, '(opcional, solo números, máximo 5 dígitos)')),
      h('div', { class: 'pricebox' }, value, cseg), valueErr),
    err,
    h('p', { class: 'muted small' }, (S.me ? '' : 'Tu anuncio será revisado por el administrador antes de publicarse. ') + 'Se mostrará durante 15 días. Cada número de WhatsApp puede publicar 2 empleos cada 15 días.'),
    h('div', { class: 'row' }, save, h('button', { type: 'button', class: 'btn alt', onclick: () => onDone(null) }, 'Cancelar')));
}

// Edición de un empleo pendiente (solo administrador)
function AdminJobEdit(j, onSave, onCancel) {
  const st = { kind: j.kind, currency: j.currency || 'CUP' };
  const title = h('input', { value: j.title, maxlength: 60, required: true });
  const wa = h('input', { value: j.whatsapp, inputmode: 'tel', required: true });
  const desc = h('textarea', { maxlength: 500, required: true }); desc.value = j.description;
  const value = h('input', { value: j.value != null ? String(j.value) : '', inputmode: 'decimal', autocomplete: 'off', placeholder: 'Opcional', 'aria-label': 'Valor', maxlength: 12 });
  const valueErr = h('div', { class: 'err' });
  const kseg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Tipo' });
  const cseg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Moneda' });
  const drawK = () => put(kseg, Object.entries(JOB_KINDS).map(([k, l]) => h('button', { type: 'button', class: st.kind === k ? 'on' : '', onclick: () => { st.kind = k; drawK(); } }, l)));
  const drawC = () => put(cseg, S.boot.currencies.map((c) => h('button', { type: 'button', class: st.currency === c ? 'on' : '', onclick: () => { st.currency = c; drawC(); } }, c)));
  drawK(); drawC();
  value.addEventListener('input', () => {
    let v = value.value.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const i = v.indexOf('.'); if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, 2);
    valueErr.textContent = v !== value.value.replace(/,/g, '.') ? 'Solo se permiten números' : ''; value.value = v;
  });
  const err = h('div'); const save = h('button', { class: 'btn sm' }, 'Guardar cambios');
  return h('form', { class: 'item', style: 'display:block', onsubmit: async (e) => {
    e.preventDefault(); put(err); save.disabled = true;
    try { await onSave({ kind: st.kind, title: title.value, whatsapp: wa.value, description: desc.value, value: value.value, currency: st.currency }); }
    catch (ex) { put(err, h('div', { class: 'alert bad' }, ex.message)); save.disabled = false; }
  } },
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Tipo'), kseg),
    h('label', { class: 'f' }, 'Título', title, counter(title, 60)),
    h('label', { class: 'f' }, 'Número de WhatsApp', wa),
    h('label', { class: 'f' }, 'Descripción', desc, counter(desc, 500)),
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Valor ', h('span', { class: 'hint', style: 'font-weight:400;color:var(--muted)' }, '(opcional)')), h('div', { class: 'pricebox' }, value, cseg), valueErr),
    err, h('div', { class: 'row' }, save, h('button', { type: 'button', class: 'btn alt sm', onclick: onCancel }, 'Cancelar')));
}

async function Jobs(q) {
  const st = { kind: q.tipo === 'busqueda' ? 'busqueda' : 'oferta', form: false, done: null, jobs: [], total: 0, page: 0, counts: { oferta: 0, busqueda: 0 } };
  const root = h('div');
  const admin = S.me && S.me.role === 'admin';
  async function load(append) {
    const d = await api('/jobs' + qs({ kind: st.kind, page: st.page || '' }));
    st.jobs = append ? st.jobs.concat(d.jobs) : d.jobs; st.total = d.total; st.counts = d.counts; draw();
  }
  const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
  function card(j) {
    const codes = jobCodes.get();
    return h('div', { class: 'panel', style: 'margin-bottom:.8rem' },
      h('div', { class: 'row' }, h('h3', { class: 'grow', style: 'margin:0;overflow-wrap:anywhere' }, j.title),
        j.value != null && h('div', { class: 'row', style: 'gap:.4rem' }, h('span', { class: 'muted small' }, 'Valor'), h('div', { class: 'price' }, money(j.value), h('span', { class: 'cur ' + j.currency }, j.currency)))),
      h('p', { class: 'desc', style: 'margin:.6rem 0' }, j.description),
      h('div', { class: 'row' },
        h('a', { class: 'btn wa sm', href: waLink(j.whatsapp, `Hola, vi tu anuncio «${j.title}» en TU LOCAL (Empleos).`), target: '_blank', rel: 'noopener' }, 'Escribir por WhatsApp'),
        h('span', { class: 'muted small grow' }, ago(j.created_at)),
        codes[j.id] && h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm('¿Borrar tu anuncio?')) return; await api('/jobs/' + j.id, 'DELETE', { code: codes[j.id] }); jobCodes.del(j.id); st.page = 0; await load(); toast('Anuncio borrado'); }) }, 'Borrar mi anuncio'),
        !codes[j.id] && h('button', { class: 'btn alt sm', onclick: safe(async () => { const c = prompt('Escribe el código que recibiste al publicar para borrar este anuncio:'); if (!c) return; await api('/jobs/' + j.id, 'DELETE', { code: c }); st.page = 0; await load(); toast('Anuncio borrado'); }) }, 'Borrar'),
        admin && h('button', { class: 'btn danger sm', onclick: safe(async () => { if (!confirm('¿Borrar este anuncio (administrador)?')) return; await api('/jobs/' + j.id, 'DELETE', {}); st.page = 0; await load(); }) }, 'Borrar (admin)')));
  }
  function draw() {
    const tabs = h('div', { class: 'chips', style: 'margin:.2rem 0 1rem' }, Object.entries(JOB_KINDS).map(([k, l]) => h('button', { class: 'chip' + (st.kind === k ? ' on' : ''), style: 'font-size:1rem;padding:.55rem 1.1rem',
      onclick: safe(async () => { st.kind = k; st.page = 0; st.done = null; await load(); }) }, l, h('small', null, st.counts[k]))));
    put(root,
      h('div', { class: 'row', style: 'margin-bottom:.4rem' }, h('h1', { class: 'grow', style: 'font-size:1.8rem;margin:0' }, '💼 Empleos'),
        !st.form && h('button', { class: 'btn', onclick: () => { st.form = true; st.done = null; draw(); } }, '＋ Publicar un empleo')),
      st.done && h('div', { class: 'alert ok' }, st.done.pending ? '⏳ Tu anuncio fue recibido y está en espera de aprobación del administrador. Cuando lo apruebe se publicará. ' : '✅ Tu anuncio ya está publicado. ', 'Guarda este código por si quieres borrarlo más adelante: ', h('b', null, st.done.code), '. (También queda guardado en este teléfono).'),
      st.form && JobForm(st.kind, safe(async (kind, code, pending) => { st.form = false; if (kind) { st.kind = kind; st.page = 0; st.done = { code, pending }; await load(); toast(pending ? 'Enviado: en espera de aprobación' : 'Empleo publicado'); } else draw(); })),
      tabs,
      st.jobs.length ? st.jobs.map(card) : Empty(st.kind === 'oferta' ? '📢' : '🙋', 'Todavía no hay anuncios en «' + JOB_KINDS[st.kind] + '»', 'Sé el primero: pulsa «Publicar un empleo».'),
      (st.page + 1) * 24 < st.total && h('div', { class: 'row', style: 'justify-content:center' }, h('button', { class: 'btn alt', onclick: safe(async () => { st.page++; await load(true); }) }, 'Ver más')));
  }
  await load();
  return root;
}

async function Login() {
  if (S.me) { go(S.me.role === 'admin' ? '#/admin' : '#/panel'); return h('div'); }
  const wa = S.boot.admin_whatsapp;
  const msg = h('div');
  const u = h('input', { autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' });
  const p = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const form = h('form', { class: 'panel', style: 'max-width:440px', onsubmit: async (e) => {
    e.preventDefault(); put(msg);
    try { const d = await api('/login', 'POST', { username: u.value.trim(), password: p.value }); S.me = d.me; go(d.me.role === 'admin' ? '#/admin' : '#/panel'); }
    catch (err) {
      put(msg, h('div', { class: 'alert bad' }, err.message), err.status === 403 && wa && h('a', { class: 'btn wa', href: waLink(wa, `Hola, mi cuenta de TU LOCAL (usuario ${u.value.trim()}) está vencida. Quiero renovarla.`), target: '_blank', rel: 'noopener' }, 'Renovar por WhatsApp'));
    }
  } }, h('h2', null, 'Ingresar a mi local'), Field('Usuario', u), Field('Clave', p), msg, h('button', { class: 'btn', style: 'width:100%' }, 'Entrar'));
  return h('div', null, form, h('div', { style: 'max-width:440px;margin-top:1rem' }, h('p', { class: 'muted' }, 'Ver anuncios y locales no necesita cuenta. Solo se necesita para publicar.'),
    h('a', { class: 'btn wa', style: 'text-align:center;white-space:normal;line-height:1.25', href: waLink(adminNum(), 'Necesito atención para usuario y clave'), target: '_blank', rel: 'noopener' }, 'PARA OBTENER TU USUARIO Y CLAVE, CONTACTE AL ADMINISTRADOR VÍA WHATSAPP')));
}

// ------------------------------------------------------------------ fotos
async function shrink(file, max = 900, quality = 0.82) {
  let src, w, h0;
  try { src = await createImageBitmap(file); w = src.width; h0 = src.height; }
  catch {
    src = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('No se pudo leer la imagen')); i.src = URL.createObjectURL(file); });
    w = src.naturalWidth; h0 = src.naturalHeight;
  }
  const k = Math.min(1, max / Math.max(w, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('No se pudo procesar la imagen'))), 'image/jpeg', quality));
}
async function uploadPhoto(file) {
  const blob = await shrink(file);
  const r = await fetch('/api/upload', { method: 'POST', headers: { 'X-TL': '1', 'Content-Type': 'image/jpeg' }, body: blob });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo subir la foto');
  return d.name;
}

// ------------------------------------------------------------------ panel del vendedor
async function Panel(uidParam) {
  if (!S.me) { go('#/ingresar'); return h('div'); }
  const admin = S.me.role === 'admin';
  const uid = admin ? Number(uidParam) : S.me.id;
  if (!uid) { go('#/admin'); return h('div'); }
  const root = h('div');
  const st = { tab: 'ads', editing: null, seller: null, ads: [] };

  async function reload() {
    st.seller = await api('/sellers/' + uid);
    let all = [], page = 0, total = 1;
    while (all.length < total && page < 20) { const d = await api('/ads' + qs({ seller: uid, page: page || '' })); all = all.concat(d.ads); total = d.total; page++; }
    st.ads = all;
    draw();
  }
  const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

  function accountBox() {
    const s = st.seller;
    const left = s.days_left;
    const warn = left <= 5;
    return h('div', { class: 'panel account', style: 'margin-bottom:1rem' },
      h('div', null,
        h('h1', { style: 'font-size:1.6rem;margin:0' }, s.business_name + star(s.featured)),
        h('div', { class: 'muted small' }, admin && uid !== S.me.id ? 'Gestionando como administrador · usuario ' + s.username : '@' + s.username + ' · ' + (s.locality || ''))),
      h('div', null,
        h('span', { class: 'badge ' + (warn ? 'warn' : 'ok') }, left >= 0 ? `Tu cuenta vence el ${fmtDate(s.expires_at)}` : 'Cuenta vencida'),
        h('div', { class: 'muted small', style: 'margin-top:.2rem' }, left > 0 ? `Te quedan ${left} día${left === 1 ? '' : 's'}` : left === 0 ? 'Vence hoy' : ''),
        warn && S.boot.admin_whatsapp && !admin && h('a', { class: 'small', href: waLink(S.boot.admin_whatsapp, `Hola, mi cuenta de TU LOCAL (${s.username}) vence pronto. Quiero renovarla.`), target: '_blank', rel: 'noopener' }, 'Renovar por WhatsApp')),
      h('a', { class: 'btn alt sm', href: '#/local/' + uid }, '👁 Ver mi local como lo ven los clientes'));
  }

  function adsTab() {
    if (st.editing) return AdForm(st.editing, st.seller, { done: safe(async () => { st.editing = null; await reload(); }), cancel: () => { st.editing = null; draw(); } });
    return h('div', null,
      h('div', { class: 'row', style: 'margin-bottom:.5rem' }, h('h2', { class: 'grow', style: 'margin:0' }, `Mis anuncios (${st.ads.length})`), h('button', { class: 'btn', onclick: () => { st.editing = {}; draw(); } }, '＋ Nuevo anuncio')),
      st.ads.length ? h('div', { class: 'panel' }, st.ads.map((a) => h('div', { class: 'item' },
        h('div', { class: 'th' }, a.images[0] ? h('img', { src: imgUrl(a.images[0]), alt: '' }) : a.cat_icon),
        h('div', { class: 'info' }, h('b', null, a.title), h('div', { class: 'muted small' }, `${a.cat_icon} ${a.category}${a.tag ? ' · # ' + a.tag : ''}`), h('div', { class: 'price', style: 'font-size:1rem' }, money(a.price), h('span', { class: 'cur ' + a.currency }, a.currency), unitTag(a), !a.visible && h('span', { class: 'badge warn' }, 'Oculto'))),
        h('div', { class: 'row' },
          h('button', { class: 'btn alt sm', onclick: safe(async () => { const full = await api('/ads/' + a.id); st.editing = full; draw(); }) }, 'Editar'),
          h('button', { class: 'btn alt sm', onclick: safe(async () => { const f = await api('/ads/' + a.id); await api('/ads/' + a.id, 'PUT', { ...f, visible: !a.visible }); await reload(); toast(a.visible ? 'Anuncio oculto' : 'Anuncio visible'); }) }, a.visible ? 'Ocultar' : 'Mostrar'),
          h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm('¿Borrar este anuncio? No se puede deshacer.')) return; await api('/ads/' + a.id, 'DELETE'); await reload(); toast('Anuncio borrado'); }) }, 'Borrar'))))) : Empty('📦', 'Todavía no has publicado nada', 'Pulsa «Nuevo anuncio» para empezar a llenar tu local.'));
  }

  let tagFilter = '';
  function tagsTab() {
    const inp = h('input', { placeholder: 'Ej: Ofertas, Nuevos, Por encargo', maxlength: 30 });
    return h('div', null, h('h2', null, 'Mis etiquetas'), h('p', { class: 'muted' }, 'Las etiquetas te sirven para organizar tu local por secciones propias, además de las categorías generales.'),
      h('form', { class: 'row', style: 'margin-bottom:1rem', onsubmit: safe(async (e) => { e.preventDefault(); if (!inp.value.trim()) return; await api('/tags', 'POST', { name: inp.value.trim(), user_id: uid }); await reload(); toast('Etiqueta creada'); }) },
        h('div', { class: 'grow' }, inp), h('button', { class: 'btn' }, 'Crear')),
      st.seller.tags.length ? h('input', { type: 'search', value: tagFilter, placeholder: '🔎 Buscar entre mis etiquetas…', 'aria-label': 'Buscar etiqueta', style: 'margin:0 0 .8rem', oninput: (e) => { tagFilter = e.target.value; clearTimeout(tagsTab._t); tagsTab._t = setTimeout(() => { draw(); const n = root.querySelector('input[aria-label="Buscar etiqueta"]'); if (n) { n.focus(); n.setSelectionRange(999, 999); } }, 200); } }) : null,
      st.seller.tags.length ? h('div', { class: 'panel' }, st.seller.tags.filter((t) => t.name.toLowerCase().includes(tagFilter.trim().replace(/^#\s*/, '').toLowerCase())).map((t) => h('div', { class: 'item' }, h('div', { class: 'info' }, h('b', null, '# ' + t.name), h('div', { class: 'muted small' }, `${t.n} anuncio${t.n === 1 ? '' : 's'}`)),
        h('button', { class: 'btn alt sm', onclick: safe(async () => { const n = prompt('Nuevo nombre de la etiqueta:', t.name); if (n && n.trim()) { await api('/tags/' + t.id, 'PUT', { name: n.trim() }); await reload(); } }) }, 'Renombrar'),
        h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm('¿Borrar la etiqueta? Los anuncios se quedan, solo pierden la etiqueta.')) return; await api('/tags/' + t.id, 'DELETE'); await reload(); }) }, 'Borrar')))) : Empty('🏷️', 'Aún no tienes etiquetas'));
  }

  function shopTab() {
    const s = st.seller;
    const name = h('input', { value: s.business_name, maxlength: 60, required: true });
    const loc = h('select', null, ...Opts(S.boot.localities, s.locality_id));
    const wa = h('input', { value: s.whatsapp, inputmode: 'tel', placeholder: 'Ej: 53555123' });
    const addr = h('input', { value: s.address, maxlength: 120, placeholder: 'Calle, entre calles, número…' });
    const desc = h('textarea', { maxlength: 600, placeholder: 'Cuenta qué vendes, horarios, si haces entregas…' }); desc.value = s.description;
    return h('form', { class: 'panel', style: 'max-width:620px', onsubmit: safe(async (e) => { e.preventDefault(); await api('/sellers/' + uid, 'PUT', { business_name: name.value, locality_id: Number(loc.value), whatsapp: wa.value, address: addr.value, description: desc.value }); await reload(); toast('Local actualizado'); }) },
      h('h2', null, 'Datos de mi local'), Field('Nombre del local', name), Field('Localidad', loc), Field('WhatsApp', wa, '(los clientes te escriben aquí)'), Field('Dirección', addr, '(opcional)'), Field('Descripción', desc, '(opcional)'), h('button', { class: 'btn' }, 'Guardar cambios'));
  }

  function pwTab() {
    const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    const nw = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 6 });
    return h('form', { class: 'panel', style: 'max-width:420px', onsubmit: safe(async (e) => { e.preventDefault(); await api('/me/password', 'POST', { current: cur.value, new: nw.value }); cur.value = nw.value = ''; toast('Clave cambiada'); }) },
      h('h2', null, 'Cambiar mi clave'), Field('Clave actual', cur), Field('Clave nueva', nw, '(mínimo 6 caracteres)'), h('button', { class: 'btn' }, 'Cambiar clave'));
  }

  function draw() {
    const tabs = [['ads', 'Anuncios'], ['tags', 'Etiquetas'], ['shop', 'Mi local']];
    if (uid === S.me.id) tabs.push(['pw', 'Clave']);
    const body = { ads: adsTab, tags: tagsTab, shop: shopTab, pw: pwTab }[st.tab]();
    put(root, admin && h('p', null, h('a', { href: '#/admin' }, '← Volver al administrador')), accountBox(),
      h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { class: st.tab === k ? 'on' : '', role: 'tab', onclick: () => { st.tab = k; st.editing = null; draw(); } }, l))), body);
  }
  await reload();
  return root;
}

function AdForm(ad, seller, { done, cancel }) {
  const isNew = !ad.id;
  const cats = S.boot.categories;
  const st = { images: [...(ad.images || [])], currency: ad.currency || 'CUP', unit: ad.unit || 'KG', busy: false };
  const title = h('input', { value: ad.title || '', maxlength: 40, required: true, placeholder: 'Ej: Cargador rápido USB-C' });
  const cat = h('select', { required: true }, ...Opts(catFlat(cats), ad.category_id, 'Elige una categoría…'));
  const tag = h('select', null, ...Opts(seller.tags, ad.tag_id, 'Sin etiqueta'));
  const price = h('input', { value: ad.price != null ? String(ad.price) : '', inputmode: 'decimal', autocomplete: 'off', placeholder: '0', 'aria-label': 'Precio', maxlength: 12 });
  const priceErr = h('div', { class: 'err' });
  const desc = h('textarea', { maxlength: 2000, placeholder: 'Detalles, estado, medidas, si incluye entrega…' }); desc.value = ad.description || '';
  const vis = h('input', { type: 'checkbox', checked: ad.visible !== false });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Moneda' });
  const drawSeg = () => seg.replaceChildren(...S.boot.currencies.map((c) => h('button', { type: 'button', class: st.currency === c ? 'on' : '', 'aria-pressed': String(st.currency === c), onclick: () => { st.currency = c; drawSeg(); } }, c)));
  const useg = h('div', { class: 'seg unit', role: 'group', 'aria-label': 'Unidad' });
  const isAgro = () => { const c = cats.find((x) => String(x.id) === String(cat.value)); return !!c && c.name === S.boot.unit_cat; };
  const drawUnit = () => { useg.style.display = isAgro() ? '' : 'none'; useg.replaceChildren(...S.boot.units.map((u) => h('button', { type: 'button', class: st.unit === u ? 'on' : '', 'aria-pressed': String(st.unit === u), onclick: () => { st.unit = u; drawUnit(); } }, u))); };
  cat.addEventListener('change', drawUnit);
  drawSeg(); drawUnit();
  // Precio: SOLO números (y un punto decimal). Las letras no entran.
  price.addEventListener('keydown', (e) => { if (e.key.length === 1 && !/[0-9.,]/.test(e.key) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); priceErr.textContent = 'Solo se permiten números'; } });
  price.addEventListener('input', () => {
    let v = price.value.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const i = v.indexOf('.'); if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, 2);
    if (v !== price.value.replace(/,/g, '.')) priceErr.textContent = 'Solo se permiten números'; else priceErr.textContent = '';
    price.value = v;
  });
  const photos = h('div', { class: 'photos' });
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', onchange: async () => {
    for (const f of [...file.files]) {
      if (st.images.length >= 4) { toast('Máximo 4 fotos', true); break; }
      try { st.images.push(await uploadPhoto(f)); drawPhotos(); } catch (e) { toast(e.message, true); }
    }
    file.value = '';
  } });
  const drawPhotos = () => put(photos, ...st.images.map((n, i) => h('div', { class: 'ph' }, h('img', { src: imgUrl(n), alt: '' }), h('button', { type: 'button', 'aria-label': 'Quitar foto', onclick: () => { st.images.splice(i, 1); drawPhotos(); } }, '×'))),
    st.images.length < 4 && h('button', { type: 'button', class: 'ph add', 'aria-label': 'Agregar foto', onclick: () => file.click() }, '＋'));
  drawPhotos();
  const err = h('div');
  const save = h('button', { class: 'btn' }, isNew ? 'Publicar' : 'Guardar cambios');
  return h('form', { class: 'panel', style: 'max-width:680px', onsubmit: async (e) => {
    e.preventDefault(); err.replaceChildren();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(price.value) || Number(price.value) <= 0) { priceErr.textContent = 'El precio es obligatorio y solo lleva números (ej: 1500 o 25.50)'; price.focus(); return; }
    save.disabled = true;
    try {
      const body = { user_id: seller.id, title: title.value, category_id: Number(cat.value), tag_id: tag.value ? Number(tag.value) : null, price: price.value, currency: st.currency, unit: isAgro() ? st.unit : '', description: desc.value, images: st.images, visible: vis.checked };
      await api(isNew ? '/ads' : '/ads/' + ad.id, isNew ? 'POST' : 'PUT', body);
      toast(isNew ? 'Anuncio publicado' : 'Cambios guardados'); await done();
    } catch (ex) { err.replaceChildren(h('div', { class: 'alert bad' }, ex.message)); save.disabled = false; }
  } },
    h('h2', null, isNew ? 'Nuevo anuncio' : 'Editar anuncio'),
    Field('Título', title), Field('Categoría', cat),
    Field('Etiqueta de mi local', tag, '(opcional · se crean en la pestaña Etiquetas)'),
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Precio ', h('span', { class: 'hint', style: 'font-weight:400;color:var(--muted)' }, '(obligatorio, solo números)')),
      h('div', { class: 'pricebox' }, price, seg, useg), priceErr),
    Field('Descripción', desc, '(opcional)'),
    h('div', { class: 'f' }, h('div', { style: 'font-weight:700;font-size:.9rem' }, 'Fotos ', h('span', { class: 'hint', style: 'font-weight:400;color:var(--muted)' }, '(hasta 4)')), photos, file),
    h('label', { class: 'f' }, vis, 'Visible para los clientes'),
    err, h('div', { class: 'row' }, save, h('button', { type: 'button', class: 'btn alt', onclick: cancel }, 'Cancelar')));
}

// ------------------------------------------------------------------ administrador
async function Admin() {
  if (!S.me || S.me.role !== 'admin') { go('#/ingresar'); return h('div'); }
  const root = h('div');
  const st = { tab: 'users', users: [], filter: '', created: null, jobs: [], blocked: [], devices: [], editJob: null };
  const safe = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
  async function reload() { st.users = (await api('/admin/users')).users; draw(); }
  async function refreshBoot() { const b = await api('/bootstrap'); S.boot = b; }
  const genPass = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => a[n % a.length]).join(''); };

  function statusBadge(u) {
    if (u.active) return h('span', { class: 'badge ok' }, 'Activo');
    return h('span', { class: 'badge bad' }, u.enabled ? 'Vencido' : 'Deshabilitado');
  }

  function userRow(u) {
    const date = h('input', { type: 'date', value: u.expires_at || '', 'aria-label': 'Fecha de vencimiento' });
    date.addEventListener('change', safe(async () => { if (!date.value) return; await api('/admin/users/' + u.id, 'PUT', { expires_at: date.value }); await reload(); toast('Fecha actualizada'); }));
    const toggle = h('button', { class: 'btn toggle' + (u.active ? ' ghost-danger' : ''), onclick: safe(async () => {
      if (u.active) { if (!confirm(`¿Deshabilitar a ${u.business_name}? Pierde el acceso y sus anuncios se verán en gris.`)) return; await api('/admin/users/' + u.id, 'PUT', { enabled: false }); toast('Deshabilitado'); }
      else { const body = { enabled: true }; if (date.value && date.value >= todayISO()) body.expires_at = date.value; await api('/admin/users/' + u.id, 'PUT', body); toast('Habilitado'); }
      await reload();
    }) }, u.active ? 'Deshabilitar' : 'Habilitar');
    const left = u.days_left;
    return h('div', { class: 'adm-row' },
      h('div', null, h('b', null, u.business_name + star(u.featured)), h('div', { class: 'muted small' }, `@${u.username} · ${u.locality || 'sin localidad'} · ${u.ad_count} anuncio${u.ad_count === 1 ? '' : 's'}`)),
      h('div', { class: 'row' }, statusBadge(u), h('span', { class: 'muted small' }, left == null ? '' : left >= 0 ? `${left} día${left === 1 ? '' : 's'}` : `venció hace ${-left} día${left === -1 ? '' : 's'}`)),
      h('div', { class: 'acts' }, toggle, h('label', { class: 'small row', style: 'gap:.4rem' }, 'Vence:', date),
        h('button', { class: 'btn alt sm', onclick: safe(async () => { await api('/admin/users/' + u.id, 'PUT', { extend_months: 1 }); await reload(); toast('+1 mes'); }) }, '+1 mes'),
        h('button', { class: 'btn alt sm', onclick: safe(async () => { const p = prompt(`Nueva clave para ${u.username} (mínimo 6 caracteres):`, genPass()); if (!p) return; await api('/admin/users/' + u.id, 'PUT', { password: p }); toast('Clave cambiada'); if (u.whatsapp) window.open(waLink(u.whatsapp, `Tu nueva clave de TU LOCAL es: ${p}`), '_blank', 'noopener'); }) }, 'Clave'),
        h('a', { class: 'btn alt sm', href: '#/panel/' + u.id }, 'Gestionar local')));
  }

  function usersTab() {
    const f = st.filter.toLowerCase();
    const list = st.users.filter((u) => !f || (u.business_name + ' ' + u.username + ' ' + (u.locality || '')).toLowerCase().includes(f));
    const s = h('input', { type: 'search', value: st.filter, placeholder: 'Buscar vendedor…', 'aria-label': 'Buscar vendedor', oninput: (e) => { st.filter = e.target.value; clearTimeout(s._t); s._t = setTimeout(() => { draw(); const n = root.querySelector('input[type=search]'); n && (n.focus(), n.setSelectionRange(99, 99)); }, 250); } });
    const act = st.users.filter((u) => u.active).length;
    return h('div', null, h('div', { class: 'row', style: 'margin-bottom:.8rem' }, h('div', { class: 'grow' }, h('h2', { style: 'margin:0' }, `Vendedores (${st.users.length})`), h('span', { class: 'muted small' }, `${act} activos · ${st.users.length - act} sin acceso`)), h('div', { style: 'min-width:220px' }, s)),
      list.length ? h('div', { class: 'panel', style: 'padding:0' }, list.map(userRow)) : Empty('👥', st.users.length ? 'Sin resultados' : 'Aún no hay vendedores', 'Crea el primero en la pestaña «Nuevo vendedor».'));
  }

  function newTab() {
    if (st.created) {
      const c = st.created;
      const text = `Hola, tu cuenta en TU LOCAL está lista.\nEntra en: ${location.origin}/#/ingresar\nUsuario: ${c.username}\nClave: ${c.password}\nTu cuenta está activa hasta el ${fmtDate(c.expires_at)}.`;
      return h('div', { class: 'panel', style: 'max-width:560px' }, h('div', { class: 'alert ok' }, '✅ Cuenta creada'), h('pre', { style: 'white-space:pre-wrap;background:var(--bg);padding:.8rem;border-radius:10px;font:inherit' }, text),
        h('div', { class: 'row' }, c.whatsapp && h('a', { class: 'btn wa', href: waLink(c.whatsapp, text), target: '_blank', rel: 'noopener' }, 'Enviar por WhatsApp'),
          h('button', { class: 'btn alt', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Copiado')).catch(() => toast('No se pudo copiar', true)) }, 'Copiar'),
          h('button', { class: 'btn alt', onclick: () => { st.created = null; draw(); } }, 'Crear otro')));
    }
    const biz = h('input', { required: true, maxlength: 60, placeholder: 'Ej: Bodega La Esquina' });
    const user = h('input', { required: true, maxlength: 30, autocapitalize: 'none', spellcheck: 'false', placeholder: 'Ej: bodegalaesquina' });
    const pass = h('input', { required: true, minlength: 6, value: genPass() });
    const loc = h('select', { required: true }, ...Opts(S.boot.localities, '', 'Elige…'));
    const wa = h('input', { inputmode: 'tel', placeholder: 'Ej: 53555123' });
    const months = h('input', { type: 'number', min: 1, max: 60, value: 1 });
    const date = h('input', { type: 'date', min: todayISO() });
    return h('form', { class: 'panel', style: 'max-width:560px', onsubmit: safe(async (e) => {
      e.preventDefault();
      const body = { business_name: biz.value, username: user.value.trim(), password: pass.value, locality_id: Number(loc.value), whatsapp: wa.value };
      if (date.value) body.expires_at = date.value; else body.months = Number(months.value);
      const r = await api('/admin/users', 'POST', body);
      st.created = { username: body.username, password: body.password, expires_at: r.expires_at, whatsapp: wa.value.replace(/\D/g, '').replace(/^(5\d{7})$/, '53$1') };
      await reload();
    }) }, h('h2', null, 'Nuevo vendedor'),
      Field('Nombre del local', biz), Field('Localidad', loc), Field('WhatsApp del vendedor', wa, '(para enviarle sus datos)'),
      Field('Usuario', user), h('div', { class: 'row', style: 'align-items:flex-end' }, h('div', { class: 'grow' }, Field('Clave', pass)), h('button', { type: 'button', class: 'btn alt sm', style: 'margin-bottom:.9rem', onclick: () => { pass.value = genPass(); } }, 'Generar')),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, Field('Meses de acceso', months)), h('div', { class: 'grow' }, Field('…o fecha de vencimiento', date))),
      h('button', { class: 'btn' }, 'Crear cuenta'));
  }

  function listTab(kind, label, withIcon) {
    const items = kind === 'localities' ? S.boot.localities : catFlat(S.boot.categories).map((x) => ({ ...x.raw, depth: x.depth }));
    const parentSel = withIcon && h('select', { 'aria-label': 'Dentro de', style: 'max-width:220px' }, h('option', { value: '' }, 'Categoría principal'), ...catFlat(S.boot.categories).map((x) => h('option', { value: x.id }, 'Dentro de: ' + x.name)));
    const inp = h('input', { required: true, maxlength: 40, placeholder: withIcon ? 'Nombre de la categoría' : 'Nombre de la localidad' });
    const ico = withIcon && h('input', { maxlength: 4, placeholder: '📦', style: 'max-width:80px', 'aria-label': 'Icono' });
    return h('div', null, h('h2', null, label),
      h('form', { class: 'row', style: 'margin-bottom:1rem', onsubmit: safe(async (e) => { e.preventDefault(); await api('/admin/' + kind, 'POST', { name: inp.value, icon: ico ? ico.value : undefined, parent_id: parentSel && parentSel.value ? Number(parentSel.value) : undefined }); await refreshBoot(); draw(); toast('Agregado'); }) }, ico, parentSel, h('div', { class: 'grow' }, inp), h('button', { class: 'btn' }, 'Agregar')),
      h('div', { class: 'panel' }, items.map((x) => h('div', { class: 'item' }, h('div', { class: 'info', style: x.depth ? `padding-left:${x.depth * 1.4}rem` : '' }, h('b', null, (x.depth ? '↳ ' : '') + (x.icon ? x.icon + ' ' : '') + x.name)),
        h('button', { class: 'btn alt sm', onclick: safe(async () => { const n = prompt('Nuevo nombre:', x.name); if (n && n.trim()) { await api(`/admin/${kind}/${x.id}`, 'PUT', { name: n }); await refreshBoot(); draw(); } }) }, 'Renombrar'),
        h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm(`¿Borrar «${x.name}»?`)) return; await api(`/admin/${kind}/${x.id}`, 'DELETE'); await refreshBoot(); draw(); }) }, 'Borrar')))));
  }

  async function loadJobs() { const d = await api('/admin/jobs'); st.jobs = d.jobs; st.blocked = d.blocked; st.devices = d.devices; }
  function jobsTab() {
    const num = h('input', { inputmode: 'tel', required: true, placeholder: 'Número de WhatsApp. Ej: 53555123' });
    const note = h('input', { maxlength: 100, placeholder: 'Motivo (opcional)' });
    const block = safe(async (number, why) => { await api('/admin/blocked', 'POST', { number, note: why || '' }); await loadJobs(); draw(); toast('Número bloqueado'); });
    const unblock = safe(async (number) => { await api('/admin/blocked/' + number, 'DELETE'); await loadJobs(); draw(); toast('Número desbloqueado'); });
    const safe0 = (fn) => fn;
    const blockDev = safe(async (j) => { if (!confirm(`¿Bloquear la HUELLA del dispositivo que envió «${j.title}»? No podrá publicar empleos desde ese dispositivo (aunque cambie de número). Podrás desbloquearla cuando quieras.`)) return; await api('/admin/jobs/' + j.id + '/block-device', 'POST', { note: 'Bloqueada desde: ' + j.title.slice(0, 40) }); await loadJobs(); draw(); toast('Huella bloqueada'); });
    const unblockDev = safe(async (id) => { await api('/admin/devices/' + id, 'DELETE'); await loadJobs(); draw(); toast('Huella desbloqueada (queda en el historial)'); });
    const forgetDev = safe(async (d) => { if (!confirm(`¿Borrar la huella #${d.id} del historial? Se elimina por completo y, si ese dispositivo vuelve a publicar, ya no saldrá el aviso de incidencia.`)) return; await api('/admin/devices/' + d.id + '/forget', 'POST', {}); await loadJobs(); draw(); toast('Huella borrada del historial'); });
    const reblockDev = safe(async (id) => { await api('/admin/devices/' + id + '/block', 'POST', {}); await loadJobs(); draw(); toast('Huella bloqueada de nuevo'); });
    const flags = (j) => [j.device_blocked ? '🚫 huella bloqueada' : '', j.incidents && !j.device_blocked ? `⚠ esta huella ya tuvo ${j.incidents} incidencia${j.incidents === 1 ? '' : 's'} (desbloqueada)` : '', j.incidents && j.device_blocked ? `⚠ ${j.incidents} incidencia${j.incidents === 1 ? '' : 's'} en total` : ''].filter(Boolean).join(' · ');
    const pending = st.jobs.filter((j) => !j.approved), live = st.jobs.filter((j) => j.approved);
    return h('div', null,
      h('div', { class: 'panel', style: 'margin-bottom:1rem;border-color:var(--accent)' }, h('h2', null, `⏳ En espera de aprobación (${pending.length})`),
        h('p', { class: 'muted small' }, 'Los empleos de personas sin cuenta no se publican hasta que los apruebes. Al aprobarlos empiezan sus 15 días.'),
        pending.length ? pending.map((j) => st.editJob === j.id ? AdminJobEdit(j, safe0(async (body) => { await api('/admin/jobs/' + j.id, 'PUT', body); st.editJob = null; await loadJobs(); draw(); toast('Cambios guardados'); }), () => { st.editJob = null; draw(); }) : h('div', { class: 'item' },
          h('div', { class: 'info' }, h('b', null, j.title), h('div', { class: 'muted small' }, `${JOB_KINDS[j.kind]} · ${j.whatsapp}${j.blocked ? ' (número bloqueado)' : ''} · ${j.value != null ? money(j.value) + ' ' + j.currency + ' · ' : ''}${ago(j.created_at)}`), flags(j) && h('div', { class: 'small', style: 'color:var(--bad);font-weight:700' }, flags(j)), h('div', { class: 'small', style: 'overflow-wrap:anywhere' }, j.description)),
          h('button', { class: 'btn alt sm', onclick: () => { st.editJob = j.id; draw(); } }, '✏️ Editar'),
          h('button', { class: 'btn sm', onclick: safe(async () => { await api('/admin/jobs/' + j.id + '/approve', 'POST', {}); await loadJobs(); draw(); toast('Empleo aprobado y publicado'); }) }, '✔ Aprobar'),
          h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm('¿Rechazar este empleo? No se publicará.')) return; await api('/jobs/' + j.id, 'DELETE', {}); await loadJobs(); draw(); toast('Rechazado'); }) }, 'Rechazar'),
          j.blocked ? h('button', { class: 'btn alt sm', onclick: () => unblock(j.whatsapp) }, 'Desbloquear número') : h('button', { class: 'btn ghost-danger sm', onclick: () => { if (confirm(`¿Bloquear el número ${j.whatsapp} para que no pueda publicar en Empleos?`)) block(j.whatsapp, 'Bloqueado desde: ' + j.title.slice(0, 40)); } }, 'Bloquear número'),
          j.has_device ? (j.device_blocked ? h('button', { class: 'btn alt sm', onclick: () => { unblockDev(j.device_block_id); } }, 'Desbloquear huella') : h('button', { class: 'btn ghost-danger sm', onclick: () => blockDev(j) }, 'Bloquear huella')) : h('span', { class: 'muted small' }, 'sin huella')))
          : h('div', { class: 'muted small' }, 'No hay empleos esperando aprobación.')),
      h('div', { class: 'panel', style: 'margin-bottom:1rem' }, h('h2', null, `Números bloqueados en Empleos (${st.blocked.length})`),
        h('p', { class: 'muted small' }, 'Un número bloqueado no puede publicar empleos hasta que lo desbloquees. Sus anuncios ya publicados no se tocan (puedes borrarlos abajo).'),
        h('form', { class: 'row', style: 'margin-bottom:.6rem', onsubmit: (e) => { e.preventDefault(); block(num.value, note.value); } }, h('div', { style: 'flex:1 1 200px' }, num), h('div', { style: 'flex:1 1 200px' }, note), h('button', { class: 'btn danger' }, 'Bloquear')),
        st.blocked.length ? st.blocked.map((b) => h('div', { class: 'item' }, h('div', { class: 'info' }, h('b', null, b.number), h('div', { class: 'muted small' }, (b.note ? b.note + ' · ' : '') + 'bloqueado el ' + fmtDate(b.created_at.slice(0, 10)))),
          h('button', { class: 'btn alt sm', onclick: () => unblock(b.number) }, 'Desbloquear'))) : h('div', { class: 'muted small' }, 'No hay números bloqueados.')),
      h('div', { class: 'panel', style: 'margin-bottom:1rem' }, h('h2', null, `Huellas de dispositivo (${st.devices.filter((d) => d.active).length} bloqueadas, ${st.devices.length} en total)`),
        h('p', { class: 'muted small' }, 'La huella es una marca invisible del dispositivo de quien publicó. Bloquearla impide publicar empleos desde ese dispositivo aunque use otro número. Al desbloquearla queda en el historial, así sabes que ya tuvo una incidencia.'),
        st.devices.length ? st.devices.map((d) => h('div', { class: 'item' },
          h('div', { class: 'info' }, h('b', null, `Huella #${d.id} `, h('span', { class: 'badge ' + (d.active ? 'bad' : 'ok') }, d.active ? 'Bloqueada' : 'Desbloqueada')),
            h('div', { class: 'muted small' }, `Empleo: «${d.job_title}» · WhatsApp ${d.whatsapp} · bloqueada el ${fmtDate(d.created_at.slice(0, 10))}${d.unblocked_at ? ' · desbloqueada el ' + fmtDate(d.unblocked_at.slice(0, 10)) : ''}`), d.note && h('div', { class: 'muted small' }, d.note)),
          d.active ? h('button', { class: 'btn alt sm', onclick: () => unblockDev(d.id) }, 'Desbloquear') : h('div', { style: 'display:flex;gap:.4rem;flex-wrap:wrap' }, h('button', { class: 'btn ghost-danger sm', onclick: () => reblockDev(d.id) }, 'Bloquear de nuevo'), h('button', { class: 'btn alt sm', onclick: () => forgetDev(d) }, 'Borrar del historial')))) : h('div', { class: 'muted small' }, 'No hay huellas bloqueadas todavía.')),
      h('h2', null, `Empleos publicados (${live.length})`), h('p', { class: 'muted small' }, 'Cualquiera puede publicar empleos. Los anuncios dejan de verse solos a los 15 días. Cada número de WhatsApp puede publicar 2 empleos cada 15 días.'),
      live.length ? h('div', { class: 'panel' }, live.map((j) => h('div', { class: 'item' },
        h('div', { class: 'info' }, h('b', null, j.title), h('div', { class: 'muted small' }, `${JOB_KINDS[j.kind]} · ${j.whatsapp}${j.blocked ? ' (bloqueado)' : ''} · ${ago(j.created_at)}${j.expired ? ' · caducado' : ''}`), h('div', { class: 'small', style: 'overflow-wrap:anywhere' }, j.description)),
        j.blocked ? h('button', { class: 'btn alt sm', onclick: () => unblock(j.whatsapp) }, 'Desbloquear número') : h('button', { class: 'btn ghost-danger sm', onclick: () => { if (confirm(`¿Bloquear el número ${j.whatsapp} para que no pueda publicar en Empleos?`)) block(j.whatsapp, 'Bloqueado desde: ' + j.title.slice(0, 40)); } }, 'Bloquear número'),
        h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { if (!confirm('¿Borrar este empleo?')) return; await api('/jobs/' + j.id, 'DELETE', {}); await loadJobs(); draw(); toast('Borrado'); }) }, 'Borrar')))) : Empty('💼', 'Aún no hay empleos publicados'));
  }

  function settingsTab() {
    const wa = h('input', { value: S.boot.admin_whatsapp, inputmode: 'tel', placeholder: 'Ej: 53555123' });
    const pw = { cur: h('input', { type: 'password', autocomplete: 'current-password' }), nw: h('input', { type: 'password', autocomplete: 'new-password', minlength: 6 }) };
    return h('div', { style: 'display:grid;gap:1rem;max-width:520px' },
      h('form', { class: 'panel', onsubmit: safe(async (e) => { e.preventDefault(); await api('/admin/settings', 'PUT', { admin_whatsapp: wa.value }); await refreshBoot(); toast('Guardado'); }) },
        h('h2', null, 'Mi WhatsApp'), h('p', { class: 'muted small' }, 'Los vendedores y visitantes usan este número para pedirte una cuenta o renovarla.'), Field('Número de WhatsApp', wa), h('button', { class: 'btn' }, 'Guardar')),
      h('form', { class: 'panel', onsubmit: safe(async (e) => { e.preventDefault(); await api('/me/password', 'POST', { current: pw.cur.value, new: pw.nw.value }); pw.cur.value = pw.nw.value = ''; toast('Clave cambiada'); }) },
        h('h2', null, 'Cambiar mi clave'), Field('Clave actual', pw.cur), Field('Clave nueva', pw.nw), h('button', { class: 'btn' }, 'Cambiar clave')));
  }

  async function loadFeat() { st.feat = await api('/admin/featured'); }
  function featTab() {
    const f = st.feat || { sellers: [], ads: [], today: todayISO() };
    const until = (iso) => (iso >= '9999' ? 'sin fecha límite' : (iso < f.today ? 'venció el ' : 'hasta el ') + fmtDate(iso));
    const dateInp = () => h('input', { type: 'date', value: (() => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10); })(), 'aria-label': 'Hasta' });
    const forever = () => h('input', { type: 'checkbox' });
    const body = (d, fv) => (fv.checked ? { forever: true } : { until: d.value });
    const done = (msg) => safe(async () => { await loadFeat(); draw(); toast(msg); });
    // --- locales
    const sSel = h('select', { 'aria-label': 'Local' }, h('option', { value: '' }, 'Elige un local…'), ...st.users.map((u) => h('option', { value: u.id }, u.business_name)));
    const sD = dateInp(), sF = forever();
    const addS = h('div', { class: 'panel', style: 'margin-bottom:1rem' }, h('h2', null, 'Locales destacados'),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:.6rem' }, sSel, h('label', { class: 'small row', style: 'gap:.4rem' }, 'Hasta:', sD), h('label', { class: 'small row', style: 'gap:.3rem' }, sF, 'Sin límite'),
        h('button', { class: 'btn sm', onclick: safe(async () => { if (!sSel.value) throw new Error('Elige un local'); await api('/admin/users/' + sSel.value + '/feature', 'POST', body(sD, sF)); await done('Local destacado')(); }) }, 'Destacar local')),
      f.sellers.length ? f.sellers.map((s) => h('div', { class: 'item' }, h('div', { class: 'info' }, h('b', null, s.business_name), h('div', { class: 'muted small' }, until(s.featured_until))),
        h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { await api('/admin/users/' + s.id + '/feature', 'POST', { clear: true }); await done('Quitado de destacados')(); }) }, 'Quitar'))) : h('div', { class: 'muted small', style: 'margin-top:.6rem' }, 'No hay locales destacados.'));
    // --- anuncios
    const aSel = h('select', { 'aria-label': 'Local del anuncio' }, h('option', { value: '' }, 'Local…'), ...st.users.map((u) => h('option', { value: u.id }, u.business_name)));
    const adSel = h('select', { 'aria-label': 'Anuncio' }, h('option', { value: '' }, 'Elige primero un local'));
    aSel.addEventListener('change', safe(async () => {
      adSel.replaceChildren(h('option', { value: '' }, 'Anuncio…'));
      if (!aSel.value) return;
      const d = await api('/ads?seller=' + aSel.value);
      adSel.replaceChildren(h('option', { value: '' }, d.ads.length ? 'Anuncio…' : 'Este local no tiene anuncios'), ...d.ads.map((x) => h('option', { value: x.id }, x.title)));
    }));
    const aD = dateInp(), aF = forever();
    const addA = h('div', { class: 'panel' }, h('h2', null, 'Anuncios destacados (aparecen en «Lo más destacado»)'),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:.6rem' }, aSel, adSel, h('label', { class: 'small row', style: 'gap:.4rem' }, 'Hasta:', aD), h('label', { class: 'small row', style: 'gap:.3rem' }, aF, 'Sin límite'),
        h('button', { class: 'btn sm', onclick: safe(async () => { if (!adSel.value) throw new Error('Elige un anuncio'); await api('/admin/ads/' + adSel.value + '/feature', 'POST', body(aD, aF)); await done('Anuncio destacado')(); }) }, 'Destacar anuncio')),
      f.ads.length ? f.ads.map((x) => h('div', { class: 'item' }, h('div', { class: 'info' }, h('b', null, x.title), h('div', { class: 'muted small' }, `${x.business_name} · ${until(x.featured_until)}`)),
        h('button', { class: 'btn ghost-danger sm', onclick: safe(async () => { await api('/admin/ads/' + x.id + '/feature', 'POST', { clear: true }); await done('Quitado de destacados')(); }) }, 'Quitar'))) : h('div', { class: 'muted small', style: 'margin-top:.6rem' }, 'No hay anuncios destacados.'));
    return h('div', null, addS, addA);
  }

  function draw() {
    const pend = st.jobs.filter((j) => !j.approved).length;
    const tabs = [['users', 'Vendedores'], ['new', 'Nuevo vendedor'], ['loc', 'Localidades'], ['cat', 'Categorías'], ['feat', 'Destacados'], ['jobs', 'Empleos' + (pend ? ` (${pend} por aprobar)` : '')], ['set', 'Ajustes']];
    const body = { users: usersTab, new: newTab, loc: () => listTab('localities', 'Localidades'), cat: () => listTab('categories', 'Categorías', true), feat: featTab, jobs: jobsTab, set: settingsTab }[st.tab]();
    root.replaceChildren(h('h1', { style: 'font-size:1.8rem' }, 'Panel del administrador'),
      h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { class: st.tab === k ? 'on' : '', role: 'tab', onclick: safe(async () => { st.tab = k; if (k === 'jobs') await loadJobs(); if (k === 'feat') await loadFeat(); draw(); }) }, l))), body);
  }
  await reload();
  await loadJobs().catch(() => {}); draw();
  return root;
}

// ------------------------------------------------------------------ router
function parseHash() {
  const raw = location.hash.slice(1) || '/';
  const [path, query] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), q: Object.fromEntries(new URLSearchParams(query || '')) };
}

async function render() {
  const token = ++renderToken;
  navCount++;
  const { parts, q } = parseHash();
  const [r, arg] = parts;
  const routes = {
    undefined: () => Home(), anuncios: () => Listing(q), locales: () => Shops(q), destacados: () => Featured(), local: () => Shop(arg), anuncio: () => AdPage(arg),
    empleos: () => Jobs(q), ingresar: () => Login(), panel: () => Panel(arg), admin: () => Admin(),
  };
  app.replaceChildren(Shell(Skeletons(4), r));
  let view;
  try { view = await (routes[r] || (() => Empty('🤷', 'Página no encontrada', null, h('a', { class: 'btn', href: '#/' }, 'Ir al inicio')))) (); }
  catch (e) {
    if (e.status === 401 && S.me) { S.me = null; return render(); }
    view = Empty(e.status === 404 ? '🤷' : '⚠️', e.status === 404 ? 'No encontrado' : 'Algo salió mal', e.message, h('a', { class: 'btn', href: '#/' }, 'Ir al inicio'));
  }
  if (token !== renderToken) return;
  app.replaceChildren(Shell(view, r));
  window.scrollTo(0, 0);
}

(async function start() {
  try { S.boot = await api('/bootstrap'); S.me = S.boot.me; }
  catch (e) { app.replaceChildren(h('p', { style: 'padding:2rem' }, 'No se pudo cargar TU LOCAL. ' + e.message)); return; }
  window.addEventListener('hashchange', render);
  render();
  welcome();
})();
