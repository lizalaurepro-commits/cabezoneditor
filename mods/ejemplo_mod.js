/**
 * Ejemplo de Mod para Football Heads
 * Podes copiar este archivo, editarlo y agregarlo en index.html
 * para crear tus propios equipos, jugadores, escudos y campeonatos.
 */
(function () {
  if (!window.FHModLoader) return;

  window.FHModLoader.registerMod({
    championships: [
      {
        id: "copa_big_six",
        name: "Copa Big Six (Mod Ejemplo)",
        doubleRoundRobin: true,
        teams: [
          "arsenal",
          "chelsea",
          "liverpool",
          "manchester_city",
          "manchester_united",
          "tottenham_hotspur"
        ]
      }
    ]
  });
})();
