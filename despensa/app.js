/* Mi Despensa: inventario de alimentos por casa y por caja.
   Casa (lugares) → Caja (cajas) → Producto guardado (lotes).
   Cada compra es un lote aparte, porque cada una tiene su propia fecha. */
'use strict';

const STORAGE_KEY = 'despensa.datos.v1';
const COLS = ['lugares', 'cajas', 'lotes'];
const DIAS_AVISO = 30;        // avisar un mes antes del vencimiento
const MESES_REVISION = 6;     // revisar cada caja cada 6 meses
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'];
const UNIDADES = [['und', 'Unid.'], ['kg', 'Kilos'], ['g', 'Gramos'], ['L', 'Litros']];
// Categoría y palabras que la delatan (sin tildes). Gana la primera que coincide.
const CATEGORIAS = [
  ['Aceites', /\baceite/],
  ['Atún y conservas', /\b(atun|conserva|durazno|sardina|caballa|filete|enlatad|lata|mermelada)/],
  ['Leche y lácteos', /\b(leche|yogur|queso|mantequilla|crema)/],
  ['Harinas y fideos', /\b(harina|fideo|tallarin|pasta|semola|maicena|chuno|avena|galleta)/],
  ['Líquidos y botellas', /\b(agua|gaseosa|vinagre|sillao|salsa|vino|pisco|jugo|nectar|botella|bebida|cerveza)/],
  ['Granel', /\b(arroz|haba|lenteja|frijol|frejol|garbanzo|pallar|arveja|azucar|sal|quinua|trigo|maiz|cancha|mote|morron|menestra|kiwicha|mani|pasa)/],
  ['Otros', null]
];

/* ---------- utilidades ---------- */
const $ = (s, el = document) => el.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const fechaStr = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hoy = () => fechaStr(new Date());
const parseFecha = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const diasEntre = (a, b) => Math.round((parseFecha(b) - parseFecha(a)) / 86400000);
const sumarDias = (s, n) => { const d = parseFecha(s); d.setDate(d.getDate() + n); return fechaStr(d); };
function sumarMeses(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const ultimo = new Date(y, m + n, 0).getDate();
  return fechaStr(new Date(y, m - 1 + n, Math.min(d, ultimo)));
}
const fechaCorta = s => { const d = parseFecha(s); return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`; };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
function duracion(dias) {
  if (dias < 60) return plural(dias, 'día', 'días');
  const meses = Math.floor(dias / 30.44);
  if (meses < 24) return plural(meses, 'mes', 'meses');
  return plural(Math.floor(dias / 365.25), 'año', 'años');
}
const redondear = n => Math.round(n * 1000) / 1000;
function numero(v) { const n = Number(String(v).trim().replace(',', '.')); return Number.isFinite(n) ? redondear(n) : NaN; }
const nf = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 3 });
const cantidadTxt = l => l.unidad === 'und' ? `${nf.format(l.cantidad)} ${l.cantidad === 1 ? 'unidad' : 'unidades'}` : `${nf.format(l.cantidad)} ${l.unidad}`;
const categoriaDe = nombre => { const n = norm(nombre); return (CATEGORIAS.find(([, re]) => re && re.test(n)) || ['Otros'])[0]; };

/* ---------- datos ---------- */
// sucios: cambios que la nube todavía no confirmó ('col/id' → momento del cambio)
// vinculo: despensa de la nube a la que pertenecen estos datos
const nuevoDb = () => ({ version: 1, lugares: [], cajas: [], lotes: [], sucios: {}, vinculo: null });
function normalizar(d) {
  const r = { ...nuevoDb(), ...(d && typeof d === 'object' ? d : {}) };
  COLS.forEach(c => { if (!Array.isArray(r[c])) r[c] = []; });
  if (!r.sucios || typeof r.sucios !== 'object') r.sucios = {};
  return r;
}
function cargar() {
  try { return normalizar(JSON.parse(localStorage.getItem(STORAGE_KEY))); }
  catch (e) { console.warn('No se pudieron leer los datos', e); return nuevoDb(); }
}
function guardarLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); }
  catch (e) { toast('No se pudo guardar en este dispositivo: falta espacio'); }
}
let db = cargar();
function subir() { guardarLocal(); if (window.Sync) window.Sync.empujar(); }
function poner(col, item) {
  const ahora = new Date().toISOString();
  const nuevo = { ...item, actualizado: ahora };
  const i = db[col].findIndex(x => x.id === item.id);
  if (i >= 0) db[col][i] = nuevo; else db[col].push(nuevo);
  db.sucios[col + '/' + item.id] = ahora;
}
function quitar(col, id) {
  db[col] = db[col].filter(x => x.id !== id);
  db.sucios[col + '/' + id] = new Date().toISOString();
}
const buscar = (col, id) => db[col].find(x => x.id === id);

const estado = { tab: 'avisos', casa: leerPref('casa') || '', caja: null, busqueda: '', categoria: '' };
function leerPref(k) { try { return localStorage.getItem('despensa.' + k); } catch (e) { return null; } }
function guardarPref(k, v) { try { localStorage.setItem('despensa.' + k, v); } catch (e) { /* nada */ } }

/* ---------- lógica ---------- */
const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true });
const lugares = () => [...db.lugares].sort(porNombre);
const cajasDe = casa => db.cajas.filter(c => !casa || c.lugarId === casa).sort(porNombre);
// Primero lo que vence antes; lo que no tiene vencimiento, por lo más antiguo
const ordenLotes = (a, b) => (a.vence || '9999').localeCompare(b.vence || '9999') || a.compra.localeCompare(b.compra) || a.producto.localeCompare(b.producto, 'es');
const lotesDe = cajaId => db.lotes.filter(l => l.cajaId === cajaId).sort(ordenLotes);
function lotesVisibles() {
  const ids = new Set(cajasDe(estado.casa).map(c => c.id));
  return db.lotes.filter(l => ids.has(l.cajaId)).sort(ordenLotes);
}
const diasPara = l => diasEntre(hoy(), l.vence);
const proximaRevision = c => sumarMeses(c.revisada, MESES_REVISION);
const tocaRevisar = c => proximaRevision(c) <= hoy() && db.lotes.some(l => l.cajaId === c.id);
function ubicacion(l) {
  const c = buscar('cajas', l.cajaId); if (!c) return '';
  const lu = buscar('lugares', c.lugarId);
  return c.nombre + (lu ? ' · ' + lu.nombre : '');
}

/* ---------- piezas ---------- */
function badge(l) {
  if (!l.vence) return `<span class="badge">Sin vencimiento</span>`;
  const d = diasPara(l);
  if (d < 0) return `<span class="badge vencido">Venció hace ${duracion(-d)}</span>`;
  if (d === 0) return `<span class="badge vencido">Vence hoy</span>`;
  return `<span class="badge ${d <= DIAS_AVISO ? 'pronto' : 'bien'}">Vence en ${duracion(d)} · ${fechaCorta(l.vence)}</span>`;
}
function guardadoTxt(l) {
  const d = Math.max(0, diasEntre(l.compra, hoy()));
  return `Comprado ${l.compraAprox ? 'aprox. ' : ''}${d === 0 ? 'hoy' : 'hace ' + duracion(d)}`;
}
function filaLote(l, conUbicacion) {
  return `<div class="fila"><button class="fila-main" data-action="editar-lote" data-id="${esc(l.id)}">
      <strong>${esc(l.producto)}</strong>
      <span>${esc(cantidadTxt(l))}${l.nota ? ' · ' + esc(l.nota) : ''}</span>
      <span class="muted small">${conUbicacion ? esc(ubicacion(l)) + ' · ' : ''}${guardadoTxt(l)}</span>
      ${badge(l)}
    </button><button class="btn-sm" data-action="usar" data-id="${esc(l.id)}" aria-label="Usar ${esc(l.producto)}">Usar</button></div>`;
}
const seccion = (titulo, filas, extra = '') => `<section><div class="sec-head"><h2>${titulo}</h2>${extra}</div><div class="lista">${filas}</div></section>`;
const vacio = (texto, boton = '') => `<div class="vacio"><p>${texto}</p>${boton}</div>`;
const opciones = (lista, valor) => lista.map(([v, t]) => `<option value="${esc(v)}"${v === valor ? ' selected' : ''}>${esc(t)}</option>`).join('');
const segmento = (nombre, lista, valor) => `<div class="segmento">${lista.map(([v, t]) => `<label><input type="radio" name="${nombre}" value="${v}"${v === valor ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
// Recordatorio en Google Calendar: suena aunque esta app esté cerrada
function enlaceCalendar(titulo, fecha, detalle, cadaMeses) {
  const f = (fecha < hoy() ? sumarDias(hoy(), 1) : fecha).replace(/-/g, '');
  const p = new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates: `${f}T090000/${f}T091500`, details: detalle });
  if (cadaMeses) p.set('recur', `RRULE:FREQ=MONTHLY;INTERVAL=${cadaMeses}`);
  return 'https://calendar.google.com/calendar/render?' + p;
}

/* ---------- vistas ---------- */
function vistaBienvenida() {
  return `<div class="bloque"><h2>¿En qué casas guardas comida?</h2>
      <p class="muted">Escribe el nombre de cada casa. Luego podrás agregar más.</p>
      <form id="fBienvenida">
        <label class="lbl">Primera casa<input name="casa1" required maxlength="40" autocomplete="off"></label>
        <label class="lbl">Segunda casa <input name="casa2" maxlength="40" autocomplete="off" placeholder="Opcional"></label>
        <button class="btn primary">Empezar</button>
      </form></div>
    <div class="bloque"><h2>¿Tu familia ya usa Mi Despensa?</h2>
      <p class="muted">Pide que agreguen tu correo en Ajustes y entra con tu cuenta. Verás la misma despensa.</p>
      <button class="btn ghost" data-action="sync-entrar">Entrar con Google</button>
      <p class="small muted" id="syncTexto">${esc(window.Sync ? window.Sync.texto : '')}</p></div>`;
}
function vistaAvisos() {
  const lotes = lotesVisibles();
  if (!lotes.length) {
    return vacio(db.cajas.length ? 'Aún no hay productos guardados aquí.' : 'Empieza creando tu primera caja.',
      db.cajas.length ? '' : '<button class="btn primary" data-action="nueva-caja">Crear una caja</button>');
  }
  const conFecha = lotes.filter(l => l.vence);
  const vencidos = conFecha.filter(l => diasPara(l) < 0);
  const pronto = conFecha.filter(l => diasPara(l) >= 0 && diasPara(l) <= DIAS_AVISO);
  const revisar = cajasDe(estado.casa).filter(tocaRevisar);
  let h = '';
  if (vencidos.length) h += seccion('Ya vencieron', vencidos.map(l => filaLote(l, true)).join(''));
  if (pronto.length) h += seccion('Vencen en los próximos 30 días', pronto.map(l => filaLote(l, true)).join(''));
  if (revisar.length) {
    h += seccion('Cajas por revisar', revisar.map(c => {
      const viejos = lotesDe(c.id).filter(l => !l.vence).slice(0, 3);
      return `<div class="fila"><button class="fila-main" data-action="abrir-caja" data-id="${esc(c.id)}"><strong>${esc(c.nombre)}</strong>
        <span class="muted small">${esc((buscar('lugares', c.lugarId) || {}).nombre || '')} · última revisión hace ${duracion(diasEntre(c.revisada, hoy()))}</span>
        ${viejos.length ? `<span class="small">Sin vencimiento: ${viejos.map(l => `${esc(l.producto)} (${guardadoTxt(l).toLowerCase()})`).join(', ')}</span>` : ''}
        </button><button class="btn-sm" data-action="revisada" data-id="${esc(c.id)}">Ya revisé</button></div>`;
    }).join(''));
  }
  if (!h) h = `<div class="bloque"><h2>Todo en orden</h2><p class="muted">Nada vence en los próximos 30 días y no hay cajas por revisar.</p></div>`;
  const sig = conFecha.filter(l => diasPara(l) > DIAS_AVISO).slice(0, 5);
  if (sig.length) h += seccion('Los siguientes en vencer', sig.map(l => filaLote(l, true)).join(''));
  return h;
}
function vistaCajas() {
  const casas = lugares().filter(l => !estado.casa || l.id === estado.casa);
  return casas.map(lu => {
    const cajas = cajasDe(lu.id);
    const filas = cajas.map(c => {
      const ls = lotesDe(c.id);
      const venc = ls.filter(l => l.vence && diasPara(l) < 0).length;
      const pron = ls.filter(l => l.vence && diasPara(l) >= 0 && diasPara(l) <= DIAS_AVISO).length;
      const nombres = [...new Set(ls.map(l => l.producto))];
      return `<div class="fila"><button class="fila-main" data-action="abrir-caja" data-id="${esc(c.id)}"><strong>${esc(c.nombre)}</strong>
        <span class="muted small">${ls.length ? esc(nombres.slice(0, 4).join(', ')) + (nombres.length > 4 ? ` y ${nombres.length - 4} más` : '') : 'Vacía'}</span>
        ${venc ? `<span class="badge vencido">${plural(venc, 'vencido', 'vencidos')}</span> ` : ''}${pron ? `<span class="badge pronto">${pron} por vencer</span> ` : ''}${tocaRevisar(c) ? '<span class="badge pronto">Toca revisar</span>' : ''}
        </button></div>`;
    }).join('');
    const btn = `<button class="link" data-action="nueva-caja" data-lugar="${esc(lu.id)}">+ Nueva caja</button>`;
    return seccion(esc(lu.nombre), filas || vacio('Todavía no hay cajas en esta casa.'), btn);
  }).join('');
}
function vistaCaja(c) {
  const ls = lotesDe(c.id);
  const lu = buscar('lugares', c.lugarId);
  return `<section><div class="lista">${ls.length ? ls.map(l => filaLote(l)).join('') : vacio('Esta caja está vacía. Toca “+ Producto” para guardar algo.')}</div></section>
    <div class="bloque"><h2>Revisión cada ${MESES_REVISION} meses</h2>
      <p class="muted">Última: ${fechaCorta(c.revisada)}. Próxima: ${fechaCorta(proximaRevision(c))}.</p>
      <div class="acciones"><button class="btn primary" data-action="revisada" data-id="${esc(c.id)}">Ya revisé esta caja</button>
      <a class="btn ghost" target="_blank" rel="noopener" href="${esc(enlaceCalendar(`Revisar ${c.nombre}${lu ? ' (' + lu.nombre + ')' : ''}`, proximaRevision(c), 'Revisar los alimentos guardados en esta caja.', MESES_REVISION))}">Recordar en Google Calendar</a></div></div>
    <button class="btn ghost" data-action="editar-caja" data-id="${esc(c.id)}">Cambiar nombre o casa de la caja</button>`;
}
function vistaProductos() {
  const cats = CATEGORIAS.map(([c]) => c).filter(c => lotesVisibles().some(l => l.categoria === c));
  if (estado.categoria && !cats.includes(estado.categoria)) estado.categoria = '';
  return `<input type="search" id="busqueda" placeholder="Buscar: habas, atún…" aria-label="Buscar producto" value="${esc(estado.busqueda)}" autocomplete="off">
    ${cats.length ? `<label class="lbl">Tipo de producto<select id="filtroCat">${opciones([['', 'Todos'], ...cats.map(c => [c, c])], estado.categoria)}</select></label>` : ''}
    <div id="resultados">${resultados()}</div>`;
}
function totales(ls) {
  const t = {};
  ls.forEach(l => { const [u, n] = l.unidad === 'g' ? ['kg', l.cantidad / 1000] : [l.unidad, l.cantidad]; t[u] = (t[u] || 0) + n; });
  return Object.entries(t).map(([unidad, n]) => unidad === 'kg' && n < 1 ? cantidadTxt({ unidad: 'g', cantidad: redondear(n * 1000) }) : cantidadTxt({ unidad, cantidad: redondear(n) })).join(' + ');
}
function resultados() {
  const q = norm(estado.busqueda);
  const ls = lotesVisibles().filter(l => (!estado.categoria || l.categoria === estado.categoria) && (!q || norm(l.producto + ' ' + (l.nota || '')).includes(q)));
  if (!ls.length) return vacio(q || estado.categoria ? 'No hay productos que coincidan.' : 'Aún no hay productos guardados.');
  const grupos = new Map();
  ls.forEach(l => { const k = norm(l.producto); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(l); });
  return [...grupos.values()].sort((a, b) => a[0].producto.localeCompare(b[0].producto, 'es')).map(g =>
    `<div style="margin-bottom:18px">${seccion(esc(g[0].producto), g.map(l => filaLote(l, true)).join(''), `<span class="muted">Total: ${esc(totales(g))}</span>`)}</div>`).join('');
}
function vistaAjustes() {
  const filas = lugares().map(l => `<div class="fila"><span class="fila-main"><strong>${esc(l.nombre)}</strong><span class="muted small">${plural(cajasDe(l.id).length, 'caja', 'cajas')}</span></span>
    <button class="btn-sm" data-action="editar-casa" data-id="${esc(l.id)}">Editar</button></div>`).join('');
  return `<div class="bloque" id="bloqueSync">${window.Sync ? window.Sync.html() : '<h2>Compartir con la familia</h2><p class="muted">Necesitas internet la primera vez para activar esta opción.</p>'}</div>
    ${seccion('Casas', filas, '<button class="link" data-action="nueva-casa">+ Nueva casa</button>')}
    <div class="bloque"><h2>Copia de seguridad</h2><p class="muted">Descarga un archivo con todo tu inventario o recupera uno anterior.</p>
      <div class="acciones"><button class="btn ghost" data-action="exportar">Descargar copia</button><button class="btn ghost" data-action="importar">Recuperar copia</button></div>
      <input type="file" id="archivo" accept=".json,application/json" hidden></div>`;
}
function render() {
  const sinCasas = !db.lugares.length;
  if (estado.casa && !buscar('lugares', estado.casa)) estado.casa = '';
  let caja = estado.caja && buscar('cajas', estado.caja);
  if (estado.caja && !caja) estado.caja = null;
  const enAjustes = estado.tab === 'ajustes';
  $('#titulo').textContent = enAjustes ? 'Ajustes' : caja ? caja.nombre : 'Mi Despensa';
  $('#volver').hidden = !(caja || enAjustes);
  $('#btnAjustes').hidden = enAjustes || (sinCasas && !(window.Sync && window.Sync.conectado));
  $('#fab').hidden = sinCasas || enAjustes;
  $('#tabs').hidden = sinCasas;
  document.querySelectorAll('#tabs button').forEach(b => {
    const act = b.dataset.tab === estado.tab;
    b.classList.toggle('activo', act);
    if (act) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('#casas').innerHTML = (sinCasas || enAjustes || caja || db.lugares.length < 2) ? '' :
    [{ id: '', nombre: 'Todas' }, ...lugares()].map(l => `<button class="pill${l.id === estado.casa ? ' activo' : ''}" aria-pressed="${l.id === estado.casa}" data-action="casa" data-id="${esc(l.id)}">${esc(l.nombre)}</button>`).join('');
  $('#vista').innerHTML = enAjustes ? vistaAjustes() : sinCasas ? vistaBienvenida() : caja ? vistaCaja(caja)
    : { avisos: vistaAvisos, cajas: vistaCajas, productos: vistaProductos }[estado.tab]();
}

/* ---------- formularios ---------- */
function formLote(l, cajaId) {
  const nuevo = !l;
  l = l || { cajaId: cajaId || leerPref('ultimaCaja') || '', producto: '', cantidad: '', unidad: 'und', categoria: '', compra: hoy(), vence: '' };
  const visibles = lugares().map(lu => `<optgroup label="${esc(lu.nombre)}">${opciones(cajasDe(lu.id).map(c => [c.id, c.nombre]), l.cajaId)}</optgroup>`).join('');
  const conocidos = [...new Set(db.lotes.map(x => x.producto))].sort();
  return `<h2>${nuevo ? 'Guardar un producto' : 'Editar producto'}</h2>
  <form id="fLote" data-id="${esc(l.id || '')}"${nuevo ? '' : ' data-manual="1"'}>
    <label class="lbl">Caja<select name="cajaId" required>${visibles}</select></label>
    <label class="lbl">Producto<input name="producto" list="conocidos" value="${esc(l.producto)}" required maxlength="80" autocomplete="off" placeholder="Habas enteras"></label>
    <datalist id="conocidos">${conocidos.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <label class="lbl">Cantidad<input name="cantidad" value="${l.cantidad === '' ? '' : esc(String(l.cantidad).replace('.', ','))}" inputmode="decimal" required autocomplete="off" placeholder="0"></label>
    <fieldset><legend>Medida</legend>${segmento('unidad', UNIDADES, l.unidad)}</fieldset>
    <label class="lbl">Tipo de producto<select name="categoria">${opciones(CATEGORIAS.map(([c]) => [c, c]), l.categoria || 'Otros')}</select></label>
    <fieldset><legend>¿Tiene fecha de vencimiento?</legend>${segmento('tieneVence', [['si', 'Sí'], ['no', 'No tiene']], nuevo || l.vence ? 'si' : 'no')}</fieldset>
    <label class="lbl" id="campoVence">Vence el<input type="date" name="vence" value="${esc(l.vence || '')}"><small>Si el envase solo dice mes y año, pon el último día de ese mes.</small></label>
    <label class="lbl">Comprado el<input type="date" name="compra" value="${esc(l.compra)}" max="${hoy()}" required></label>
    <label class="check"><input type="checkbox" name="compraAprox"${l.compraAprox ? ' checked' : ''}> No recuerdo la fecha exacta</label>
    <label class="lbl">Marca o tamaño<input name="nota" value="${esc(l.nota || '')}" maxlength="80" autocomplete="off" placeholder="Opcional: botella de 1 L"></label>
    <div class="acciones"><button class="btn primary" value="cerrar">Guardar</button>
    ${nuevo ? '<button class="btn ghost" value="otro">Guardar y agregar otro</button>' : ''}</div>
    ${nuevo ? '' : `${l.vence ? `<a class="btn ghost" target="_blank" rel="noopener" href="${esc(enlaceCalendar('Por vencer: ' + l.producto, sumarDias(l.vence, -DIAS_AVISO), `Vence el ${fechaCorta(l.vence)}. Está en ${ubicacion(l)}.`))}">Recordar en Google Calendar</a>` : ''}
      <button type="button" class="btn peligro" data-action="borrar-lote" data-id="${esc(l.id)}">Eliminar</button>`}
  </form>`;
}
function ajustarFormLote(f) {
  const con = f.tieneVence.value === 'si';
  $('#campoVence').hidden = !con;
  f.vence.required = con;
}
function formUsar(l) {
  const peso = l.unidad === 'kg' || l.unidad === 'g';
  return `<h2>Usar ${esc(l.producto)}</h2><p class="muted">Quedan ${esc(cantidadTxt(l))} en ${esc(ubicacion(l))}.</p>
  <form id="fUsar" data-id="${esc(l.id)}">
    <label class="lbl">¿Cuánto usaste?<input name="cantidad" inputmode="decimal" required autocomplete="off" value="${l.unidad === 'und' ? 1 : ''}" placeholder="0"></label>
    ${peso ? `<fieldset><legend>Medida</legend>${segmento('unidad', [['kg', 'Kilos'], ['g', 'Gramos']], l.unidad)}</fieldset>` : ''}
    <div class="acciones"><button class="btn primary">Descontar</button><button type="button" class="btn ghost" data-action="acabado" data-id="${esc(l.id)}">Se acabó todo</button></div>
  </form>`;
}
function formCaja(c, lugarId) {
  const nueva = !c;
  c = c || { nombre: '', lugarId: lugarId || estado.casa || (lugares()[0] || {}).id };
  return `<h2>${nueva ? 'Nueva caja' : 'Editar caja'}</h2><form id="fCaja" data-id="${esc(c.id || '')}">
    <label class="lbl">Nombre<input name="nombre" value="${esc(c.nombre)}" required maxlength="60" autocomplete="off" placeholder="Caja 1 - aceites"><small>Escribe el mismo nombre en la caja para reconocerla.</small></label>
    <label class="lbl">Casa<select name="lugarId" required>${opciones(lugares().map(l => [l.id, l.nombre]), c.lugarId)}</select></label>
    <button class="btn primary">Guardar</button>
    ${nueva ? '' : `<button type="button" class="btn peligro" data-action="borrar-caja" data-id="${esc(c.id)}">Eliminar caja</button>`}</form>`;
}
function formCasa(l) {
  return `<h2>${l ? 'Editar casa' : 'Nueva casa'}</h2><form id="fCasa" data-id="${esc(l ? l.id : '')}">
    <label class="lbl">Nombre<input name="nombre" value="${esc(l ? l.nombre : '')}" required maxlength="40" autocomplete="off"></label>
    <button class="btn primary">Guardar</button>
    ${l ? `<button type="button" class="btn peligro" data-action="borrar-casa" data-id="${esc(l.id)}">Eliminar casa</button>` : ''}</form>`;
}

/* ---------- hoja, mensajes y navegación ---------- */
const sheet = $('#sheet');
function abrirSheet(html) {
  $('#sheetBody').innerHTML = html;
  if (sheet.hidden) history.pushState({ ...history.state, sheet: true }, '');
  sheet.hidden = false;
  document.body.classList.add('sin-scroll');
  const f = $('#fLote'); if (f) ajustarFormLote(f);
}
function ocultarSheet() { sheet.hidden = true; $('#sheetBody').innerHTML = ''; document.body.classList.remove('sin-scroll'); }
function cerrarSheet() { if (sheet.hidden) return; ocultarSheet(); if (history.state && history.state.sheet) history.back(); }
// El botón "atrás" del celular cierra la hoja, luego la caja o Ajustes
window.addEventListener('popstate', e => {
  if (!sheet.hidden) ocultarSheet();
  const st = e.state || {};
  const caja = st.caja || null, tab = st.tab || (estado.tab === 'ajustes' ? 'avisos' : estado.tab);
  if (caja !== estado.caja || tab !== estado.tab) { estado.caja = caja; estado.tab = tab; render(); window.scrollTo(0, 0); }
});
function irA(tab, caja = null) {
  const profundo = !!caja || tab === 'ajustes';
  const yaProfundo = !!estado.caja || estado.tab === 'ajustes';
  const st = { tab, caja };
  if (profundo && !yaProfundo) { history.replaceState({ tab: estado.tab }, ''); history.pushState(st, ''); } else history.replaceState(st, '');
  estado.tab = tab; estado.caja = caja;
  render(); window.scrollTo(0, 0);
}
let toastTimer;
function toast(msg, deshacer) {
  const t = $('#toast');
  t.textContent = msg;
  if (deshacer) { const b = document.createElement('button'); b.textContent = 'Deshacer'; b.onclick = () => { t.hidden = true; deshacer(); }; t.append(b); }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, deshacer ? 7000 : 3000);
}
function listo(msg, deshacer) { subir(); cerrarSheet(); render(); toast(msg, deshacer); }
const restaurar = lote => () => { poner('lotes', lote); subir(); render(); };

/* ---------- eventos ---------- */
document.addEventListener('click', e => {
  if (e.target === sheet) return cerrarSheet();
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case 'tab': irA(el.dataset.tab); break;
    case 'volver': if (history.state && (history.state.caja || history.state.tab === 'ajustes')) history.back(); else irA(estado.tab === 'ajustes' ? 'avisos' : estado.tab); break;
    case 'casa': estado.casa = id; guardarPref('casa', id); render(); break;
    case 'cerrar': cerrarSheet(); break;
    case 'abrir-caja': irA('cajas', id); break;
    case 'nuevo-lote':
      if (!db.cajas.length) { toast('Primero crea una caja'); abrirSheet(formCaja()); break; }
      abrirSheet(formLote(null, estado.caja || (estado.casa && !cajasDe(estado.casa).some(c => c.id === leerPref('ultimaCaja')) ? (cajasDe(estado.casa)[0] || {}).id : ''))); break;
    case 'editar-lote': abrirSheet(formLote(buscar('lotes', id))); break;
    case 'usar': abrirSheet(formUsar(buscar('lotes', id))); break;
    case 'acabado': case 'borrar-lote': {
      const l = buscar('lotes', id); if (!l) return cerrarSheet();
      quitar('lotes', id);
      listo(el.dataset.action === 'acabado' ? `${l.producto}: se acabó` : `${l.producto} eliminado`, restaurar(l)); break;
    }
    case 'nueva-caja': abrirSheet(formCaja(null, el.dataset.lugar)); break;
    case 'editar-caja': abrirSheet(formCaja(buscar('cajas', id))); break;
    case 'revisada': {
      const c = buscar('cajas', id);
      poner('cajas', { ...c, revisada: hoy() });
      listo(`${c.nombre} revisada`, () => { poner('cajas', c); subir(); render(); }); break;
    }
    case 'borrar-caja': {
      const c = buscar('cajas', id), ls = lotesDe(id);
      if (!confirm(ls.length ? `“${c.nombre}” tiene ${plural(ls.length, 'producto', 'productos')}. ¿Eliminar la caja y todo su contenido?` : `¿Eliminar “${c.nombre}”?`)) return;
      ls.forEach(l => quitar('lotes', l.id)); quitar('cajas', id); subir(); ocultarSheet();
      // salir de la hoja y de la caja a la vez
      history.go(history.state && history.state.caja ? -2 : -1); toast('Caja eliminada'); break;
    }
    case 'nueva-casa': abrirSheet(formCasa()); break;
    case 'editar-casa': abrirSheet(formCasa(buscar('lugares', id))); break;
    case 'borrar-casa':
      if (cajasDe(id).length) { toast('Primero mueve o elimina las cajas de esta casa'); return; }
      if (!confirm('¿Eliminar esta casa?')) return;
      quitar('lugares', id); listo('Casa eliminada'); break;
    case 'exportar': exportar(); break;
    case 'importar': $('#archivo').click(); break;
    case 'sync-entrar': if (window.Sync) window.Sync.entrar(); else toast('Necesitas internet para entrar'); break;
    case 'sync-salir': window.Sync.salir(); break;
    case 'sync-quitar': window.Sync.quitarAcceso(el.dataset.email); break;
    case 'sync-usar': window.Sync.usar(id); break;
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'busqueda') { estado.busqueda = e.target.value; $('#resultados').innerHTML = resultados(); }
  const f = e.target.form;
  if (f && f.id === 'fLote' && e.target.name === 'producto' && !f.dataset.manual) {
    // Propone tipo y medida según el nombre, o según la última vez que se guardó
    const previo = db.lotes.filter(l => norm(l.producto) === norm(e.target.value)).pop();
    f.categoria.value = previo ? previo.categoria : categoriaDe(e.target.value);
    if (!f.dataset.medida) f.unidad.value = previo ? previo.unidad : f.categoria.value === 'Granel' ? 'kg' : 'und';
  }
});
document.addEventListener('change', e => {
  const t = e.target, f = t.form;
  if (t.id === 'filtroCat') { estado.categoria = t.value; $('#resultados').innerHTML = resultados(); }
  if (t.id === 'archivo' && t.files[0]) { importar(t.files[0]); t.value = ''; }
  if (f && f.id === 'fLote') {
    if (t.name === 'tieneVence') ajustarFormLote(f);
    if (t.name === 'categoria') f.dataset.manual = '1';
    if (t.name === 'unidad') f.dataset.medida = '1';
  }
});
// El mismo nombre da el mismo identificador: si dos familiares crean "Arequipa"
// por separado, al compartir queda una sola casa.
const idCasa = nombre => 'casa-' + (norm(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid());
function crearCasa(nombre) {
  const id = idCasa(nombre);
  if (db.lugares.some(l => l.id === id || norm(l.nombre) === norm(nombre))) return false;
  poner('lugares', { id, nombre }); return true;
}
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, id = f.dataset.id, v = n => f[n].value.trim();
  if (f.id === 'fBienvenida') {
    crearCasa(v('casa1')); if (v('casa2')) crearCasa(v('casa2'));
    subir(); irA('cajas');
  } else if (f.id === 'fCasa') {
    if (id) poner('lugares', { ...buscar('lugares', id), nombre: v('nombre') });
    else if (!crearCasa(v('nombre'))) { toast('Ya existe una casa con ese nombre'); return; }
    listo('Casa guardada');
  } else if (f.id === 'fCaja') {
    const c = id ? buscar('cajas', id) : { id: uid(), revisada: hoy() };
    poner('cajas', { ...c, nombre: v('nombre'), lugarId: v('lugarId') });
    if (!id) guardarPref('ultimaCaja', c.id);
    listo('Caja guardada');
  } else if (f.id === 'fUsar') {
    const l = buscar('lotes', id);
    if (!l) { cerrarSheet(); toast('Ese producto ya no está en la lista'); return; }
    let n = numero(v('cantidad'));
    if (!(n > 0)) { toast('Escribe cuánto usaste'); return; }
    if (f.unidad && f.unidad.value !== l.unidad) n = l.unidad === 'kg' ? n / 1000 : n * 1000;
    const queda = redondear(l.cantidad - n);
    if (queda < 0) { toast(`Solo quedan ${cantidadTxt(l)}`); return; }
    if (queda === 0) quitar('lotes', id); else poner('lotes', { ...l, cantidad: queda });
    listo(queda === 0 ? `${l.producto}: se acabó` : `Quedan ${cantidadTxt({ ...l, cantidad: queda })}`, restaurar(l));
  } else if (f.id === 'fLote') {
    const cantidad = numero(v('cantidad'));
    if (!(cantidad > 0)) { toast('Escribe una cantidad mayor que cero'); f.cantidad.focus(); return; }
    const vence = f.tieneVence.value === 'si' ? v('vence') : '';
    const base = id ? buscar('lotes', id) || { id } : { id: uid(), creado: new Date().toISOString() };
    poner('lotes', { ...base, cajaId: v('cajaId'), producto: v('producto'), cantidad, unidad: f.unidad.value, categoria: v('categoria'),
      vence: vence || null, compra: v('compra'), compraAprox: f.compraAprox.checked, nota: v('nota') });
    guardarPref('ultimaCaja', v('cajaId'));
    if (e.submitter && e.submitter.value === 'otro') {
      subir(); render(); toast(`${v('producto')} guardado`);
      abrirSheet(formLote(null, v('cajaId'))); $('.sheet').scrollTop = 0; $('#fLote').producto.focus();
    } else listo(`${v('producto')} guardado`);
  } else if (f.id === 'fCompartir') { window.Sync.compartir(v('email')); }
});

/* ---------- copia de seguridad ---------- */
function exportar() {
  const datos = Object.fromEntries(COLS.map(c => [c, db[c]]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'mi-despensa', exportado: new Date().toISOString(), datos }, null, 2)], { type: 'application/json' }));
  a.download = `mi-despensa-${hoy()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Copia descargada');
}
async function importar(archivo) {
  let d;
  try {
    const j = JSON.parse(await archivo.text());
    d = j.datos;
    const fecha = x => /^\d{4}-\d\d-\d\d$/.test(x);
    const valido = j.app === 'mi-despensa' && COLS.every(c => Array.isArray(d[c]) && d[c].every(x => x && typeof x.id === 'string' && /^[\w-]+$/.test(x.id)))
      && d.lugares.every(l => typeof l.nombre === 'string')
      && d.cajas.every(c => typeof c.nombre === 'string' && fecha(c.revisada))
      && d.lotes.every(l => typeof l.producto === 'string' && typeof l.cantidad === 'number' && fecha(l.compra) && (!l.vence || fecha(l.vence)));
    if (!valido) throw new Error('formato');
  } catch (e) { alert('Ese archivo no es una copia de Mi Despensa.'); return; }
  const enNube = window.Sync && window.Sync.conectado;
  if (!confirm(`La copia tiene ${plural(d.cajas.length, 'caja', 'cajas')} y ${plural(d.lotes.length, 'producto', 'productos')}.\n\nReemplazará todo el inventario actual${enNube ? ', también para tu familia' : ''}. ¿Continuar?`)) return;
  COLS.forEach(c => {
    const ids = new Set(d[c].map(x => x.id));
    db[c].filter(x => !ids.has(x.id)).forEach(x => quitar(c, x.id));
    d[c].forEach(x => poner(c, x));
  });
  subir(); render(); toast('Inventario recuperado');
}

/* ---------- arranque ---------- */
window.addEventListener('storage', e => { if (e.key === STORAGE_KEY) { db = cargar(); if (sheet.hidden) render(); } });
// Si la app quedó abierta de un día para otro, los días restantes cambian
let diaVisto = hoy();
document.addEventListener('visibilitychange', () => { if (!document.hidden && hoy() !== diaVisto) { diaVisto = hoy(); if (sheet.hidden) render(); } });
history.replaceState({ tab: estado.tab }, '');
render();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(e => console.warn(e));
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if (window.FIREBASE_CONFIG && location.protocol.startsWith('http')) import('./sync.js').then(m => m.iniciar()).catch(e => console.warn('Sin sincronización', e));
