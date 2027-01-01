/* Sincronización con Firebase. Usa las variables de app.js: db, COLS, estado,
   render, guardarLocal, toast, esc.
   Los datos viven en "despensas/…", aparte de los de Asistente Hogar, y cada
   despensa tiene su propia lista de correos con acceso. */
import { initializeApp } from './lib/firebase/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  onAuthStateChanged, signOut, connectAuthEmulator, signInWithCredential
} from './lib/firebase/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  doc, collection, query, where, setDoc, updateDoc, onSnapshot, writeBatch, arrayUnion, arrayRemove, serverTimestamp
} from './lib/firebase/firebase-firestore.js';

const cfg = window.FIREBASE_CONFIG;
// Con nombre propio, la sesión y la copia local no se mezclan con Asistente Hogar
const app = initializeApp(cfg, 'mi-despensa');
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), ignoreUndefinedProperties: true });
if (cfg.emulador) { // solo para pruebas locales
  connectAuthEmulator(auth, `http://${cfg.emulador}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(fs, cfg.emulador, 8080);
  window.__entrarPrueba = (email, uid) => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: uid, email, email_verified: true })));
}

const s = { user: null, disponibles: [], id: null, estado: 'desconectado', error: '', listos: new Set(), enviados: new Map(), subsLista: [], subsDatos: [] };
const actual = () => s.disponibles.find(d => d.id === s.id);
const correo = () => (s.user && s.user.email || '').toLowerCase();

function mensajeError(e) {
  const c = (e && e.code) || '';
  if (c.includes('unauthorized-domain')) return 'Falta autorizar este sitio en Firebase (Authentication → Configuración → Dominios autorizados).';
  if (c.includes('permission-denied')) return 'Firebase rechazó el acceso. Falta publicar las reglas nuevas, o te quitaron el acceso.';
  if (c.includes('network-request-failed') || c.includes('unavailable')) return 'Sin conexión. Se sincronizará cuando vuelva el internet.';
  return 'No se pudo sincronizar: ' + ((e && e.message) || e);
}
function fallo(e) { console.warn(e); s.error = mensajeError(e); s.estado = 'error'; avisar(); }
// No redibujar mientras alguien escribe: perdería el texto o el toque a un botón
let espera = 0;
function pintar() {
  clearTimeout(espera);
  const bienvenida = document.getElementById('fBienvenida');
  if (bienvenida && db.lugares.length) { render(); return; }
  const campos = [...document.querySelectorAll('#vista input, #vista select')];
  if (campos.some(c => c.form && c.value !== c.defaultValue)) {
    const t = document.getElementById('syncTexto');
    if (t) t.textContent = textoEstado();
    return;
  }
  const a = campos.find(c => c === document.activeElement);
  if (a) { a.addEventListener('blur', () => { clearTimeout(espera); espera = setTimeout(pintar, 400); }, { once: true }); return; }
  render();
}
function textoEstado() {
  if (s.estado === 'error') return s.error;
  if (!s.user) return s.error;
  if (s.estado !== 'activo') return navigator.onLine ? 'Conectando…' : 'Sin internet. Puedes seguir usando la app.';
  if (!navigator.onLine) return 'Sin internet. Los cambios se subirán cuando vuelva.';
  return Object.keys(db.sucios).length ? 'Subiendo cambios…' : 'Todo sincronizado';
}
function avisar() {
  const p = document.getElementById('syncPunto');
  p.className = 'punto ' + (s.estado === 'error' ? 'error' : !s.user ? '' : s.estado === 'activo' && navigator.onLine && !Object.keys(db.sucios).length ? 'ok' : 'pend');
  document.getElementById('btnAjustes').setAttribute('aria-label', 'Ajustes. ' + (textoEstado() || 'Sin compartir'));
  if (estado.tab === 'ajustes' || !db.lugares.length) pintar();
}

/* ---------- conexión ---------- */
function soltarDatos() { s.subsDatos.forEach(u => u()); s.subsDatos = []; s.listos.clear(); s.enviados.clear(); }
function desconectar() { soltarDatos(); s.subsLista.forEach(u => u()); s.subsLista = []; s.disponibles = []; s.id = null; s.error = ''; }

function conectar(user) {
  s.estado = 'conectando'; avisar();
  let creando = false;
  s.subsLista.push(onSnapshot(query(collection(fs, 'despensas'), where('emails', 'array-contains', correo())), { includeMetadataChanges: true }, async snap => {
    s.disponibles = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (s.id && !actual() && !snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
      soltarDatos(); s.id = null; fallo({ code: 'permission-denied' }); return;
    }
    if (!s.id) {
      // "creado" lo pone el servidor: mientras falte, la despensa aún no existe allá y rechazaría las lecturas
      const hechas = s.disponibles.filter(d => d.creado);
      const elegida = hechas.find(d => d.id === db.vinculo) || hechas.find(d => d.dueno !== user.uid) || hechas[0];
      if (elegida) abrir(elegida.id);
      else if (!s.disponibles.length && !snap.metadata.fromCache && !creando && s.estado !== 'error') {
        creando = true;
        try { await setDoc(doc(fs, 'despensas', user.uid), { dueno: user.uid, emails: [correo()], creado: serverTimestamp() }); }
        catch (e) { fallo(e); }
      }
    }
    avisar();
  }, fallo));
}

function abrir(id) {
  soltarDatos();
  s.id = id; s.estado = 'conectando'; s.error = '';
  if (db.vinculo !== id) {
    if (db.vinculo) { COLS.forEach(c => { db[c] = []; }); db.sucios = {}; }  // eran de otra despensa, que sigue en la nube
    else COLS.forEach(c => db[c].forEach(x => { db.sucios[c + '/' + x.id] = x.actualizado; })); // primera vez: subir lo que ya había
    db.vinculo = id; guardarLocal(); render();
  }
  for (const col of COLS) s.subsDatos.push(onSnapshot(collection(fs, 'despensas', id, col), { includeMetadataChanges: true }, snap => recibir(col, snap), fallo));
}

// Aplica lo que llega de la nube. Un cambio local sin confirmar solo cede ante uno más reciente.
function recibir(col, snap) {
  let cambio = false;
  const vistos = new Set();
  for (const d of snap.docs) {
    const x = { ...d.data(), id: d.id }, key = col + '/' + d.id, sucio = db.sucios[key];
    vistos.add(d.id);
    if (sucio && sucio >= (x.actualizado || '')) continue;
    if (sucio) delete db.sucios[key];
    const i = db[col].findIndex(y => y.id === d.id);
    if (i >= 0 && db[col][i].actualizado === x.actualizado && !sucio) continue;
    if (i >= 0) db[col][i] = x; else db[col].push(x);
    cambio = true;
  }
  if (!snap.metadata.fromCache) { // el servidor confirma la lista completa: lo que falta, otro familiar lo borró
    const quedan = db[col].filter(x => vistos.has(x.id) || db.sucios[col + '/' + x.id]);
    if (quedan.length !== db[col].length) { db[col] = quedan; cambio = true; }
  }
  if (cambio) { guardarLocal(); pintar(); }
  if (!s.listos.has(col)) {
    s.listos.add(col);
    if (s.listos.size === COLS.length) { s.estado = 'activo'; empujar(); }
  }
  avisar();
}

/* ---------- subir cambios ---------- */
function empujar() {
  if (s.estado !== 'activo' || !s.id) { avisar(); return; }
  const id = s.id;
  const lista = Object.entries(db.sucios).filter(([k, t]) => s.enviados.get(k) !== t);
  for (let i = 0; i < lista.length; i += 400) {
    const parte = lista.slice(i, i + 400), b = writeBatch(fs);
    parte.forEach(([k, t]) => {
      s.enviados.set(k, t);
      const [col, itemId] = k.split('/'), x = db[col].find(y => y.id === itemId), ref = doc(fs, 'despensas', id, col, itemId);
      if (x) b.set(ref, JSON.parse(JSON.stringify(x))); else b.delete(ref);
    });
    b.commit().then(() => {
      if (s.id !== id) return;
      parte.forEach(([k, t]) => { if (db.sucios[k] === t) delete db.sucios[k]; });
      guardarLocal(); avisar();
    }).catch(e => { parte.forEach(([k]) => s.enviados.delete(k)); if (s.id === id) fallo(e); });
  }
  avisar();
}

/* ---------- acciones ---------- */
async function entrar() {
  s.error = '';
  const prov = new GoogleAuthProvider();
  prov.setCustomParameters({ prompt: 'select_account' });
  try { await signInWithPopup(auth, prov); } catch (e) {
    const c = e.code || '';
    if (c.includes('popup-blocked') || c.includes('operation-not-supported')) return signInWithRedirect(auth, prov);
    if (c.includes('popup-closed') || c.includes('cancelled-popup')) return;
    s.error = mensajeError(e); avisar(); toast(s.error);
  }
}
async function salir() {
  if (!confirm('¿Cerrar sesión? El inventario se queda en este dispositivo, pero dejará de actualizarse con tu familia.')) return;
  await signOut(auth); toast('Sesión cerrada');
}
async function compartir(email) {
  email = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Escribe un correo válido'); return; }
  document.activeElement.blur();
  document.getElementById('fCompartir').reset();
  try { await updateDoc(doc(fs, 'despensas', s.id), { emails: arrayUnion(email) }); toast('Acceso dado a ' + email); } catch (e) { toast(mensajeError(e)); }
}
async function quitarAcceso(email) {
  if (!confirm(`¿Quitar el acceso de ${email}? Ya no verá ni podrá cambiar la despensa.`)) return;
  try { await updateDoc(doc(fs, 'despensas', s.id), { emails: arrayRemove(email) }); toast('Acceso quitado'); } catch (e) { toast(mensajeError(e)); }
}
function usar(id) {
  if (Object.keys(db.sucios).length) { toast('Espera a que se suban tus cambios'); return; }
  abrir(id); toast('Cambiaste de despensa');
}
function html() {
  const h = '<h2>Compartir con la familia</h2>';
  if (!s.user) return h + `<p class="muted">Entra con Google para que todos vean y actualicen la misma despensa. Lo que ya registraste se sube solo.</p>
    ${s.error ? `<p class="txt-danger">${esc(s.error)}</p>` : ''}<button class="btn primary" data-action="sync-entrar">Entrar con Google</button>`;
  const d = actual(), mia = d && d.dueno === s.user.uid;
  const nombre = x => x.dueno === s.user.uid ? 'Mi propia despensa' : 'Despensa de ' + x.emails[0];
  return h + `<p>${esc(s.user.email)}</p><p class="${s.estado === 'error' ? 'txt-danger' : 'muted'}">${esc(textoEstado())}</p>
    ${d && !mia ? `<p class="muted">Estás usando la despensa de ${esc(d.emails[0])}.</p>` : ''}
    ${mia ? `${d.emails.filter(e => e !== correo()).map(e => `<div class="fila" style="padding:0"><span class="fila-main">${esc(e)}</span><button class="btn-sm" data-action="sync-quitar" data-email="${esc(e)}">Quitar</button></div>`).join('')}
      <form id="fCompartir"><label class="lbl">Correo de Google del familiar<input name="email" type="email" required autocomplete="off"></label><button class="btn primary">Dar acceso</button></form>` : ''}
    ${s.disponibles.filter(x => x.id !== s.id).map(x => `<button class="btn ghost" data-action="sync-usar" data-id="${esc(x.id)}">Cambiar a: ${esc(nombre(x))}</button>`).join('')}
    <button class="btn ghost" data-action="sync-salir">Cerrar sesión</button>`;
}

export function iniciar() {
  window.Sync = { empujar, entrar, salir, compartir, quitarAcceso, usar, html, get conectado() { return !!s.user; }, get texto() { return textoEstado(); } };
  window.addEventListener('online', avisar);
  window.addEventListener('offline', avisar);
  getRedirectResult(auth).catch(e => { s.error = mensajeError(e); avisar(); });
  onAuthStateChanged(auth, user => {
    desconectar(); s.user = user;
    if (user) conectar(user); else { s.estado = 'desconectado'; avisar(); }
  });
  avisar();
}
