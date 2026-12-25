# Cambios

Qué trae cada versión de harness-dashboard y qué tienes que hacer. La primera de la lista es la actual.

## 0.18.1 - 2026-12-25

### Arreglos

- El asistente ya no reinstala desde el repositorio un envío automático que corre desde su copia propia, así que sigue actualizándose solo.

## 0.18.0 - 2026-12-25

### Novedades

- La API desplegada se conecta a la base de datos como `harness_app`, un rol que no puede crear, cambiar ni borrar tablas, ni borrar filas.
- `npm run db:release` aplica las migraciones con la conexión de propietario y prepara ese rol. El asistente y el CI lo ejecutan antes de publicar; si falla, no se publica.
- Con las migraciones al día, el arranque solo lee. Con una pendiente que su rol no puede aplicar, la API no arranca y dice qué ejecutar. Docker y otros servidores con la URL de propietario no cambian.

### Qué tienes que hacer

- Si tienes copia en la nube, ejecuta `./scripts/deploy-wizard.sh` desde esta versión y guarda el secreto `MIGRATION_DATABASE_URL` cuando lo pregunte. Sin él, el CI falla y no publica.
- Fusiona justo después: tras el asistente, una versión anterior publicada de nuevo no arranca, porque recibe el rol sin permisos sobre las tablas.

## 0.17.0 - 2026-12-25

### Novedades

- El cortafuegos de Vercel limita cada IP a 100 peticiones por minuto a `/api` y responde 429 a las que sobran. La web estática no cuenta, y un 429 no cierra la sesión ni pierde datos del envío.
- La función ya no responde en `/server`, una dirección que se saltaba el límite.

### Qué tienes que hacer

- Si tienes copia en la nube, ejecuta `./scripts/deploy-wizard.sh` después de fusionar: aplica la regla, y el CI no lo hace.
- Si creaste reglas o bloqueos a mano en el cortafuegos de Vercel, apúntalos antes: Terraform los sobrescribe.

## 0.16.0 - 2026-12-25

### Novedades

- «Calidad» dice quién encuentra los defectos graves de `coder` (`qa`, revisión, `designer`, CI o usuario) y las rondas de revisión de media, con las columnas «Halla» y «Rondas» del registro de defectos.
- Una fila con «Halla» o «Rondas» mal escritas cuenta como ilegible. `—` es un dato desconocido.
- Desde 17 lecciones activas de un agente, las que nunca se han repetido y llevan 20 o más pull requests suyos desde su alta salen como candidatas a retirar o fusionar.
- Las lecciones activas y reforzadas se agrupan con los graves por pull request en los 10 anteriores y los 10 siguientes a su fecha de alta. Si una tanda empeoró en 0,2 o más, «Pendiente de ti» lo indica como pista.
- Quién encontró cada defecto grave (cinco cifras) y las rondas se envían a la copia en la nube.

### Qué tienes que hacer

- Si tienes copia en la nube, despliega la web antes de que tu Mac envíe con esta versión: el servidor anterior rechaza el registro de defectos con estos datos.

## 0.15.0 - 2026-12-25

### Novedades

- «Calidad» muestra los aprendizajes: las lecciones de `coder` y `qa` (estado, veces y activas sobre 20) y las rutas del router. Las lecciones que se repiten y las rutas confirmadas salen en «Pendiente de ti».
- El filtro de proyecto se aplica a los aprendizajes; el periodo no.
- El texto de las lecciones y las rutas se envía a la copia en la nube, con su ámbito, resultado, veces, proyectos, fechas y estado.
- Se leen las tablas de lecciones con y sin las columnas «Desde» y «Repetida», y el registro de defectos con y sin «Halla» y «Rondas», que de momento no se muestran.
- Con las tablas de hoy, sin «Repetida», ninguna lección cuenta como repetida.
- Una nota de lecciones o rutas con texto pero sin una tabla reconocible cuenta como ilegible: se conserva lo último leído.

### Qué tienes que hacer

- Si tienes copia en la nube, despliega la web antes de que tu Mac envíe con esta versión: se crea una tabla nueva al arrancar y el servidor anterior rechaza los aprendizajes.

## 0.14.0 - 2026-12-25

### Novedades

- Pantalla nueva, «Calidad», entre Skills y Sesiones: estado de `coder` y `qa`, «Pendiente de ti» con los pull requests sin anotar, porcentaje de pull requests limpios, defectos graves por proyecto y gasto de construir (`coder`) frente a comprobar (`qa` y `pr-reviewer`).
- «Defectos por pull request» pasa de Agentes a Calidad.
- «Incluir pruebas» solo cambia el gasto de esta pantalla. El gasto no incluye `designer`, la sesión principal ni Codex.

### Qué tienes que hacer

- Si tienes copia en la nube, despliega la web.

## 0.13.0 - 2026-12-25

### Novedades

- El servicio de envío de macOS se actualiza solo si se instala desde su copia propia, `~/.local/share/harness-dashboard/app`. Antes de enviar mira si `main` ha cambiado y, cuando el despliegue de ese commit ha terminado bien en la CI, prepara la versión nueva aparte (con `npm ci`) y la cambia por la anterior. Si algo falla, envía con la versión anterior y lo anota en `service.log`.
- Lo que se fusione en `main` se ejecutará en tu Mac sin que nadie lo lance, dependencias incluidas.
- Instalado desde cualquier otra carpeta, el servicio envía como hasta ahora y no actualiza nada.

### Qué tienes que hacer

- Una sola vez, en la copia, con la dirección de tu panel: `git pull --ff-only && npm ci && HARNESS_DASHBOARD_SYNC_URL=https://tu-panel.example.com npm run service:install`. Añade las demás variables que usaras al instalar el servicio.
- Si todavía no tienes copia, créala como explica el README.

## 0.12.0 - 2026-12-25

### Novedades

- «Defectos por pull request» avisa de los pull requests sin anotar: los de sesiones donde trabajó coder y que no tienen fila en el registro. No cuentan en los gráficos ni en las medias. No salen las sesiones de pruebas ni las que han tenido actividad en las últimas 24 horas.
- La copia en la nube muestra los defectos. El envío incluye el registro (fecha, proyecto, enlace del pull request, cifras, origen y cuántas filas no se pueden leer) y sustituye el anterior entero: lo que corrijas o borres en la nota se corrige o se borra también en la nube. Si se pierde el estado del envío y la nota queda vacía, hace falta `npm run sync -- --all`.

### Qué tienes que hacer

- Si tienes copia en la nube, despliega la web antes de actualizar el servicio de tu Mac, para que el servidor ya acepte el dato nuevo. La base de datos se migra sola al arrancar.
- Si usas el panel local, vuelve a arrancarlo con `npm start`.

## 0.11.0 - 2026-12-25

### Novedades

- Agentes termina con «Defectos por pull request»: un gráfico para coder y otro para qa con los defectos graves (bloqueantes e importantes) de cada pull request, la media de los últimos 10, el estado (faltan datos, estable, sin cambios, mejora o empeora) y la tabla. Los menores se ven en cada punto y en la tabla.
- Los datos salen de la tabla `Aprendizajes/Agentes/Defectos.md` de tu vault o, sin vault, de `~/.config/claude-harness/agentes/Defectos.md`. Las filas que no se pueden leer se cuentan y se avisa.
- `config.json` admite `stableDefectsPerPr` (0,5 por defecto): los defectos graves por pull request con los que un agente se considera estable.

### Qué tienes que hacer

- Nada. Sin la nota, la sección dice que todavía no hay registro. El registro de defectos no se envía a la copia en la nube.

## 0.10.0 - 2026-12-24

### Novedades

- Resumen empieza con cuatro cifras clave: coste equivalente, sesiones con actividad, coste medio por sesión y uso de caché. Si hay tokens sin precio, el coste medio no se calcula y se dice por qué.
- El coste y las sesiones se comparan con los 7 o 30 días anteriores, contando solo días cerrados (hasta ayer). Si no se puede comparar, se dice por qué.
- En la nube, si el último envío es anterior a ayer, un aviso dice que esos días pueden faltar en la comparación.

### Cambios

- El total del periodo pasa de encima del gráfico diario a la franja de cifras clave, igual que los avisos que lo acompañan.

### Correcciones

- Cambiar un filtro mientras se cargaba una pantalla por primera vez ya no anula el cambio de pantalla.

### Qué tienes que hacer

- Si usas el panel local, vuelve a arrancarlo con `npm start`. La copia en la nube se publica como siempre.

## 0.9.0 - 2026-12-24

### Cambios

- Los filtros (periodo, proyecto y «Incluir pruebas») quedan en la dirección de la página: se conservan al recargar, al compartir el enlace y al cambiar de sección o abrir una sesión.
- Cambiar un filtro no añade historial: «Atrás» cambia de pantalla, no de filtro.
- Al cerrar la sesión o caducar, los filtros vuelven a los de por defecto y desaparecen de la dirección.

### Qué tienes que hacer

- Si usas el panel local, vuelve a arrancarlo con `npm start`. La copia en la nube se publica como siempre.

## 0.8.0 - 2026-12-23

### Cambios

- La cabecera cabe en una fila: marca, secciones con icono, botón de actualizar y menú de usuario. En el móvil, las secciones siguen abajo.
- El botón de actualizar muestra la hora del último envío (en la nube) o de la última recogida (en local). Sustituye a la nota «Última sincronización» y al enlace «Actualizar».
- El tema (sistema, claro u oscuro) y «Cerrar sesión» están en el menú de usuario.
- Los desplegables tienen su flecha dentro del borde y recortan los nombres largos.
- Las secciones se separan con una línea y lo que se puede pulsar cambia al pasar el cursor.

### Qué tienes que hacer

- Si usas el panel local, vuelve a arrancarlo con `npm start`. La copia en la nube se publica como siempre.

## 0.7.0 - 2026-12-23

### Novedades

- Al fusionar en `main`, GitHub Actions publica la web en Vercel si pasan las comprobaciones. La infraestructura y tu Mac se siguen actualizando a mano.
- `npm run deploy` publica desde la consola, con o sin CI.

### Qué tienes que hacer

- Guarda en el repositorio el secreto `VERCEL_TOKEN` y las variables `VERCEL_PROJECT_ID` y `VERCEL_ORG_ID`, como explica «Publicar al fusionar» en `docs/puesta-en-marcha.md`. Sin las variables no se publica nada.

## 0.6.0 - 2026-12-23

### Cambios

- Para gastar menos cuota gratuita de Neon, tu Mac envía cada 15 minutos en vez de cada minuto.
- La web en la nube ya no consulta cada 30 segundos: lo hace al abrirla, al volver a ella, con el botón «Actualizar» y cada 15 minutos mientras está visible. El panel local no cambia.
- La base de datos queda fija en 0,25 CU.

### Qué tienes que hacer

- Ejecuta `./scripts/deploy-wizard.sh`: aplica la infraestructura y publica. Responde que sí a enviar y a activar el servicio para que pase a 15 minutos (o ejecuta `npm run service:install`). En el plan de Terraform, `neon_project` debe cambiar, nunca sustituirse: si lo intentara, Terraform se detiene.

## 0.5.1 - 2026-12-23

### Añadido

- Asistente de puesta en marcha en la nube (`scripts/deploy-wizard.sh`).
- El asistente guarda las claves de Neon y Vercel en el llavero de macOS; `--olvidar-claves` las borra.
- Archivo de bloqueo de los proveedores de Terraform.

### Seguridad

- El secreto de sesión ya no se guarda en el estado de Terraform. Para cambiarlo, sube `TF_VAR_session_secret_version`.
- Las previsualizaciones de Vercel exigen iniciar sesión en Vercel.
- Al actualizar, ejecuta el asistente: aplica la infraestructura y publica. Tendrás que volver a entrar en la web.

### Corregido

- En Vercel, la portada (`/`) daba error: la petición llegaba a la API en vez de a la página.
- El asistente arregla el fallo «Unexpected Identity Change» de Terraform, también si una reparación anterior se quedó a medias.
- El asistente comprueba que la dirección es de tu proyecto antes de enviar nada, y publica en el proyecto y equipo que ha creado Terraform.
- Si no quieres enviar todavía, el asistente termina igualmente y te dice qué falta.
- El asistente usa una versión fija de la CLI de Vercel, no pasa las claves a ella ni a npm, respeta `TF_VAR_domain` y habla en español.

## 0.5.0 - 2026-12-23

### Novedades

- Tu copia en la nube ya se puede consultar: entras con Google y solo admite tu cuenta. Hay «Cerrar sesión», y la web se actualiza cada 30 segundos.
- Despliegue en Vercel con Postgres en Neon, descrito con Terraform en `infra/`, con las funciones en la región de la base de datos.
- En macOS, `npm run service:install` recoge y envía cada minuto; `npm run service:uninstall` lo quita.

### Qué tienes que hacer

- Ejecuta `npm ci`. Si usas solo el panel local, nada más: no cambia y no carga nada de Google.
- Para tener tu copia, sigue `docs/puesta-en-marcha.md`.
- Si ya tenías el servidor de la 0.4.0, añade `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` y `HARNESS_DASHBOARD_SESSION_SECRET`: sin ellas no arranca.

## 0.4.0 - 2026-12-23

### Novedades

- La aplicación puede servirse en la nube, con Postgres (imagen de Docker incluida), y recibir los datos de tu equipo con `npm run sync`. Solo se envían cifras, nombres, fechas, títulos de sesión, enlaces de PR y cuota, y solo lo que ha cambiado.
- En la nube todavía no se puede consultar nada: hasta que llegue el inicio de sesión (0.5.0), las rutas de lectura responden 401.
- Dos recogidas ya no se ejecutan a la vez.

### Qué tienes que hacer

- Ejecuta `npm ci`. Si usas solo el panel local, nada más: funciona igual y sin variables nuevas. El modo nube solo se activa con `HARNESS_DASHBOARD_DATABASE_URL`: una `DATABASE_URL` de tu terminal no se usa.
- Para probar el envío, sigue «Copia en la nube» en el `README.md`.

## 0.3.0 - 2026-12-23

### Novedades

- «Sin atribuir» ya no aparece en rankings, gráfico ni tablas. Los totales no cambian y, junto a ellos, una línea dice cuánto de cada uno no asigna Claude Code a ningún agente. Los porcentajes se calculan sobre lo asignado.
- `general-purpose` pasa a llamarse «Agente genérico» y se desglosa por skill: revisión de seguridad, investigación, otras o sin skill. De cada agente lanzado se guarda el nombre de la skill, nada del texto.

### Qué tienes que hacer

- Ejecuta `npm ci` y `npm start`. La primera recogida vuelve a leer los registros. De las sesiones cuyo registro ya no existe, el agente genérico sale como «Skill desconocida».

## 0.2.0 - 2026-12-23

### Novedades

- Panel web con cuatro pantallas: Resumen (cuota y ritmo, coste por día, agentes y modelos), Agentes, Skills y Sesiones (lista y detalle con su informe del vault).
- Filtros por periodo y proyecto, y pruebas ocultas con interruptor. Los datos se actualizan cada minuto.
- En el coste por día, un dato sin precio se nombra («sin precio») y un total incompleto se marca como «parcial».
- Tema claro y oscuro: sigue al sistema o se elige con el botón «Tema».

### Qué tienes que hacer

- Ejecuta `npm ci` y `npm start`: la web se construye sola al arrancar y el navegador se abre. Hace falta Node 22.12 o posterior.

## 0.1.0 - 2026-12-23

### Novedades

- Recoge un resumen de cada sesión de Claude Code (tokens, coste, agentes, modelos y skills), sin mensajes ni código, y lo conserva aunque Claude Code borre el registro.
- API local, de solo lectura, en `127.0.0.1`.
- Captura la cuota de 5 horas y semanal desde la línea de estado.
- Muestra como «Sin atribuir» el gasto que Claude Code anota y no aparece en los mensajes.
- Con un vault, escribe una nota resumen en `Proyectos/harness-dashboard/Resumen de uso.md`.

### Qué tienes que hacer

- Ejecuta `npm ci`, `npm run setup` (una vez, para capturar la cuota) y `npm start`.
- Todavía no hay pantallas: llegan en la siguiente versión.
