# harness-dashboard

Panel de solo lectura sobre el uso del harness de Claude Code: cuota, coste equivalente por agente y modelo, skills y sesiones. Tiene cuatro pantallas (Resumen, Agentes, Skills y Sesiones), en claro y oscuro, también a 375 px. Los cambios de cada versión, en `CHANGELOG.md`.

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
| `npm run deploy` | Publica en Vercel la carpeta actual; ver «Publicar desde la consola» en `docs/puesta-en-marcha.md` |
| `npm run sync` | Recoge y envía a la copia en la nube lo que haya cambiado. Con `-- --all`, lo reenvía todo |
| `npm run service:install` | En macOS, envía cada 15 minutos con `launchd`; `service:uninstall` lo quita |
| `npm run setup` | Instala la captura de cuota |
| `npm test` | Tests unitarios. Los de la nube usan un Postgres en el propio proceso o, con `TEST_DATABASE_URL`, uno real |
| `npm run test:e2e` | Tests en el navegador, con una carpeta personal vacía y temporal. La primera vez: `npx playwright install chromium` |
| `npm run typecheck` | Comprobación de tipos |

## Copia en la nube

La misma aplicación puede servirse con una base Postgres y recibir los datos de tu equipo. Con `HARNESS_DASHBOARD_DATABASE_URL` definida, `npm start` arranca en modo nube; sin ella, el panel local de siempre, que no usa la red. Una `DATABASE_URL` de tu terminal no cuenta.

Para leer las cifras hay que entrar con Google, y solo entra un correo. Para desplegar la tuya en Vercel y Neon con Terraform, sigue [`docs/puesta-en-marcha.md`](docs/puesta-en-marcha.md); la imagen de Docker sirve para cualquier otro sitio.

### Qué sale de tu equipo

Cifras por sesión, nombres de proyecto, agente, modelo y skill, fechas, títulos de sesión, enlaces de PR, el catálogo de skills y las lecturas de cuota. Nunca informes, mensajes, código, rutas ni identificadores de mensajes o de registros; sí el identificador de cada sesión, que sirve para no duplicarla. Los títulos salen de la conversación: pueden mencionar lo que hablaste.

### Servidor

```sh
docker build -t harness-dashboard .
docker run -p 4319:4319 --env-file <archivo-fuera-del-repositorio> harness-dashboard
```

| Variable | Uso |
| --- | --- |
| `HARNESS_DASHBOARD_DATABASE_URL` | Conexión a Postgres. Las tablas se crean y actualizan al arrancar (`apps/api/migrations/`) |
| `HARNESS_DASHBOARD_INGEST_TOKEN` | Token del envío, de 32 caracteres o más (`openssl rand -hex 32`) |
| `GOOGLE_CLIENT_ID` | Cliente OAuth web de Google |
| `ALLOWED_EMAIL` | La única cuenta de Google que puede entrar |
| `HARNESS_DASHBOARD_SESSION_SECRET` | Firma la cookie de sesión; 32 caracteres o más (`openssl rand -hex 32`). Cambiarlo cierra todas las sesiones |
| `HARNESS_DASHBOARD_TZ` | Zona horaria de tu equipo, como `Europe/Madrid`. Sin ella, los días se cuentan en la del servidor y los totales por periodo pueden no coincidir |
| `PORT` | Puerto; por defecto, `HARNESS_DASHBOARD_PORT` o `4319` |

Sin las tres de la sesión, el servidor no arranca. Necesita HTTPS por delante (la cookie es `Secure`). La sesión dura 7 días y no se guarda en el servidor: «Cerrar sesión» borra la cookie del navegador; para anular todas, cambia el secreto.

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

Lo enviado se recuerda en `sync-state.json`, en la carpeta de datos: sin cambios no se envía nada, y lo que no llega se envía la siguiente vez. El servidor nunca borra; para reconstruir la copia, `npm run sync -- --all`. Actualiza primero el servidor y después tu equipo: el servidor rechaza campos que no conoce.

Para enviar solo, `npm run service:install`.

## Dónde están los datos

Nada de tus datos se guarda en el repositorio. Dos recogidas no se ejecutan a la vez: la segunda espera (cerrojo `collect.lock` en la carpeta de datos).

| Dato | Lugar |
| --- | --- |
| Resúmenes por sesión, catálogo y lecturas de cuota | `~/.local/share/harness-dashboard/` (solo tu usuario) |
| Registros originales (solo lectura) | `~/.claude/projects/` |
| Informes de sesión (solo lectura) | `<vault>/Proyectos/claude-harness/Informes/` |
| Resumen de uso (lo escribe el recolector) | `<vault>/Proyectos/harness-dashboard/Resumen de uso.md` |

Los resúmenes guardan cifras, nombres, fechas, títulos de sesión y enlaces de PR; nunca mensajes, código ni resultados de herramientas. Si Claude Code borra un registro, su resumen se conserva; como borra registros antiguos (30 días por defecto), arranca el panel o ejecuta `npm run collect` antes.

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

Las skills obligatorias se declaran en `config.json`. Los precios, con su fecha, están en `packages/shared/src/pricing.ts`; un modelo sin precio se muestra como «sin precio».

## Criterios de cálculo

- Cada mensaje cuenta una vez (`message.id`), igual que cada uso de una skill. En una sesión bifurcada, lo copiado pertenece a la original: se reconoce por el identificador de sesión de la línea y, si no, por la fecha de creación del archivo.
- El estado de una skill solo mira sesiones reales, sin pruebas.
- Las sesiones en carpetas temporales o de borrador son «Pruebas» y quedan ocultas por defecto.
- Un worktree borrado llamado `<repo>-<algo>`, junto a `<repo>` y en una rama distinta de `main`, se agrupa con `<repo>`.
- Las skills precargadas por un agente no cuentan como uso.
- `general-purpose` se muestra como «Agente genérico», desglosado por la skill con la que se lanzó (`attributionSkill` de su registro).
- Coste no asignado: lo que el `cost-state` de Claude Code cuenta en una sesión y no está en sus mensajes (diferencias de 0,0001 US$ o más). Cuenta en los totales, no sale en rankings, gráfico ni tablas (una línea dice cuánto es), no se reparte entre agentes, los porcentajes se calculan sin él y se fecha en la última actividad de la sesión, porque `cost-state` no tiene fecha. Sus tokens salen de la diferencia por modelo. No se calcula en sesiones que copian mensajes de otra (bifurcadas).
