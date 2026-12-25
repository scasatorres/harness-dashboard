# harness-dashboard

[English](README.md) | **Español**

Panel de solo lectura sobre tu uso de Claude Code: cuánta cuota de la cuenta te queda, cuánto costaría cada agente y modelo a precio de lista de la API, qué skills usas de verdad y qué pasó en cada sesión.

Claude Code escribe registros en bruto y borra los antiguos (a los 30 días por defecto). Esta aplicación los convierte en resúmenes pequeños que se conservan, sin guardar tus mensajes ni tu código. Funciona en tu equipo y, si quieres, se despliega como copia privada en la nube para verla desde el móvil.

**De un vistazo:** TypeScript de punta a punta (Vue 3 + Express 5 + Postgres), API por capas, acceso con Google, Terraform, tests en cuatro niveles y CI/CD con GitHub Actions.

La interfaz está en español.

## Capturas

Todos los datos que se ven son inventados.

![Resumen: ventanas de cuota, cifras clave y coste diario por modelo](docs/screenshots/overview-light.png)

![Agentes: ranking de coste y detalle de tokens, en oscuro](docs/screenshots/agents-dark.png)

![Sesiones: lista y detalle con agentes, skills e informe](docs/screenshots/sessions-light.png)

<img src="docs/screenshots/overview-mobile-dark.png" alt="Resumen en un móvil de 375 px, en oscuro" width="300">

Cinco pantallas (Resumen, Agentes, Skills, Calidad y Sesiones), en claro y oscuro, también a 375 px.

Calidad sigue a los agentes `coder` y `qa`: su estado, los defectos graves por pull request y si van mejorando, el porcentaje de pull requests sin defectos graves y las cifras por proyecto, quién encuentra los defectos graves de `coder` y cuántas rondas de revisión llevan, lo aprendido (las lecciones de `coder` y `qa`, con cuántas de las 20 plazas activas ocupan, y las rutas del router, con sugerencias para retirar o fusionar lecciones y los graves por pull request antes y después de cada tanda) y lo que cuesta construir (`coder`) frente a comprobar (`qa` y `pr-reviewer`). Las lecciones y las rutas salen de las notas del harness: siguen el filtro de proyecto, no el periodo. Ese gasto no incluye `designer`, la sesión principal ni Codex. Las cifras de defectos necesitan la tabla que escribe el harness de Claude Code (ver [Dónde están los datos](#dónde-están-los-datos)); la pantalla lista además los pull requests en los que trabajó `coder` que faltan en ella. La copia en la nube también lo muestra.

## Qué muestra técnicamente

| Área | Qué hay en el repositorio |
| --- | --- |
| Stack | Node 22.12+, TypeScript, workspaces de npm; Vue 3, Vite, Tailwind, ECharts; Express 5; Postgres; Docker |
| API por capas | HTTP (rutas, controladores, middleware) → servicios → datos. Un [test](apps/api/test/unit/layers.test.ts) comprueba las importaciones de rutas, controladores, servicios y datos |
| Autenticación | Token de identidad de Google verificado en el servidor, una sola cuenta permitida, cookie `__Host-` firmada con HMAC (`HttpOnly`, `Secure`, `SameSite=Strict`), comprobación de mismo origen al entrar y salir, Content Security Policy. El envío usa otro token, comparado en tiempo constante |
| Privacidad de lo enviado | Lo que sale del equipo se construye [campo a campo](packages/collector/src/cloud-summary.ts), y el servidor rechaza campos desconocidos |
| Infraestructura como código | [Terraform](infra/) para Vercel y Neon; el secreto de sesión y la dirección de la base de datos pasan de valores efímeros a variables de Vercel de solo escritura. El estado sigue teniendo secretos y se guarda fuera del repositorio |
| Tests | Unitarios, de integración y de sistema con Vitest (componentes web incluidos), y de navegador con Playwright |
| CI/CD | [GitHub Actions](.github/workflows/ci.yml): tipos, tests contra un Postgres real, tests de navegador, validación de Terraform, prueba de la imagen de Docker y, en `main`, despliegue en Vercel si el repositorio está configurado para ello. Las actions van fijadas por commit |

## Arquitectura

```mermaid
flowchart LR
  logs["Registros de Claude Code<br/>~/.claude"] --> collector["recolector"]
  collector --> files["Resúmenes<br/>archivos locales"]
  files --> local["API Express<br/>127.0.0.1"]
  local --> web["Web en Vue"]
  files -- "envío: campos permitidos, HTTPS" --> cloud["La misma API Express<br/>modo nube"]
  cloud <--> db[("Postgres")]
  cloud --> web2["Web en Vue<br/>acceso con Google"]
```

| Carpeta | Contenido |
| --- | --- |
| `apps/api` | Aplicación Express: modos local y nube, migraciones SQL, adaptador de Vercel |
| `apps/web` | Web en Vue |
| `packages/collector` | Lee los registros, escribe los resúmenes, envía e instala el servicio |
| `packages/shared` | Tipos, agregación y precios que usan las dos partes |
| `infra` | Módulos de Terraform |
| `e2e` | Tests de navegador |

## Decisiones de diseño

- **Guardar resúmenes, no registros.** Las cifras se conservan cuando Claude Code borra un registro, y en ellos no se copian mensajes, código ni resultados de herramientas.
- **Lista de campos permitidos para lo que se envía.** Lo que no se nombra en el código se queda en tu equipo, así que un campo nuevo en un resumen no se filtra por defecto.
- **Local por defecto.** El panel local escucha en `127.0.0.1`, rechaza otros nombres de host (contra DNS rebinding) y no usa la red. El modo nube exige `HARNESS_DASHBOARD_DATABASE_URL`; una `DATABASE_URL` genérica de tu terminal no lo activa.
- **Sin sesiones en el servidor.** La cookie firmada dice quién y hasta cuándo. A cambio, anular todas las sesiones exige cambiar el secreto.
- **Envío que se puede repetir.** Solo se manda lo que ha cambiado, el servidor inserta o actualiza y nunca borra (salvo el registro de defectos y los aprendizajes, que se sustituyen enteros), y lo que falla se reintenta la siguiente vez.
- **Sin atarse a un proveedor.** El núcleo es Express y Postgres; Vercel es un [adaptador](apps/api/src/vercel.ts), y la imagen de Docker sirve en otros sitios.
- **Cifras honestas.** Un modelo sin precio conocido sale como «sin precio», nunca como cero, y el coste equivalente se presenta como precio de lista, no como lo pagado.

## Requisitos

- Node 22.12 o posterior.
- `jq`, para capturar la cuota.

## Instalación

```sh
npm ci
npm run setup   # una vez: captura de cuota desde la línea de estado
npm start       # construye la web, recoge los datos y abre http://127.0.0.1:4319
```

`npm run setup` modifica `statusLine` en `~/.claude/settings.json`: guarda antes una copia (`settings.json.harness-dashboard-*.bak`), ejecuta tu comando anterior tal cual y, si no tenías ninguno, instala uno mínimo. Se puede repetir sin efectos; si hay una versión anterior de la captura, la actualiza. Para quitarlo, restaura `statusLine` desde la copia.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm start` | Construye la web (unos segundos, cada vez), recoge, la sirve con la API, abre el navegador y vuelve a recoger cada 60 s |
| `npm run build` | Solo construye la web en `apps/web/dist` |
| `npm run dev:web` | Web con recarga al editar; necesita `npm start` en otra terminal para la API |
| `npm run collect` | Recoge una vez. Con `-- --verbose` lista archivo y número de las líneas ilegibles |
| `npm run db:release` | Con la conexión de propietario en `MIGRATION_DATABASE_URL`, aplica las migraciones y prepara el rol de base de datos de la API; antes de publicar |
| `npm run deploy` | Publica en Vercel la carpeta actual; ver «Publicar desde la consola» en `docs/puesta-en-marcha.md` |
| `npm run sync` | Recoge y envía a la copia en la nube lo que haya cambiado. Con `-- --all`, lo reenvía todo |
| `npm run service:install` | En macOS, envía cada 15 minutos con `launchd`; `service:uninstall` lo quita |
| `npm run setup` | Instala la captura de cuota |
| `npm test` | Tests unitarios, de integración y de sistema. Los de la nube usan un Postgres en el propio proceso o, con `TEST_DATABASE_URL`, uno real. `test:api:unit`, `test:api:integration` y `test:api:system` pasan un solo nivel de la API |
| `npm run test:e2e` | Tests en el navegador, con una carpeta personal vacía y temporal. La primera vez: `npx playwright install chromium` |
| `npm run typecheck` | Comprobación de tipos |

## Copia en la nube

La misma aplicación puede servirse con una base Postgres y recibir los datos de tu equipo. Con `HARNESS_DASHBOARD_DATABASE_URL` definida, `npm start` arranca en modo nube; sin ella, el panel local de siempre, que no usa la red. Una `DATABASE_URL` de tu terminal no cuenta.

Para leer las cifras hay que entrar con Google, y solo entra un correo. Para desplegar la tuya en Vercel y Neon con Terraform, sigue [`docs/puesta-en-marcha.md`](docs/puesta-en-marcha.md); la imagen de Docker sirve para cualquier otro sitio.

En Vercel y Neon la API se conecta como `harness_app`, un rol de base de datos que lee, inserta y actualiza filas, pero no puede cambiar las tablas. Las migraciones se aplican con la conexión de propietario (`npm run db:release`), desde el asistente y desde el CI antes de publicar; ver «Roles de la base de datos» en la guía.

El cortafuegos de Vercel limita cada IP a 100 peticiones por minuto a `/api` y responde 429 a las que sobran; la web estática no cuenta. La regla es de [Terraform](infra/modules/app/main.tf): se aplica ejecutando el asistente de despliegue, no desde el CI.

### Qué sale de tu equipo

Cifras por sesión, nombres de proyecto, agente, modelo y skill, fechas, títulos de sesión, enlaces de PR, el catálogo de skills, las lecturas de cuota y el registro de defectos (fecha, proyecto, enlace del pull request, número de defectos, quién encontró los graves de `coder`, rondas de revisión, si la fila es reconstruida y cuántas filas no se pueden leer) y los aprendizajes (el texto de las lecciones y rutas, su ámbito, resultado, veces, nombres de proyecto, fechas y estado, y cuántas filas o notas no se pueden leer). Nunca informes, mensajes, código, rutas ni identificadores de mensajes o de registros; sí el identificador de cada sesión, que sirve para no duplicarla. Los títulos salen de la conversación, y las lecciones y rutas son texto libre: pueden mencionar lo que hablaste.

### Servidor

```sh
docker build -t harness-dashboard .
docker run -p 4319:4319 --env-file <archivo-fuera-del-repositorio> harness-dashboard
```

| Variable | Uso |
| --- | --- |
| `HARNESS_DASHBOARD_DATABASE_URL` | Conexión a Postgres. Las tablas se crean y actualizan al arrancar (`apps/api/migrations/`) si su rol puede; si no, ejecuta antes `npm run db:release` |
| `HARNESS_DASHBOARD_INGEST_TOKEN` | Token del envío, de 32 caracteres o más (`openssl rand -hex 32`) |
| `GOOGLE_CLIENT_ID` | Cliente OAuth web de Google |
| `ALLOWED_EMAIL` | La única cuenta de Google que puede entrar |
| `HARNESS_DASHBOARD_SESSION_SECRET` | Firma la cookie de sesión; 32 caracteres o más (`openssl rand -hex 32`). Cambiarlo cierra todas las sesiones |
| `HARNESS_DASHBOARD_TZ` | Zona horaria de tu equipo, como `Europe/Madrid`. Sin ella, los días se cuentan en la del servidor y los totales por periodo pueden no coincidir |
| `PORT` | Puerto; por defecto, `HARNESS_DASHBOARD_PORT` o `4319` |

Sin las tres del acceso (`GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` y el secreto de sesión), el servidor no arranca. Necesita HTTPS por delante (la cookie es `Secure`). La sesión dura 7 días y no se guarda en el servidor: «Cerrar sesión» borra la cookie del navegador; para anular todas, cambia el secreto.

### Envío desde tu equipo

```sh
mkdir -p ~/.config/harness-dashboard
(umask 077; cat > ~/.config/harness-dashboard/ingest-token)   # pega el token, Intro y Ctrl-D
HARNESS_DASHBOARD_SYNC_URL=https://tu-panel.example.com npm run sync
```

| Variable | Uso |
| --- | --- |
| `HARNESS_DASHBOARD_SYNC_URL` | Dirección de la copia. Solo `https://`; `http://` únicamente en `localhost` |
| `HARNESS_DASHBOARD_INGEST_TOKEN` | El token. Si falta, se lee del archivo |
| `HARNESS_DASHBOARD_INGEST_TOKEN_FILE` | Por defecto `~/.config/harness-dashboard/ingest-token`; se rechaza si otros usuarios pueden leerlo (`chmod 600`) |

`npm run sync` y `service:install` leen además un archivo `.env` de la raíz, si existe; los demás comandos no. Git y Docker ignoran `.env` y `.env.*`: no pongas secretos en ningún otro archivo del repositorio. Si guardas el token en `.env`, ponle `chmod 600`.

Lo enviado se recuerda en `sync-state.json`, en la carpeta de datos: sin cambios no se envía nada, y lo que no llega se envía la siguiente vez. El servidor nunca borra, salvo que el registro de defectos y los aprendizajes se sustituyen enteros en cada cambio; para reconstruir la copia, `npm run sync -- --all`. Actualiza primero el servidor y después tu equipo: el servidor rechaza campos que no conoce.

### Envío automático (macOS)

Para enviar cada 15 minutos con `launchd`, `npm run service:install`. Para que el servicio se actualice solo, instálalo desde una copia propia en la carpeta de datos, no desde la carpeta donde desarrollas. Desde tu clon:

```sh
git clone "$(git remote get-url origin)" ~/.local/share/harness-dashboard/app
cd ~/.local/share/harness-dashboard/app
npm ci
HARNESS_DASHBOARD_SYNC_URL=https://tu-panel.example.com npm run service:install
```

**Desde entonces, lo que se fusione en `main` se ejecuta en tu Mac sin que nadie lo lance, dependencias incluidas.** Antes de cada envío, la copia se compara con `main` de su `origin`, que tiene que ser un repositorio público de GitHub: la consulta no usa token. Si hay un commit nuevo y su job `deploy` ha terminado bien, la versión nueva se clona aparte, se instala con `npm ci` y sustituye a la anterior; solo se conserva el archivo `.env`, así que no edites nada más ahí. Sin ese resultado (pendiente, fallido u omitido, como en un fork sin despliegue configurado) no se actualiza. Si algo falla, envía con la versión anterior y dice por qué en `service.log`. Con `HARNESS_DASHBOARD_DATA_DIR`, la copia es `app` dentro de esa carpeta. El agente de `launchd` no se reescribe solo: repite `service:install` si una versión lo pide.

## Dónde están los datos

Nada de tus datos se guarda en el repositorio. Dos recogidas no se ejecutan a la vez: la segunda espera (cerrojo `collect.lock` en la carpeta de datos).

| Dato | Lugar |
| --- | --- |
| Resúmenes por sesión, catálogo y lecturas de cuota | `~/.local/share/harness-dashboard/` (solo tu usuario) |
| Registros originales (solo lectura) | `~/.claude/projects/` |
| Registro de defectos por pull request (solo lectura) | `<vault>/Aprendizajes/Agentes/Defectos.md` o, sin vault, `~/.config/claude-harness/agentes/Defectos.md` |
| Lecciones de `coder` y `qa` (solo lectura) | `<vault>/Aprendizajes/Agentes/coder.md` y `qa.md` o, sin vault, `~/.config/claude-harness/agentes/` |
| Rutas del router (solo lectura) | `<vault>/Aprendizajes/Enrutado.md` o, sin vault, `~/.config/claude-harness/Enrutado.md` |
| Informes de sesión (solo lectura) | `<vault>/Proyectos/claude-harness/Informes/` |
| Resumen de uso (lo escribe el recolector) | `<vault>/Proyectos/harness-dashboard/Resumen de uso.md` |

El vault es una carpeta opcional de notas en Markdown. Los resúmenes guardan cifras, nombres, fechas, títulos de sesión y enlaces de PR; nunca mensajes, código ni resultados de herramientas. Si Claude Code borra un registro, su resumen se conserva; como borra registros antiguos (30 días por defecto), arranca el panel o ejecuta `npm run collect` antes.

La nota del vault no contiene títulos, textos de informes, rutas ni enlaces, solo nombres de proyecto, agente, modelo y skill, fechas y cifras. Se escribe cuando cambian sus datos: en cada `npm start` o `npm run collect` y, con el panel abierto, como mucho una vez al día. No se ejecuta ningún comando de git; ten en cuenta que tu vault puede sincronizarse con un remoto.

## Configuración

| Variable | Por defecto |
| --- | --- |
| `HARNESS_DASHBOARD_CLAUDE_DIR` | `CLAUDE_CONFIG_DIR` o `~/.claude` |
| `HARNESS_DASHBOARD_DATA_DIR` | `~/.local/share/harness-dashboard` |
| `HARNESS_DASHBOARD_VAULT_DIR` | La línea `Vault` del bloque `claude-harness` de `CLAUDE.md` |
| `HARNESS_DASHBOARD_DIGEST` | `off` desactiva la nota; una ruta la redirige |
| `HARNESS_DASHBOARD_PORT` | `4319` |
| `HARNESS_DASHBOARD_NO_OPEN` | Con cualquier valor, no abre el navegador |

Las skills obligatorias y el umbral de defectos para considerar estable a un agente (`stableDefectsPerPr`) se declaran en `config.json`. Los precios, con su fecha, están en `packages/shared/src/pricing.ts`; un modelo sin precio se muestra como «sin precio».

## Criterios de cálculo

- Cada mensaje cuenta una vez (`message.id`), igual que cada uso de una skill. En una sesión bifurcada, lo copiado pertenece a la original: se reconoce por el identificador de sesión de la línea y, si no, por la fecha de creación del archivo.
- El estado de una skill solo mira sesiones reales, sin pruebas.
- Las sesiones en carpetas temporales o de borrador son «Pruebas» y quedan ocultas por defecto.
- Un worktree borrado llamado `<repo>-<algo>`, junto a `<repo>` y en una rama distinta de `main` y `master`, se agrupa con `<repo>`.
- Las skills precargadas por un agente no cuentan como uso.
- `general-purpose` se muestra como «Agente genérico», desglosado por la skill con la que se lanzó (`attributionSkill` de su registro).
- Coste no asignado: lo que el `cost-state` de Claude Code cuenta en una sesión y no está en sus mensajes (diferencias de 0,0001 US$ o más). Cuenta en los totales, no sale en rankings, gráfico ni tablas (una línea dice cuánto es), no se reparte entre agentes, los porcentajes se calculan sin él y se fecha en la última actividad de la sesión, porque `cost-state` no tiene fecha. Sus tokens salen de la diferencia por modelo. No se calcula en sesiones que copian mensajes de otra (bifurcadas).

## Licencia

[MIT](LICENSE). Los cambios de cada versión, en [`CHANGELOG.md`](CHANGELOG.md).
