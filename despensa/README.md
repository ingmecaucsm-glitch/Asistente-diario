# Mi Despensa

Inventario de alimentos por casa y por caja. Avisa 30 días antes de cada vencimiento y pide revisar
cada caja cada 6 meses. Es independiente de Asistente Hogar: tiene su propio ícono, sus propios datos
y su propia lista de familiares con acceso.

## Publicarla
1. Publica el contenido de esta carpeta en su propio repositorio con GitHub Pages
   (*Settings → Pages → Branch: main / root*). Dentro de la dirección de Asistente Hogar, Android podría
   confundirla con esa app y no ofrecer instalarla.
2. En Firebase (proyecto de Asistente Hogar) → *Firestore → Reglas*: pega `firestore.rules` y publica.
   El archivo está en el repositorio de Asistente Hogar e incluye las reglas de las dos apps.
3. En el celular, abre la dirección en Chrome → menú ⋮ → *Instalar app*.

## Compartir
Ajustes → *Entrar con Google* → escribe el correo de cada familiar → *Dar acceso*.

## Archivos
- `app.js`: pantallas y lógica · `sync.js`: sincronización · `sw.js`: uso sin internet
- `lib/firebase/`: librería de Firebase (licencia Apache 2.0)
