# Diseño

Maqueta de referencia: `docs/design/dashboard-v1/index.html` (datos inventados). Ante una duda de detalle, manda su `app.css`.

## Dirección
«Ventanas»: panel cálido, claro y legible, inspirado en claude.ai, sin logotipos ni marca de Anthropic o Claude. Lo memorable es la regla de cuota; lo demás, sobrio.

## Color
Variables del tema de Tailwind. Sigue al sistema; el botón «Tema» recorre sistema, claro y oscuro y recuerda la elección.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `bg` | `#f6f1e7` | `#201e1b` | fondo |
| `surface` | `#fffcf6` | `#2a2723` | cuota, informe, controles |
| `ink` | `#2a2520` | `#eee8dd` | texto |
| `muted` | `#665d52` | `#b4ab9d` | texto secundario |
| `line` | `#ddd3c1` | `#46413a` | separadores decorativos |
| `control` | `#8a7f70` | `#857d71` | bordes de controles y de la regla |
| `accent` | `#a3462a` | `#e58e69` | enlaces, foco, relleno, activo |
| `on-accent` | `#fffcf6` | `#201e1b` | texto sobre `accent` |
| `opus` | `#a3462a` | `#e58e69` | modelo Opus |
| `sonnet` | `#2c6a70` | `#72b7ba` | modelo Sonnet |
| `haiku` | `#8a6710` | `#d6b25c` | modelo Haiku |
| `none` | `#736a5e` | `#a49c90` | modelo sin precio |
| `ok` | `#46663a` | `#9cc08a` | skill usada |
| `warn-bg` | `#f3e6c6` | `#3a3020` | avisos |
| `k0` | `#c4755a` | `#f3c5ae` | tokens de entrada |
| `k1` | `#a3462a` | `#e58e69` | escritura de caché |
| `k2` | `#6d2f1c` | `#a9674e` | lectura de caché |
| `k3` | `#2a2520` | `#eee8dd` | salida |

Contraste AA. El color nunca es la única señal: Opus es cuadrado y relleno liso; Sonnet, círculo y rayado; Haiku, rombo y punteado; sin precio, cuadrado discontinuo. Un modelo con precio que no sea Opus, Sonnet ni Haiku: triángulo en `ink` (barras en `ink` con rayas horizontales).

## Tipografía
- Títulos, cifras grandes, títulos de sesión e informe: **Source Serif 4** (licencia OFL), peso 500, incluida en el proyecto (`@fontsource/source-serif-4`), sin CDN. Reserva: Charter, Georgia. La maqueta no lleva el archivo: la usa si está instalada y si no, la reserva.
- Texto, tablas y controles: fuente del sistema (`-apple-system`, Segoe UI, Roboto). Cursiva de serifa solo en el nombre del panel.
- Cifras tabulares (`tabular-nums`).

| Nivel | Tamaño (rem) |
| --- | --- |
| Cifra de cuota | 3.75 |
| h1 | 2.25 (móvil 1.9) |
| Total destacado | 2 |
| h2 | 1.5 |
| h3, entradilla | 1.2 |
| Texto | 1, interlineado 1.55 (informe 1.65) |
| Tabla | 0.925 |
| Notas y leyendas | 0.875 |
| Ejes y etiquetas | 0.75-0.825 |

## Espaciado y forma
- Base de 4 px. Entre secciones, 48 px; márgenes laterales, 16 px en móvil y 20 px desde 760 px; ancho máximo 72rem. Párrafos de 72 caracteres como mucho. Alineado a la izquierda.
- Radios: 20 px el bloque de cuota; 14 px informe y vacíos; 10 px controles y avisos; 4 px barras. Sin sombras.
- Solo se enmarcan la cuota y el informe; el resto se separa con aire y líneas.
- Cortes: 760 px (dos columnas, navegación arriba) y 1000 px (lista y detalle en Sesiones). Se diseña a 375 px, sin desplazamiento horizontal.
- Objetivos táctiles de 44 px o más. Foco visible: contorno `accent` de 3 px.

## Componentes
- **Navegación:** Resumen, Agentes, Skills, Sesiones. Arriba; en móvil, barra inferior fija. Sin secciones futuras.
- **Última sincronización** (solo en la copia en la nube): una nota `muted` sobre el contenido, en todas las pantallas; «todavía ninguna» antes del primer envío. Allí el informe de una sesión se sustituye por una línea que dice que solo se ve en el panel local.
- **Acceso** (solo en la nube): columna de 26rem sin marco, botón de Google sin reestilar y ningún dato antes de entrar. «Cerrar sesión» va en la fila de la última sincronización.
- **Filtros** (periodo 7 días por defecto, 30 días, todo; proyecto; interruptor «Incluir pruebas»): en móvil, plegados con su resumen. Debajo se dice cuánto se oculta de pruebas.
- **Regla de cuota:** barra de 22 px con marcas cada 10 % y línea «ahora» (tiempo transcurrido), con % usado, % libre, reinicio y hora de la lectura. No depende de los filtros.
  - Ritmo (usado menos transcurrido): más de 5 puntos, «vas por encima del ritmo»; menos de -5, «vas holgado»; entre medias, «vas al ritmo».
  - Sin ninguna lectura: barra rayada y «Sin lectura todavía».
  - Reiniciada: barra rayada y «Sin lectura desde el reinicio», con la última lectura anterior. Nunca 0 %.
- **Gráfico diario:** barras apiladas por modelo (ECharts), desglose al pulsar o enfocar y «Ver como tabla».
- **Ranking:** nombre, coste, % y barra. El % es sobre el coste asignado a agentes y suma 100.
- **Agente genérico** (`general-purpose`): se desglosa por skill («Revisión de seguridad», «Investigación», el nombre de otra skill, «Sin skill» o «Skill desconocida»), sangrado y en `muted` bajo su fila; en el detalle de sesión, la skill va bajo el nombre.
- **Coste no asignado** (lo que Claude Code cuenta y no asigna a ningún agente): nunca es fila, barra ni columna. Los totales lo incluyen y, solo si es mayor que 0, una línea bajo el total dice cuánto es. El gráfico diario y su tabla muestran solo lo asignado.
- **Tablas:** en móvil, cada fila pasa a bloque con sus etiquetas. La sesión principal es una fila más, sin lanzamientos.
- **Skills:** obligatorias aparte. Estados: «Usada en 30 días», «Candidata a revisar» (30 días sin uso), «No se puede saber» (sin usos y precargada por un agente, que se indica) y «Datos insuficientes» (menos de 30 días de datos). El estado mira todos los proyectos, con cualquier filtro.
- **Sesiones:** lista con búsqueda y detalle (métricas, agentes, skills, informe). Título e informe se muestran tal cual, en local. Nunca mensajes ni código de los registros.
- **Coste:** se llama «coste equivalente» y dice que es precio de lista de la API, no lo pagado ni el % de cuota. Un modelo «sin precio» queda fuera de totales y porcentajes, y se avisa.
- **Estados comunes:** cargando (esqueleto y texto), error (con «Reintentar»), filtro sin resultados (con acción para salir), líneas ilegibles omitidas (aviso), sin vault y sesión sin informe.

## Datos
Los datos de quien usa el panel se quedan en su equipo o en su vault y, si despliega su copia, en su base de datos (nunca informes, mensajes ni rutas); nunca en el repositorio. Maquetas, pruebas y ejemplos usan datos inventados.

## Movimiento
Solo responde a acciones (interruptor, 150 ms con salida suave). Nada al cargar. Se respeta `prefers-reduced-motion`.

## Voz
Español, mayúscula solo al inicio de frase, verbos llanos. Un dato que falta se nombra; nunca se muestra como 0. Formato `es-ES`: `12,40 US$`, `42 %`, `8,4 M`. Entre cifra y unidad, espacio estrecho sin salto (U+202F).
