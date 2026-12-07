# Modo Online P2P (WebRTC) — Football Heads (Cabezones)

El modo Online usa arquitectura **Host-Client autoritativa sobre WebRTC P2P (`RTCDataChannel`)**:
- **Host (Creador de la sala)**: ejecuta la simulación física completa a 60 FPS (Box2D + goles + clima + reloj) y transmite snapshots compactos por canal de datos UDP/WebRTC (`state` sin ordenamiento) + eventos confiables (`ctrl` ordenado).
- **Cliente (Invitado)**: captura sus propios controles (`Flechas` o `WASD` + `Espacio`/`P`), los envía al Host en tiempo real, aplica predicción local suave para su propio cabezón e interpola la pelota y al jugador Host sin ejecutar una simulación paralela.
- **Servidor central ([server.py](file:///d:/Users/usuario/Downloads/fh_en_1920/fh_en_1920/server.py))**: sirve los archivos estáticos del juego, gestiona salas privadas/públicas (máximo 2 jugadores por sala) y actúa únicamente como **servidor de señalización WebSocket (`/ws`)** para intercambiar ofertas SDP / candidatos ICE de WebRTC (con fallback opcional por relay si dos redes tienen NAT simétrico sin servidor TURN).

---

## Cómo ejecutar el servidor

Requiere únicamente **Python 3** instalado (sin librerías externas ni `npm`).

```powershell
cd "d:\Users\usuario\Downloads\fh_en_1920\fh_en_1920"
python server.py --port 8765
```

(También podés hacer doble clic en `start_server.bat`).

Endpoints disponibles:
- Juego: `http://localhost:8765/index.html`
- Señalización WebSocket: `ws://localhost:8765/ws`
- Directorio público REST: `GET /api/rooms`
- Configuración ICE / TURN: `GET /api/ice-config`
- Estado del servidor: `GET /api/health`

---

## Cómo probar desde dos computadoras o dos pestañas

### 1. En una misma PC (2 pestañas / 2 navegadores)
1. Ejecutá `python server.py`.
2. Abrí `http://localhost:8765/index.html` en dos pestañas distintas.
3. En la Pestaña 1 tocá **ONLINE → Crear Sala**, elegí pública o privada y copiá el código (ej. `K7M9P2`).
4. En la Pestaña 2 tocá **ONLINE → Unirse a una Sala** (ingresá el código) o **Salas Públicas**.
5. Una vez conectados ambos jugadores (`WebRTC P2P`), el Host pulsa **`⚽ INICIAR PARTIDO`**.

### 2. En la misma red local (Wi-Fi / LAN, 2 computadoras distintas)
1. En la PC servidor ejecutá `python server.py` (escucha en `0.0.0.0:8765`) y consultá su IP local (`ipconfig`, por ejemplo `192.168.1.50`).
2. Asegurate de permitir el puerto TCP `8765` en el Firewall de Windows.
3. En la PC 1 abrí `http://localhost:8765/index.html` (o `http://192.168.1.50:8765/index.html`).
4. En la PC 2 abrí `http://192.168.1.50:8765/index.html` — el cliente detectará automáticamente el servidor de señalización WebSocket de esa IP.

### 3. Por Internet (WAN / redes distintas) y configuración TURN
- El juego utiliza servidores STUN públicos (`stun:stun.l.google.com:19302`) por defecto para atravesar NAT estándar.
- Para publicar el servidor en Internet necesitás exponer el puerto TCP `8765` (port forwarding / túnel HTTPS+WSS con `wss://` si usás HTTPS).
- Si ambos jugadores están detrás de NAT simétricos restrictivos donde el P2P directo falle, podés:
  1. Configurar un servidor **TURN** (ej. `coturn`) en [server_config.json](file:///d:/Users/usuario/Downloads/fh_en_1920/fh_en_1920/server_config.json) o mediante variables de entorno `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`.
  2. O usar el respaldo automático `"allowSignalingRelayFallback": true` incluido en `server_config.json` para reenviar paquetes por WebSocket si WebRTC P2P no logra abrir enlace directo en 9 segundos.
