# Efectos visuales ("Gran salón 3D")

Módulo aislado en `fx/`. La app (`app.js`) no importa three.js ni nada de `fx/`: solo emite eventos. Si `fx/` falla por cualquier motivo, la app funciona igual que antes.

## Niveles (tiers)

`fx/index.js` elige uno al cargar:

| Nivel | Cuándo | Qué hace |
| --- | --- | --- |
| 1. Estático | `prefers-reduced-motion: reduce` | Tablero 2D sin movimiento con la posición final de una partida famosa. Sin confeti ni conteos. |
| 2. 2D animado | Pantalla `max-width: 768px`, `pointer: coarse`, sin WebGL2, `?fx=2d`, o fallo del 3D | Tablero DOM en perspectiva CSS 3D; piezas Unicode movidas con anime.js, flecha con `svg.createDrawable`, casillas con brillo dorado. |
| 3. 3D | Resto de casos | three.js: tablero de mármol procedural, piezas de cristal (`LatheGeometry` + `ExtrudeGeometry` para el caballo), bloom, partículas al capturar. Se carga con `import()` perezoso. |

Si `import('./board3d.js')` lanza una excepción, se usa el 2D.

## Mapa de archivos

- `fx/index.js`: entrada; elige nivel, conecta el reproductor de partidas, el pie de foto y la UI.
- `fx/games.js`: PGN de las partidas (Ópera 1858, Inmortal 1851, Siempreviva 1852), `parseGame` (descriptores de movimiento) y `createPlayer` (bucle con pausa al final de cada partida y pausa con la pestaña oculta).
- `fx/board2d.js`: tablero 2D. `fx/board3d.js`: tablero 3D. Ambos exponen `setPieces(list)`, `move(descriptor)`, `ripple()`, `celebrate()`, `dispose()`.
- `fx/ui.js`: conteo de ratings, reordenamiento con View Transitions, anillos del podio, confeti. No importa three.js.
- `fx/plaque.js`: la placa de torneo bajo el tablero (ver más abajo) y la conversión SAN -> notación figurada (`figurine()`).
- `fx/fx.css`: todos los estilos nuevos (vidrio oscuro, podio, chips, placa, tablero 2D). `style.css` solo cambió por el tema oscuro.
- `index.html`: import map con las dependencias, `<canvas>`/tablero se inserta desde JS, `#fx-caption`.

## Contrato de eventos (en `window`)

- `fx:standings-will-render` (cancelable): `app.js` lo emite antes de pintar la tabla con `detail.render()`. Si `fx/ui.js` puede animar el reordenamiento, hace `preventDefault()` y llama a `render()` dentro de `document.startViewTransition`. Si nadie lo cancela, `app.js` pinta normalmente.
- `fx:standings-rendered`: tras pintar posiciones y partidas (`detail.standings`). Si no hubo transición, aquí se aplican el conteo de ratings y los anillos del podio.
- `fx:match-confirmed`: tras confirmar una partida con éxito; dispara `celebrate()` (confeti dorado + onda en el tablero).

## Calidad adaptativa (solo 3D)

Se mide el fps en ventanas de 2 s (la primera ventana tras iniciar o reanudar se descarta):

1. fps < 45: se desactiva el bloom.
2. Sigue < 45: los materiales de cristal (transmisión) se cambian por `MeshStandardMaterial`.
3. Sigue < 30: se libera todo el 3D y se cae al tablero 2D.

Con `navigator.hardwareConcurrency <= 4` se empieza en el nivel 1 (sin bloom ni MSAA). El DPR se limita a 2, el render se pausa con `document.hidden`, y todo se libera en `pagehide` o si se pierde el contexto WebGL.

## Layout dividido (pantallas anchas)

Con `min-width: 1280px` el contenido (`main`) pasa a una columna fija (`--col-w: clamp(600px, 48vw, 820px)`, nunca menor de ~600px) y el tablero ocupa la otra mitad, completo y sin texto encima. Por debajo de 1280px se mantiene el modo anterior (tablero tenue detrás del contenido centrado).

- **Lado del tablero, en un solo lugar:** atributo `data-board-side="right|left"` en `<html>`. Valor por defecto: constante `BOARD_SIDE` en `fx/layout.js` (`right`). Se puede cambiar con `?board=left` o `?board=right`. El CSS (`fx.css`) y la cámara 3D lo leen.
- **Punto de corte:** `SPLIT_QUERY` en `fx/layout.js` y el `@media (min-width: 1280px)` al final de `fx/fx.css` deben coincidir (CSS no puede leer constantes de JS). `index.js` pone `data-fx="loading"` al inicio para que el CSS dividido ya aplique cuando el tablero mide la zona libre.
- **3D:** el canvas sigue ocupando todo el viewport. El tablero se centra en la mitad libre con `camera.setViewOffset(...)` (desplaza el centro de proyección, sin trasladar la escena, así la perspectiva no se deforma); fuera del modo dividido se llama a `clearViewOffset()`. `applyLayout()` se ejecuta al crear el tablero y en cada resize (con debounce), así que también cubre el cruce del punto de corte. El radio de la órbita se calcula para que todo el tablero (marco y piezas) quepa en la mitad libre (`BOARD_SPAN`); la amplitud de la órbita baja de 0.7 a 0.32 rad y el paralaje del ratón a 0.05. En modo dividido el brillo es el mismo que en el modo apilado (no se sube).
- **Viñeta:** en modo dividido es de un solo lado (oscura detrás de la columna, casi transparente sobre el tablero).
- **2D y estático:** la caja `.fx-b2d` deja un padding igual a `--col-w` del lado del contenido y el `perspective-origin` apunta al centro de la mitad libre; opacidad 0.9 (0.75 en estático).
- **Placa `#fx-caption`:** centrada bajo el tablero, dentro de la mitad libre.

Verificado en headless Chrome (software GL) a 1920x1080, 1440x900, 1280x720, 900x900, `?board=left` y `?fx=2d`. Sin scroll horizontal ni errores de consola.

## Placa de torneo (`#fx-caption`)

Construida una sola vez por `createPlaque()` en `fx/plaque.js`; cada jugada solo actualiza nodos de texto (`textContent`, nunca `innerHTML`). `#fx-caption` es `aria-hidden` y `pointer-events: none`; se oculta por debajo de 1150px y queda vacía (oculta) con `?fx=off`.

- **Arriba:** jugadores en versalitas doradas (`white`/`black` del juego), y debajo, en cursiva serif, `ciudad año · apodo` (`city`, `year`, `nickname`).
- **Jugada:** número + SAN en notación figurada dentro de un chip. Blancas `♔♕♖♗♘` ("24. ♗xe7#"), negras `♚♛♜♝♞` ("12… ♞xf2"); peones y enroques sin cambio; la promoción `=Q` pasa a `=♕`. La conversión vive en `figurine()` (`fx/plaque.js`). Las anotaciones del PGN (`!`, `!!`) se muestran; `!!` añade brillo dorado al chip. `+` muestra "Check" (acento naranja) y `#` "Checkmate" (dorado).
- **Final de partida:** durante la pausa (`onEnd` de `createPlayer`) se muestra el resultado (`result` del juego, p. ej. "White wins · 1–0"). En el nivel estático: "Final position" + resultado.
- **Barra de progreso:** línea dorada inferior, `ply actual / total` (el reproductor pasa `total` como tercer argumento de `onMove`).
- **Movimiento:** cada jugada hace un fundido + deslizamiento de 4px (Web Animations, 320ms, bien por debajo de 3 destellos por segundo). Con `prefers-reduced-motion` no hay animación ni transición de la barra.
- **Tipografía:** pila serif del sistema (Iowan Old Style, Palatino Linotype, Palatino, Georgia). Las figuras usan la pila `Segoe UI Symbol`, `Noto Sans Symbols 2`, `Apple Symbols`, `DejaVu Sans` (variable `--pl-fig`); sin fuentes externas.
- **Marco:** borde de 1px con degradado dorado vía `mask` (`.pl::before`), fondo de vidrio oscuro con respaldo semiopaco.
- Metadatos nuevos por partida en `fx/games.js`: `white`, `black`, `city`, `year`, `nickname`, `result`.

## Tooltip de Elo (no es parte de `fx/`)

Junto a "Standings" hay un botón ⓘ (`#elo-info` en `index.html`, estilos en `style.css`, lógica en `tooltip.js`). Funciona también con `?fx=off`. Se abre con hover, foco de teclado y toque; se cierra con `Escape`, al salir/perder el foco o al tocar fuera. La flecha se alinea con el botón vía `--arrow-x` y el ancho se limita a `100vw - 2rem`.

## Ajustar el brillo

Constantes al inicio de `fx/board3d.js` (antes -> ahora): `EXPOSURE` 0.95 (en dividido antes 1.14) -> 0.95; `ENV_INTENSITY` 0.55 (en dividido antes 0.75) -> 0.55; `BLOOM_STRENGTH` 0.6 -> 0.45; `BLOOM_THRESHOLD` 0.6 -> 0.7; `BLOOM_RADIUS` 0.7; `GLOW_BASE` (emisivo de las casillas de la última jugada) 0.95 -> 0.7; `GLOW_PULSE` 0.3 -> 0.2; `FILL_LIGHT` (luz dorada central) 24 -> 18. En 2D (`fx/fx.css`) se bajó el `text-shadow` de las piezas y el brillo de las casillas resaltadas. Para más o menos brillo, cambia solo esos valores.

## Modo fancy / performance

El botón del encabezado (`#look-toggle`) alterna entre dos fondos y guarda la elección en `localStorage` (`look`). Un script en el `<head>` de `index.html` pone `data-look="fancy|performance"` en `<html>` antes de cargar los estilos y recarga la página al cambiar.

- `fancy` (por defecto): este módulo `fx/`.
- `performance`: `fx/index.js` no hace nada (no pone `data-fx`) y `bg.js` muestra el tablero infinito que se desliza, con piezas Unicode moviéndose y el contenido en una isla central. Sin three.js ni WebGL.

## Apagar o forzar el modo

- `?fx=off`: sin fondo ni efectos de UI (la app queda con el tema oscuro y las tarjetas de vidrio).
- `?fx=2d`: fuerza el tablero 2D animado.
- `?board=left|right`: lado del tablero en el layout dividido (por defecto `right`).

## Añadir una partida famosa

1. En `fx/games.js`, agrega un objeto a `GAMES` con `id`, `title`, `place`, `white`, `black`, `city`, `year`, `nickname`, `result`, `pgn` y opcionalmente `notes` (`{ ply: '!!' }`, el ply cuenta medios movimientos desde 1).
2. Valida el PGN: chess.js lanza una excepción en cualquier jugada ilegal (por ejemplo `new Chess().loadPgn(pgn)` en Node con `chess.js@1.4.0` instalado fuera del repo).

## Versiones fijadas (import map en `index.html`)

| Paquete | Versión | Licencia |
| --- | --- | --- |
| three | 0.187.0 | MIT |
| animejs | 5.0.0 | MIT |
| chess.js | 1.4.0 | BSD-2-Clause |
| canvas-confetti | 1.9.4 | ISC |

Notas: anime.js v5 usa `animate`, `createTimeline`, `stagger` (con `grid` y `from`) y `svg.createDrawable`; `THREE.Clock` está obsoleto en 0.187, por eso el bucle mide el tiempo con `performance.now()`.
