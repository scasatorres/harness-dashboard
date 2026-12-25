# Diseño

Maqueta de referencia: `docs/design/dashboard-v1/index.html` (datos inventados). Ante una duda de detalle, manda su `app.css`. Para la cabecera, el menú de usuario, los desplegables, los separadores, el paso del cursor y las cifras clave manda `docs/design/header-and-figures/nuevo.css`. Para Calidad manda `docs/design/quality/`. Las maquetas se guardan en el vault y no se versionan.

## Dirección
«Ventanas»: panel cálido, claro y legible, inspirado en claude.ai, sin logotipos ni marca de Anthropic o Claude. Lo memorable es la regla de cuota; lo demás, sobrio.

## Color
Variables del tema de Tailwind. Sigue al sistema; en el menú de usuario se elige sistema, claro u oscuro y la elección se recuerda.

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
| `hover` | `ink` al 7 % | `ink` al 7 % | paso del cursor |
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
| Cifras clave | 2 (la primera, 2.75); entre 760 y 999 px, 1.5 y 2 |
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
- **Cabecera:** una sola fila con la marca, las secciones, el botón de actualizar y el menú de usuario. En móvil, arriba quedan marca, actualizar y menú.
- **Navegación:** Resumen, Agentes, Skills, Calidad (escudo), Sesiones, cada una con su icono (SVG en línea, sin librería). En la cabecera; en móvil, barra inferior fija con el icono sobre el nombre. Entre 760 y 999 px van sin icono y más juntas; entre 1000 y 1099 px, con los lados más estrechos. Sin secciones futuras.
- **Botón de actualizar:** vuelve a pedir los datos y muestra la hora del último: «Sincronización» en la copia en la nube (el último envío) y «Recogida» en el panel local; «todavía ninguna» si no la hay. Gira mientras responde. No aparece en el acceso ni cuando no se puede conectar. En el panel local solo relee: la recogida es automática.
- **Menú de usuario:** icono de persona que abre un `popover` nativo (se cierra con Escape o pulsando fuera). Tema como tres opciones (sistema, claro, oscuro) y «Cerrar sesión», solo en la copia en la nube y ya dentro. Si cerrar falla, el menú se cierra, el foco vuelve a su botón y bajo la cabecera queda un aviso con «Volver a intentarlo».
- **Desplegable:** sin la flecha del navegador; flecha propia dentro del borde, con su hueco reservado, y puntos suspensivos si el texto no cabe.
- **Paso del cursor:** lo que se pulsa como control se tiñe con `hover`; los enlaces engrosan el subrayado; en tablas y rankings solo ayuda a leer la fila.
- **Separadores:** una línea `line` entre secciones seguidas.
- En la copia en la nube, el informe de una sesión se sustituye por una línea que dice que solo se ve en el panel local.
- **Acceso** (solo en la nube): columna de 26rem sin marco, botón de Google sin reestilar y ningún dato antes de entrar. En la cabecera, solo la marca y el menú con el tema.
- **Filtros** (periodo 7 días por defecto, 30 días, todo; proyecto; interruptor «Incluir pruebas»): en móvil, plegados con su resumen. Debajo se dice cuánto se oculta de pruebas. Se guardan en la dirección (`?periodo=30d&proyecto=x&pruebas=1`, sin los valores por defecto), sin añadir historial, y se borran al cerrar o caducar la sesión.
- **Regla de cuota:** barra de 22 px con marcas cada 10 % y línea «ahora» (tiempo transcurrido), con % usado, % libre, reinicio y hora de la lectura. No depende de los filtros.
  - Ritmo (usado menos transcurrido): más de 5 puntos, «vas por encima del ritmo»; menos de -5, «vas holgado»; entre medias, «vas al ritmo».
  - Sin ninguna lectura: barra rayada y «Sin lectura todavía».
  - Reiniciada: barra rayada y «Sin lectura desde el reinicio», con la última lectura anterior. Nunca 0 %.
- **Cifras clave** (arriba de Resumen, tras los filtros): franja abierta entre dos líneas, sin tarjetas, con coste equivalente, sesiones con actividad, coste medio por sesión y uso de caché (lectura de caché sobre toda la entrada: sin caché, escrita y leída). En móvil, las dos primeras a lo ancho y las otras dos en pareja; desde 760 px, cuatro columnas. Incluyen hoy y siguen los filtros. Con tokens sin precio no hay coste medio y se dice por qué. Debajo, por este orden: avisos (sin precio, pocos días, coste no asignado), nota de la comparación y nota del precio de lista.
- **Comparación** (solo coste y sesiones): los últimos 7 o 30 días cerrados, hasta ayer, frente a los 7 o 30 anteriores, y se dan las fechas. Flecha, signo y texto, en `ink`: gastar más no se pinta como error. Si no hay cambio, «Igual que…». Cuando no se puede, se dice por qué y nunca se muestra 0 %:
  - ambas: en «Todo», o si los datos no cubren todo el periodo anterior (14 o 60 días cerrados);
  - coste: el periodo anterior costó 0, o alguno de los dos tiene tokens sin precio (las sesiones se siguen comparando);
  - sesiones: el periodo anterior no tuvo ninguna.
- **Gráfico diario:** barras apiladas por modelo (ECharts), desglose al pulsar o enfocar y «Ver como tabla».
- **Ranking:** nombre, coste, % y barra. El % es sobre el coste asignado a agentes y suma 100.
- **Calidad:** título, una línea que dice quiénes son coder y qa, filtros, la nota «“Incluir pruebas” solo cambia el gasto» y enlaces a «Defectos», «Aprendizajes» y «Gasto» (44 px de ancho como mínimo), que, como «Ver gráfico», mueven el foco al título de su bloque. Orden: estado y pendientes, defectos (con «Por proyecto») y gasto. Cada bloque carga, falla y se reintenta por su cuenta.
  - **Estado:** coder y qa en dos columnas, entre dos líneas: estado, graves por PR ahora y antes, y «Ver gráfico». Desde 1000 px, a la izquierda de «Pendiente de ti».
  - **Pendiente de ti:** grupos desplegables con su número. Los pull requests sin anotar (el aviso no sale en ningún otro sitio) y lo que viene de los aprendizajes. Sin ninguno, «Nada pendiente»; sin registro, o si no se puede leer ninguna de sus filas, se dice que no se puede saber.
  - **Por proyecto:** porcentaje de pull requests limpios del periodo (trabajaron coder o qa y ninguno tiene graves) y tabla con pull requests, graves de coder y de qa y limpios; el proyecto con más graves, primero, y el total si hay más de uno. Un agente que no trabajó es «no trabajó», nunca 0. Sin pull requests en el periodo, vacío con «Ver todo el periodo», que no sale si coder y qa no han tenido ninguno en todo el histórico.
  - **Gasto de calidad:** coste de construir (coder) frente a comprobar (qa y pr-reviewer), barra con las dos partes (comprobar, rayada) y dólares de comprobación por dólar de construcción. Un agente sin uso es «sin gasto». Con un modelo sin precio se avisa de cuál y cuántos tokens quedan fuera, el total va «sin contar lo que no tiene precio», la parte «o más» y no hay proporción; tampoco si falta una de las dos partes. Si hay líneas ilegibles, sale el mismo aviso que en las otras pantallas. Si nada de lo gastado tiene precio, lo dice una frase en lugar del total. Dice siempre que no incluye designer, la sesión principal ni Codex.
- **Aprendizajes en curso** (en Calidad, entre Defectos y Gasto): se cargan y fallan por su cuenta. Siguen el filtro de proyecto, no el periodo, y lo dice una nota.
  - Lecciones en dos columnas (coder y qa) desde 1000 px. Regla de 20 plazas (activas y reforzadas; rayadas las que no funcionan) y la cifra, de todos los proyectos. Por fecha de alta, la más nueva primero y «Sin fecha de alta» al final; 5 a la vista, el resto y las retiradas plegadas. Cada lección se despliega.
  - «No funciona» es una lección `activa` con fecha de repetición.
  - La regla marca la plaza 17. Desde 17 lecciones activas y reforzadas, una `activa` nunca repetida con 20 o más pull requests de su agente desde el alta es «Candidata a retirar o fusionar», también en «Pendiente de ti».
  - Cada tanda (fecha de alta) da los graves por pull request en los 10 del agente anteriores y los 10 siguientes, sin los de ese día. Si empeora en 0,2 o más, «Pendiente de ti» lo enseña como pista, con enlace a la tanda.
  - Las sugerencias cuentan todos los proyectos y todo el histórico.
  - Rutas del router: una tabla plegable por estado, con las confirmadas abiertas.
  - En «Pendiente de ti», las lecciones que no funcionan y las rutas confirmadas, con 3 a la vista; cada una abre y enfoca su destino.
  - Una nota ilegible (o con texto y sin una tabla reconocible) enseña lo último leído y se avisa; nunca leída, se dice solo en su sitio que no se puede leer, sin cifra. Las filas ilegibles se cuentan por nota.
- **Quién encuentra los defectos graves de coder** (junto a «Por proyecto»): reparto por origen con cifra y %, sobre cuántos pull requests, y rondas de media sobre los que las tienen. Las filas cuyas cifras no suman quedan fuera del reparto, con aviso. Lo desconocido nunca es 0.
- **Defectos por pull request** (en Calidad): un gráfico SVG por agente (coder y qa), en dos columnas desde 760 px, con la misma escala vertical (todo el historial del proyecto; mínimo 4, número par). Se carga y falla por su cuenta.
  - Cada pull request es un punto con sus defectos graves (bloqueantes e importantes): círculo relleno si se anotó y rombo hueco si se reconstruyó. Línea `accent` con la media de los últimos 10, desde el décimo, y franja bajo el umbral de estable, con leyenda.
  - Estado, con palabra e icono: «Faltan datos» (menos de 20 pull requests), «Estable» (los últimos 10 y los 10 anteriores no pasan del umbral), «Sin cambios» (difieren en menos de 2 defectos), «Mejora» o «Empeora». El periodo solo cambia qué puntos se ven.
  - Teclado como el gráfico diario; además, botones de anterior y siguiente, porque las columnas pueden ser muy estrechas. El punto elegido se describe debajo y «Ver como tabla» los reúne.
  - Con todas las filas ilegibles se dice que el registro no se puede leer (también en el estado), nunca que no hay registro.
  - Vacíos: sin registro (en la nube añade que llega con el siguiente envío); agente sin pull requests; periodo sin puntos, con «Ver todo el periodo». Aviso con las filas ilegibles (en la nube, sin ruta: «la nota `Defectos.md` en tu Mac»).
  - Pull requests sin anotar, en «Pendiente de ti»: cuántos son, que no cuentan en gráficos ni medias, con los 3 más recientes como «repositorio #número» y el resto en «Ver los otros N».
- **Agente genérico** (`general-purpose`): se desglosa por skill («Revisión de seguridad», «Investigación», el nombre de otra skill, «Sin skill» o «Skill desconocida»), sangrado y en `muted` bajo su fila; en el detalle de sesión, la skill va bajo el nombre.
- **Coste no asignado** (lo que Claude Code cuenta y no asigna a ningún agente): nunca es fila, barra ni columna. Los totales lo incluyen y, solo si es mayor que 0, una línea bajo el total dice cuánto es (en Resumen, bajo las cifras clave). El gráfico diario y su tabla muestran solo lo asignado, y en Resumen lo dice una línea bajo el gráfico.
- **Tablas:** en móvil, cada fila pasa a bloque con sus etiquetas. La sesión principal es una fila más, sin lanzamientos.
- **Skills:** obligatorias aparte. Estados: «Usada en 30 días», «Candidata a revisar» (30 días sin uso), «No se puede saber» (sin usos y precargada por un agente, que se indica) y «Datos insuficientes» (menos de 30 días de datos). El estado mira todos los proyectos, con cualquier filtro.
- **Sesiones:** lista con búsqueda y detalle (métricas, agentes, skills, informe). Título e informe se muestran tal cual, en local. Nunca mensajes ni código de los registros.
- **Coste:** se llama «coste equivalente» y dice que es precio de lista de la API, no lo pagado ni el % de cuota. Un modelo «sin precio» queda fuera de totales y porcentajes, y se avisa.
- **Estados comunes:** cargando (esqueleto y texto), error (con «Reintentar»), filtro sin resultados (con acción para salir), líneas ilegibles omitidas (aviso), sin vault y sesión sin informe.

En la copia en la nube, si el último envío es anterior al último día comparado, una nota bajo las fechas avisa de que esos días pueden faltar.

## Datos
Los datos de quien usa el panel se quedan en su equipo o en su vault y, si despliega su copia, en su base de datos (nunca informes, mensajes ni rutas); nunca en el repositorio. Maquetas, pruebas y ejemplos usan datos inventados.

## Movimiento
Solo responde a acciones (interruptor, 150 ms con salida suave). Nada al cargar. Se respeta `prefers-reduced-motion`.

## Voz
Español, mayúscula solo al inicio de frase, verbos llanos. Un dato que falta se nombra; nunca se muestra como 0. Formato `es-ES`: `12,40 US$`, `42 %`, `8,4 M`. Entre cifra y unidad, espacio estrecho sin salto (U+202F).
