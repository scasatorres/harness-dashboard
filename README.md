# harness-dashboard

Panel local, de solo lectura, sobre el uso del harness de Claude Code: cuota, coste equivalente por agente y modelo, skills y sesiones. Tiene cuatro pantallas (Resumen, Agentes, Skills y Sesiones), en claro y oscuro, también a 375 px. Los cambios de cada versión, en `CHANGELOG.md`.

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
| `npm run setup` | Instala la captura de cuota |
| `npm test` | Tests unitarios |
| `npm run test:e2e` | Tests en el navegador, con una carpeta personal vacía y temporal. La primera vez: `npx playwright install chromium` |
| `npm run typecheck` | Comprobación de tipos |

## Dónde están los datos

Nada de tus datos se guarda en el repositorio.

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
