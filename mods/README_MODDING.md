# Guía de Modding — Football Heads (Modo Editor & Mods)

El juego ya **no depende de servidores externos** ni tiene los equipos/torneos hardcodeados a 20 equipos y 38 fechas. Podés crear y moddear campeonatos de dos formas:

---

## 1. Usando el **Modo Editor** dentro del juego
En el menú principal hacé clic en **EDITOR**:
- **Equipos**:
  - Creá equipos nuevos o editá los existentes.
  - **Importar Escudo**: subí cualquier imagen `.png`, `.jpg`, `.webp` o `.svg` desde tu PC (se escala automáticamente a `83x83`, `28x28` y `17x17` para el menú, la tabla y el marcador del partido).
  - **Elegir Jugadores**: buscá y seleccioná cualquier jugador de los 123 cabezones base o creá jugadores nuevos (incluso importando una imagen propia de cabeza!).
- **Campeonatos (con Divisiones, Ascensos, Descensos y Promoción)**:
  - Creá campeonatos con la cantidad de equipos que quieras (2, 4, 6, 8, 12, 20, 24+, ¡incluso cantidad impar! con tabla paginada).
  - Tocá **+ Agregar División** para armar ligas de varias categorías (`Primera División`, `Segunda División`, etc.), eligiendo cuántos equipos ascienden/descienden directo y cuántos juegan **Promoción** (partidos definitorios reales al final de la temporada).
  - Elegí **Ida y Vuelta** o **Solo Ida**. El fixture se genera automáticamente.
  - Hacé clic en **Jugar este campeonato** para activarlo al instante.
- **Estadios**:
  - Creá estadios personalizados importando cualquier imagen de fondo o un spritesheet/atlas grande (como `sprites.png` o cualquier textura multi-estadio) y recortando exactamente la región deseada (`X`, `Y`, `Ancho`, `Alto` o haciendo clic en el visor interactivo de `800×550` con guías de arcos y piso).
  - Podés asociar un **Equipo Local** al estadio (`homeTeam`): cuando juegues con o contra ese equipo (tanto en Campeonato como en 2 Jugadores), el juego seleccionará ese estadio automáticamente.
  - En la pantalla previa al partido tenés dos selectores lado a lado: **Obstáculos** (para elegir `0..23`) y **Estadio** (para elegir el fondo o sobrescribir el automático).
- **Mods (Importar / Exportar)**:
  - Exportá un campeonato completo (con sus equipos, escudos, jugadores y estadios) como `.json` o `.js`.
  - Importá archivos `.json` creados por vos o por otros.

---

## 2. Moddeando por archivos en la carpeta `mods/`
Creá un archivo `mods/mi_liga.js` y sumalo en `index.html` antes de `app.js`:

```html
<script src="mods/mi_liga.js"></script>
```

Ejemplo de `mods/mi_liga.js`:

```js
(function () {
  window.FHModLoader.registerMod({
    players: [
      {
        id: "mi_jugador_1",
        name: "Juan Pérez",
        pNumber: 10,
        head: "HeadSergioAguero" // o customHeadDataUrl: "mods/heads/juan.png"
      }
    ],
    teams: [
      {
        idName: "mi_club",
        name: "Mi Club FC",
        power: 7.5,
        logo: "mods/logos/mi_club.png", // o escudo base ej: "arsenal", o dataURL
        players: ["mi_jugador_1", "p_salah"]
      }
    ],
    championships: [
      {
        id: "mi_torneo",
        name: "Mi Súper Liga",
        doubleRoundRobin: true,
        teams: ["mi_club", "liverpool", "arsenal", "chelsea"],
        // Opcional: múltiples divisiones con ascensos, descensos y Promoción:
        divisions: [
          {
            id: "div_1",
            name: "Primera División",
            teams: ["liverpool", "arsenal", "chelsea", "manchester_city"],
            doubleRoundRobin: true,
            directRelegate: 1,
            playoffRelegate: 1
          },
          {
            id: "div_2",
            name: "Segunda División",
            teams: ["mi_club", "watford", "burnley", "everton"],
            doubleRoundRobin: true,
            directPromote: 1,
            playoffPromote: 1
          }
        ]
      }
    ],
    stadiums: [
      {
        id: "mi_estadio",
        name: "Estadio Monumental",
        homeTeam: "mi_club", // opcional: equipo local que activa este estadio automáticamente
        bgDataUrl: "mods/stadiums/monumental.png", // imagen 800x550 o ruta relativa / dataURL
        mapPhysId: 0 // 0 = Clásico (sin obstáculos), 1..23 = obstáculos físicos originales
      }
    ]
  });
})();
```
