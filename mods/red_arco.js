(function () {
  "use strict";

  console.log("[Mod Red] Cargando Mod de Red para los Arcos...");

  // 1. Generador procedural de la textura de red (sin necesidad de imagen externa)
  function crearTexturaRed() {
    var canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 100;
    var ctx = canvas.getContext("2d");
    
    // Fondo transparente
    ctx.clearRect(0, 0, 100, 100);
    
    // Líneas de la red (blanco semi-transparente)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
    ctx.lineWidth = 1.5;
    
    // Dibujamos una malla diagonal (como las redes de fútbol reales)
    for (var i = -100; i < 100; i += 12) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 100, 100);
      ctx.stroke();
      
      ctx.beginPath();
      ctx.moveTo(i + 100, 0);
      ctx.lineTo(i, 100);
      ctx.stroke();
    }
    
    // Le decimos a PixiJS que cree una textura desde el canvas
    return PIXI.Texture.from(canvas);
  }

  // 2. Esperamos a que el motor PixiJS esté completamente cargado
  window.addEventListener("load", function () {
    // Damos 1 segundo de margen para que el juego instancie sus managers
    setTimeout(function () {
      if (!window.FH_GAME_INSTANCE || !window.FH_GAME_INSTANCE.graphicsManager) {
        console.warn("[Mod Red] Error: No se encontró el GraphicsManager.");
        return;
      }

      var game = window.FH_GAME_INSTANCE;
      var gm = game.graphicsManager;
      var netTexture = crearTexturaRed();
      
      var netsAdded = false;

      // 3. Hookeamos el gameLoop para inyectar la red justo cuando empieza el partido
      var originalGameLoop = gm.gameLoop;
      gm.gameLoop = function () {
        originalGameLoop.apply(this, arguments);

        // Verificamos si estamos en la pantalla de juego y si la red ya fue añadida
        var gameplayWin = game.windowManager && game.windowManager.gameplayWindow;
        if (gameplayWin && gameplayWin.inGamePanel && !netsAdded) {
          
          // Buscamos el contenedor principal del estadio/campo
          // En este juego suele ser el fondo o un contenedor base del gameplay.
          var container = gm.getContainer("gameplay_background") || gm.stage;
          
          if (container) {
            // Creamos un contenedor para las redes, para asegurarnos de mandarlas al fondo
            var redContainer = new PIXI.Container();
            redContainer.name = "redes_arco_mod";
            
            // --- ARCO IZQUIERDO ---
            var netLeft = new PIXI.Sprite(netTexture);
            // Ajustamos el tamaño para que cubra el arco izquierdo
            netLeft.width = 140;  
            netLeft.height = 180; 
            netLeft.x = -10;      // Coordenada X en el campo (a la izquierda)
            netLeft.y = 285;      // Coordenada Y (altura del arco)
            netLeft.tint = 0xFFFFFF; 
            redContainer.addChild(netLeft);

            // --- ARCO DERECHO ---
            var netRight = new PIXI.Sprite(netTexture);
            // Ajustamos el tamaño para el arco derecho
            netRight.width = 140;
            netRight.height = 180;
            netRight.x = 670;     // Coordenada X en el campo (a la derecha)
            netRight.y = 285;     // Misma altura
            netRight.tint = 0xFFFFFF;
            redContainer.addChild(netRight);

            // Insertamos el contenedor de las redes en el fondo (índice 0) 
            // para que los jugadores y la pelota pasen por delante
            container.addChildAt(redContainer, 0);
            
            netsAdded = true;
            console.log("[Mod Red] ¡Redes de arco inyectadas exitosamente!");
          }
        }
      };
      
      // Si el jugador sale del partido y vuelve a entrar, reseteamos el flag
      var originalShowWindow = game.windowManager.showWindow;
      if (originalShowWindow) {
        game.windowManager.showWindow = function(winId) {
          if (winId === "mainMenuWindow") {
             netsAdded = false; // Permite volver a inyectar en el próximo partido
             var oldNets = gm.stage.getChildByName("redes_arco_mod");
             if (oldNets) gm.stage.removeChild(oldNets);
          }
          originalShowWindow.apply(this, arguments);
        };
      }
      
    }, 1000);
  });
})();