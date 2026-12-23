# Cambios

Qué trae cada versión de harness-dashboard y qué tienes que hacer. La primera de la lista es la actual.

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
