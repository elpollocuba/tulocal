# TU LOCAL

Clasificados y locales de venta por localidades (Baracoa, Santa Fe, Jaimanitas, Rpto Siboney, Flores, El Nautico, Romerillo…).
No necesita instalar nada: solo **Python 3.9 o más nuevo** (probado en 3.13). La base de datos es un archivo (SQLite).

## Arrancar

```bash
python3 server.py
```

La primera vez imprime en pantalla el usuario `admin` y su clave. **Guárdala.**
Abre `http://localhost:8080`. Para cambiar el puerto: `PORT=80 python3 server.py`.

- Cambiar la clave del administrador (si la olvidas): `python3 server.py clave-admin NUEVA_CLAVE`
- Ver cómo se ve con datos de ejemplo (solo para probar): `python3 server.py demo` (usuarios `demo1`, `demo2`, `demo3`, clave `demo123`; `demo3` está vencido para que veas el modo gris). Bórralos del panel o empieza con la carpeta `data/` vacía antes de publicar.

## Primeros pasos como administrador

1. Entra en **Ingresar** con `admin`.
2. **Ajustes → Mi WhatsApp**: pon tu número. Con eso aparecen los botones «Pedir mi cuenta por WhatsApp» y «Renovar por WhatsApp» para los usuarios.
3. **Nuevo vendedor**: cuando alguien te pida cuenta por WhatsApp, pon su nombre de local, localidad, usuario, clave y los meses (o una fecha exacta). Al crearla te sale el mensaje listo para enviarle sus datos por WhatsApp.

## Cómo funcionan las cuentas

| Situación | Vendedor | Compradores (sin cuenta) |
|---|---|---|
| Activa | Entra, publica y edita su local. Ve su fecha de vencimiento. | Ven el local y sus anuncios normales. |
| Vence la fecha o la deshabilitas | **No puede entrar** (se le cierra la sesión al instante). | El local y todos sus anuncios **dejan de verse por completo** (listados, búsquedas y enlaces directos). |
| La habilitas de nuevo | Recupera todo tal como lo dejó: **nada se borra nunca**. | Todo el local vuelve a verse con su contenido. |

El administrador sí sigue viendo y gestionando los locales deshabilitados.

En **Vendedores** cada fila tiene un solo botón **Habilitar / Deshabilitar**, el selector de fecha **Vence**, **+1 mes**, **Clave** (nueva clave) y **Gestionar local** (entras a editar su local por él).
La cuenta vale **hasta el día de vencimiento inclusive**. El vencimiento es automático: no hay que programar nada.

## Reglas importantes

- Para **publicar** siempre hay que tener cuenta; para **mirar** no.
- Cada vendedor solo puede cambiar lo suyo (y tú, administrador, todo).
- El **precio es obligatorio**, solo números (ej. `1500` o `25.50`) y moneda **CUP, USD, MLC o EUR**. Se valida en el navegador y también en el servidor.
- Puedes agregar/renombrar **localidades** y **categorías** en el panel de administrador.
- **Velocidad:** la página, los estilos y los datos viajan comprimidos (gzip) y el navegador no vuelve a descargar lo que no cambió. Las fotos se reducen a 900 px al subirlas (una sola versión por foto). Al tocar una foto de un anuncio se abre en grande, superpuesta, y se desliza con el dedo para ver las demás.
- **Fotos:** al borrar un anuncio, o al quitarle una foto al editarlo, esa foto se borra también de `data/uploads/` (solo si ningún otro anuncio la usa).
- **Destacados:** en Administrar → Destacados eliges locales y anuncios y hasta qué fecha (o sin límite). Los locales salen en el botón «Destacados» del menú y los anuncios en «Lo más destacado» de la portada. Al llegar la fecha dejan de salir solos; puedes quitarlos antes con «Quitar».
- **Subcategorías:** en Administrar → Categorías, elige «Dentro de: …» al agregar para crear una subcategoría (se pueden anidar varios niveles, p. ej. Vehículos → Motos → Motos eléctricas). En la portada se despliegan como submenús; al elegir una categoría principal se ven también los anuncios de sus subcategorías. Vehículos ya trae las suyas. Para borrar una categoría hay que borrar antes sus subcategorías.

## Empleos

La categoría **Empleos** tiene dos secciones: **Oferta de Empleos** y **Búsqueda de Empleos**. Aquí **cualquiera puede publicar sin cuenta, pero cada empleo queda en espera hasta que tú lo apruebes** en **Administrar → Empleos → En espera de aprobación** (Aprobar / Rechazar). Quien tiene cuenta publica directo. Los 15 días empiezan a contar al aprobarlo. Datos del formulario: título hasta 60 caracteres, WhatsApp obligatorio, descripción hasta 500 y valor opcional en CUP, USD, MLC o EUR).
- Límite: cada **número de WhatsApp** puede publicar **2 empleos cada 15 días**. Si intenta una tercera, se le avisa cuántos días debe esperar. Los borrados también cuentan, para que no se pueda burlar.
- Los empleos dejan de verse solos a los **15 días** (siguen guardados y los ves en el panel).
- Quien publica recibe un **código** para borrar su anuncio. Tú, como administrador, en **Administrar → Empleos** puedes borrar cualquiera y **bloquear/desbloquear números de WhatsApp** para que no puedan publicar.
- **Huella invisible:** en un empleo en espera puedes elegir entre **Bloquear número** o **Bloquear huella**. La huella es una marca anónima del dispositivo (una cookie y un identificador del navegador); no se bloquea la IP. Con la huella bloqueada, ese dispositivo no puede publicar empleos aunque cambie de número. En **Empleos → Huellas de dispositivo** puedes **Desbloquear** (queda en el historial) o **Bloquear de nuevo**; si esa huella publica otra vez verás «ya tuvo N incidencias». Una huella desbloqueada puede **Borrar del historial** (con confirmación); entonces desaparece del todo y ya no sale el aviso. Los empleos anteriores a esta función no tienen huella.
- Los vendedores también pueden ofrecer empleo dentro de su propio local (categoría Empleos).

## Ponerlo en internet

1. Necesitas un servidor o PC que esté siempre encendido y copiar esta carpeta.
2. Pon delante un proxy con HTTPS (Caddy es lo más fácil) hacia `localhost:8080`, y arranca con:
   ```bash
   HTTPS=1 TRUST_PROXY=1 python3 server.py
   ```
3. Que arranque solo: crea un servicio `systemd` (o usa `screen`/`tmux` para empezar).

## Respaldo

Todo está en la carpeta **`data/`** (`tulocal.db` + `uploads/` con las fotos). Copiarla es hacer un respaldo completo.

## Seguridad (ya incluido)

Claves con PBKDF2, sesiones con cookie `HttpOnly`, bloqueo tras 8 intentos fallidos, protección contra peticiones de otros sitios, validación de fotos (solo JPG/PNG/WEBP, máx. 3 MB), texto de usuarios siempre escapado, sin recursos externos (todo funciona sin depender de otros sitios).

## Archivos

- `server.py` — servidor, API y reglas de negocio.
- `static/` — la web (`index.html`, `style.css`, `app.js`).
- `data/` — se crea sola (base de datos y fotos).
