#!/usr/bin/env python3
"""
Football Heads (Cabezones) - Zero-Dependency Static HTTP + WebSocket Signaling Server
Provides:
  - Static game file hosting (HTTP/1.1)
  - RFC 6455 WebSocket signaling at /ws (rooms, public directory, WebRTC SDP/ICE relay)
  - REST endpoints: /api/health, /api/rooms, /api/ice-config
Note: The server NEVER simulates the match. All match physics run P2P Host->Client.
"""

import argparse
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import struct
import time
import urllib.parse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "server_config.json")
WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("image/svg+xml", ".svg")


def load_config():
    cfg = {
        "host": os.environ.get("HOST", "0.0.0.0"),
        "port": int(os.environ.get("PORT", "8765")),
        "iceServers": [
            {"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]}
        ],
        "turn": {"urls": [], "username": "", "credential": ""},
        "allowSignalingRelayFallback": True,
    }
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                disk = json.load(f)
            if isinstance(disk, dict):
                cfg.update(disk)
        except Exception as e:
            print(f"[Server] Warning reading server_config.json: {e}")

    turn_urls = os.environ.get("TURN_URLS", "").strip()
    if turn_urls:
        cfg["turn"] = {
            "urls": [u.strip() for u in turn_urls.split(",") if u.strip()],
            "username": os.environ.get("TURN_USERNAME", ""),
            "credential": os.environ.get("TURN_CREDENTIAL", ""),
        }
    return cfg


def build_ice_servers(cfg):
    servers = list(cfg.get("iceServers") or [])
    turn = cfg.get("turn") or {}
    t_urls = turn.get("urls") or []
    if t_urls:
        entry = {"urls": t_urls}
        if turn.get("username"):
            entry["username"] = turn["username"]
        if turn.get("credential"):
            entry["credential"] = turn["credential"]
        servers.append(entry)
    return servers


def encode_ws_frame(opcode, payload_bytes):
    length = len(payload_bytes)
    header = bytearray()
    header.append(0x80 | (opcode & 0x0F))
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload_bytes


async def read_ws_frame(reader):
    b1_b2 = await reader.readexactly(2)
    b1, b2 = b1_b2[0], b1_b2[1]
    fin = (b1 & 0x80) != 0
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]
    if length > 4 * 1024 * 1024:
        raise ValueError("WebSocket frame too large")
    mask_key = await reader.readexactly(4) if masked else None
    payload = bytearray(await reader.readexactly(length)) if length else bytearray()
    if mask_key:
        for i in range(length):
            payload[i] ^= mask_key[i & 3]
    return fin, opcode, bytes(payload)


class ClientSession:
    def __init__(self, peer_id, writer):
        self.peer_id = peer_id
        self.writer = writer
        self.room_code = None
        self.last_seen = time.monotonic()
        self.closed = False
        self._lock = asyncio.Lock()

    async def send_json(self, obj):
        if self.closed:
            return
        data = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        frame = encode_ws_frame(0x1, data)
        async with self._lock:
            if self.closed:
                return
            try:
                self.writer.write(frame)
                await self.writer.drain()
            except Exception:
                self.closed = True

    async def send_pong(self, data):
        if self.closed:
            return
        frame = encode_ws_frame(0xA, data)
        async with self._lock:
            if self.closed:
                return
            try:
                self.writer.write(frame)
                await self.writer.drain()
            except Exception:
                self.closed = True

    async def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.writer.write(encode_ws_frame(0x8, b""))
            await self.writer.drain()
        except Exception:
            pass
        try:
            self.writer.close()
        except Exception:
            pass


class SignalingServer:
    def __init__(self, cfg):
        self.cfg = cfg
        self.ice_servers = build_ice_servers(cfg)
        self.clients = {}  # peer_id -> ClientSession
        self.rooms = {}    # code -> room dict

    def gen_room_code(self):
        for _ in range(50):
            code = "".join(random.choice(CODE_ALPHABET) for _ in range(6))
            if code not in self.rooms:
                return code
        return str(int(time.time() * 1000))[-6:]

    def get_room_status_label(self, room):
        st = room.get("status", "waiting")
        if st == "playing":
            return "En partida"
        if room.get("guest") is not None:
            return "Jugadores conectados"
        return "Esperando jugador"

    def serialize_public_room(self, room):
        has_guest = room.get("guest") is not None
        return {
            "code": room["code"],
            "name": room["name"],
            "hostName": room["host"]["name"],
            "playersCount": 2 if has_guest else 1,
            "maxPlayers": 2,
            "status": room.get("status", "waiting"),
            "statusLabel": self.get_room_status_label(room),
            "isFull": has_guest,
            "createdAt": room["createdAt"],
        }

    def serialize_room_detail(self, room):
        return {
            "code": room["code"],
            "name": room["name"],
            "isPublic": room["isPublic"],
            "status": room["status"],
            "statusLabel": self.get_room_status_label(room),
            "host": room["host"],
            "guest": room["guest"],
            "settings": room["settings"],
        }

    def get_public_rooms(self):
        out = []
        for room in self.rooms.values():
            if room.get("isPublic"):
                out.append(self.serialize_public_room(room))
        out.sort(key=lambda r: (r["isFull"], r["status"] == "playing", -r["createdAt"]))
        return out

    async def broadcast_directory(self):
        payload = {"type": "rooms_updated", "rooms": self.get_public_rooms()}
        for peer in list(self.clients.values()):
            if not peer.closed and not peer.room_code:
                await peer.send_json(payload)

    async def handle_ws_message(self, session, msg):
        session.last_seen = time.monotonic()
        mtype = msg.get("type")

        if mtype == "ping":
            await session.send_json({"type": "pong", "ts": msg.get("ts")})
            return

        if mtype == "list_rooms":
            await session.send_json({"type": "rooms_list", "rooms": self.get_public_rooms()})
            return

        if mtype == "create_room":
            if session.room_code:
                await self.leave_room(session, notify=True)
            code = self.gen_room_code()
            host_name = str(msg.get("playerName") or "Anfitrión")[:24].strip() or "Anfitrión"
            room_name = str(msg.get("roomName") or f"Sala de {host_name}")[:36].strip()
            is_public = bool(msg.get("isPublic", True))
            host_meta = {
                "peerId": session.peer_id,
                "name": host_name,
                "teamId": str(msg.get("teamId") or "arsenal"),
                "headPath": str(msg.get("headPath") or "HeadHarryKaneRight.png"),
                "playerName": str(msg.get("footballerName") or "Player"),
                "connected": True,
            }
            room = {
                "code": code,
                "name": room_name,
                "isPublic": is_public,
                "status": "waiting",
                "host": host_meta,
                "guest": None,
                "settings": msg.get("settings") or {
                    "fieldID": 0,
                    "stadiumId": "classic",
                    "weather": False,
                    "angry_fans": False,
                    "duration": 60,
                },
                "createdAt": int(time.time()),
            }
            self.rooms[code] = room
            session.room_code = code
            await session.send_json({
                "type": "room_created",
                "role": "host",
                "peerId": session.peer_id,
                "room": self.serialize_room_detail(room),
                "iceServers": self.ice_servers,
                "allowRelayFallback": bool(self.cfg.get("allowSignalingRelayFallback", True)),
            })
            if is_public:
                await self.broadcast_directory()
            return

        if mtype == "join_room":
            code = str(msg.get("code") or "").strip().upper()
            if not code or len(code) < 4:
                await session.send_json({"type": "error", "code": "INVALID_CODE", "message": "Ingresá un código de sala válido."})
                return
            room = self.rooms.get(code)
            if not room:
                await session.send_json({"type": "error", "code": "ROOM_NOT_FOUND", "message": f"La sala \"{code}\" no existe o fue cerrada."})
                return
            if room["host"]["peerId"] == session.peer_id:
                await session.send_json({"type": "error", "code": "ALREADY_IN_ROOM", "message": "Ya sos el anfitrión de esta sala."})
                return
            if room["guest"] is not None:
                await session.send_json({"type": "error", "code": "ROOM_FULL", "message": "La sala ya está llena (2/2 jugadores)."})
                return
            if room["status"] == "playing":
                await session.send_json({"type": "error", "code": "MATCH_IN_PROGRESS", "message": "Esta sala ya está en medio de un partido."})
                return

            if session.room_code:
                await self.leave_room(session, notify=True)

            guest_name = str(msg.get("playerName") or "Invitado")[:24].strip() or "Invitado"
            room["guest"] = {
                "peerId": session.peer_id,
                "name": guest_name,
                "teamId": str(msg.get("teamId") or "chelsea"),
                "headPath": str(msg.get("headPath") or "HeadEdenHazardLeft.png"),
                "playerName": str(msg.get("footballerName") or "Player 2"),
                "connected": True,
            }
            room["status"] = "connected"
            session.room_code = code

            detail = self.serialize_room_detail(room)
            await session.send_json({
                "type": "room_joined",
                "role": "client",
                "peerId": session.peer_id,
                "room": detail,
                "iceServers": self.ice_servers,
                "allowRelayFallback": bool(self.cfg.get("allowSignalingRelayFallback", True)),
            })
            host_sess = self.clients.get(room["host"]["peerId"])
            if host_sess:
                await host_sess.send_json({"type": "peer_joined", "room": detail})
            if room["isPublic"]:
                await self.broadcast_directory()
            return

        if mtype == "leave_room":
            await self.leave_room(session, notify=True)
            return

        if mtype == "update_room":
            room = self.rooms.get(session.room_code or "")
            if not room:
                return
            if room["host"]["peerId"] == session.peer_id:
                if "isPublic" in msg:
                    room["isPublic"] = bool(msg["isPublic"])
                if "status" in msg and msg["status"] in ("waiting", "connected", "playing"):
                    room["status"] = msg["status"]
                if "settings" in msg and isinstance(msg["settings"], dict):
                    room["settings"].update(msg["settings"])
                if "playerMeta" in msg and isinstance(msg["playerMeta"], dict):
                    room["host"].update(msg["playerMeta"])
            elif room["guest"] and room["guest"]["peerId"] == session.peer_id:
                if "playerMeta" in msg and isinstance(msg["playerMeta"], dict):
                    room["guest"].update(msg["playerMeta"])

            detail = self.serialize_room_detail(room)
            host_sess = self.clients.get(room["host"]["peerId"])
            guest_sess = self.clients.get(room["guest"]["peerId"]) if room["guest"] else None
            if host_sess:
                await host_sess.send_json({"type": "room_updated", "room": detail})
            if guest_sess:
                await guest_sess.send_json({"type": "room_updated", "room": detail})
            await self.broadcast_directory()
            return

        if mtype == "rtc_signal":
            room = self.rooms.get(session.room_code or "")
            if not room or not room["guest"]:
                return
            target_id = (
                room["guest"]["peerId"]
                if room["host"]["peerId"] == session.peer_id
                else room["host"]["peerId"]
            )
            target = self.clients.get(target_id)
            if target and not target.closed:
                await target.send_json({
                    "type": "rtc_signal",
                    "from": session.peer_id,
                    "signalType": msg.get("signalType"),
                    "data": msg.get("data"),
                })
            return

        if mtype == "relay_msg":
            # Optional relay fallback when P2P UDP/NAT fails without a TURN server.
            # Server strictly forwards opaque packets without touching or simulating state.
            room = self.rooms.get(session.room_code or "")
            if not room or not room["guest"]:
                return
            target_id = (
                room["guest"]["peerId"]
                if room["host"]["peerId"] == session.peer_id
                else room["host"]["peerId"]
            )
            target = self.clients.get(target_id)
            if target and not target.closed:
                await target.send_json({
                    "type": "relay_msg",
                    "channel": msg.get("channel", "ctrl"),
                    "payload": msg.get("payload"),
                })
            return

    async def leave_room(self, session, notify=True):
        code = session.room_code
        session.room_code = None
        if not code or code not in self.rooms:
            return
        room = self.rooms[code]
        was_public = room.get("isPublic", False)

        if room["host"]["peerId"] == session.peer_id:
            # Host left: destroy room and notify guest
            guest = room.get("guest")
            del self.rooms[code]
            if notify and guest:
                g_sess = self.clients.get(guest["peerId"])
                if g_sess and not g_sess.closed:
                    g_sess.room_code = None
                    await g_sess.send_json({
                        "type": "host_disconnected",
                        "code": code,
                        "message": "El anfitrión cerró la sala o perdió la conexión.",
                    })
            if was_public:
                await self.broadcast_directory()
        elif room.get("guest") and room["guest"]["peerId"] == session.peer_id:
            # Guest left: reopen room to waiting
            left_name = room["guest"]["name"]
            room["guest"] = None
            room["status"] = "waiting"
            if notify:
                h_sess = self.clients.get(room["host"]["peerId"])
                if h_sess and not h_sess.closed:
                    await h_sess.send_json({
                        "type": "peer_left",
                        "room": self.serialize_room_detail(room),
                        "message": f"{left_name} abandonó la sala.",
                    })
            if was_public:
                await self.broadcast_directory()

    async def sweep_stale_sessions(self):
        while True:
            await asyncio.sleep(5)
            now = time.monotonic()
            stale = [s for s in self.clients.values() if now - s.last_seen > 40]
            for s in stale:
                self.clients.pop(s.peer_id, None)
                await self.leave_room(s, notify=True)
                await s.close()

    async def handle_connection(self, reader, writer):
        try:
            raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10)
        except Exception:
            try:
                writer.close()
            except Exception:
                pass
            return

        lines = raw_head.decode("iso-8859-1", errors="replace").split("\r\n")
        if not lines or not lines[0]:
            writer.close()
            return

        req_parts = lines[0].split(" ")
        if len(req_parts) < 2:
            writer.close()
            return
        method = req_parts[0].upper()
        raw_target = req_parts[1]
        parsed = urllib.parse.urlparse(raw_target)
        path = urllib.parse.unquote(parsed.path)

        headers = {}
        for ln in lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        if headers.get("upgrade", "").lower() == "websocket" and path == "/ws":
            await self.serve_websocket(reader, writer, headers)
            return

        await self.serve_http(writer, method, path)

    async def serve_http(self, writer, method, path):
        try:
            if method not in ("GET", "HEAD"):
                writer.write(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
                await writer.drain()
                writer.close()
                return

            if path == "/api/health":
                body = json.dumps({
                    "ok": True,
                    "rooms": len(self.rooms),
                    "publicRooms": len(self.get_public_rooms()),
                    "clients": len(self.clients),
                }).encode("utf-8")
                await self._send_http_bytes(writer, 200, "OK", "application/json; charset=utf-8", body, method)
                return

            if path == "/api/rooms":
                body = json.dumps({"rooms": self.get_public_rooms()}).encode("utf-8")
                await self._send_http_bytes(writer, 200, "OK", "application/json; charset=utf-8", body, method)
                return

            if path == "/api/ice-config":
                body = json.dumps({
                    "iceServers": self.ice_servers,
                    "allowRelayFallback": bool(self.cfg.get("allowSignalingRelayFallback", True)),
                }).encode("utf-8")
                await self._send_http_bytes(writer, 200, "OK", "application/json; charset=utf-8", body, method)
                return

            if path == "/" or path == "":
                path = "/index.html"

            rel = path.lstrip("/").replace("/", os.sep)
            full_path = os.path.abspath(os.path.join(BASE_DIR, rel))
            if not full_path.startswith(os.path.abspath(BASE_DIR)) or not os.path.isfile(full_path):
                body = b"404 Not Found"
                await self._send_http_bytes(writer, 404, "Not Found", "text/plain; charset=utf-8", body, method)
                return

            ctype, _ = mimetypes.guess_type(full_path)
            if not ctype:
                ctype = "application/octet-stream"
            with open(full_path, "rb") as f:
                data = f.read()
            await self._send_http_bytes(writer, 200, "OK", ctype, data, method)
        except Exception:
            try:
                writer.close()
            except Exception:
                pass

    async def _send_http_bytes(self, writer, status_code, reason, ctype, data, method="GET"):
        hdr = (
            f"HTTP/1.1 {status_code} {reason}\r\n"
            f"Content-Type: {ctype}\r\n"
            f"Content-Length: {len(data)}\r\n"
            f"Access-Control-Allow-Origin: *\r\n"
            f"Cache-Control: no-cache, no-store, must-revalidate\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("iso-8859-1")
        writer.write(hdr)
        if method != "HEAD":
            writer.write(data)
        await writer.drain()
        writer.close()

    async def serve_websocket(self, reader, writer, headers):
        key = headers.get("sec-websocket-key")
        if not key:
            writer.close()
            return
        accept = base64.b64encode(hashlib.sha1((key + WS_MAGIC).encode("ascii")).digest()).decode("ascii")
        resp = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode("ascii")
        writer.write(resp)
        await writer.drain()

        peer_id = "p_" + "".join(random.choice(CODE_ALPHABET.lower()) for _ in range(8))
        session = ClientSession(peer_id, writer)
        self.clients[peer_id] = session
        await session.send_json({
            "type": "welcome",
            "peerId": peer_id,
            "iceServers": self.ice_servers,
            "allowRelayFallback": bool(self.cfg.get("allowSignalingRelayFallback", True)),
        })

        frag_buf = bytearray()
        frag_opcode = None
        try:
            while not session.closed:
                fin, opcode, payload = await read_ws_frame(reader)
                session.last_seen = time.monotonic()
                if opcode == 0x8:
                    break
                if opcode == 0x9:
                    await session.send_pong(payload)
                    continue
                if opcode == 0xA:
                    continue
                if opcode in (0x1, 0x2):
                    if fin:
                        if opcode == 0x1:
                            msg = json.loads(payload.decode("utf-8"))
                            await self.handle_ws_message(session, msg)
                    else:
                        frag_opcode = opcode
                        frag_buf = bytearray(payload)
                elif opcode == 0x0 and frag_opcode is not None:
                    frag_buf.extend(payload)
                    if fin:
                        if frag_opcode == 0x1:
                            msg = json.loads(frag_buf.decode("utf-8"))
                            await self.handle_ws_message(session, msg)
                        frag_buf.clear()
                        frag_opcode = None
        except (asyncio.IncompleteReadError, ConnectionResetError, BrokenPipeError):
            pass
        except Exception as e:
            print(f"[WS {peer_id}] error: {e}")
        finally:
            self.clients.pop(peer_id, None)
            await self.leave_room(session, notify=True)
            await session.close()


async def main():
    parser = argparse.ArgumentParser(description="Football Heads Online Signaling & Static Server")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args()

    cfg = load_config()
    host = args.host or cfg.get("host", "0.0.0.0")
    port = args.port or int(cfg.get("port", 8765))

    srv_app = SignalingServer(cfg)
    asyncio.create_task(srv_app.sweep_stale_sessions())
    server = await asyncio.start_server(srv_app.handle_connection, host, port)
    addrs = ", ".join(str(s.getsockname()) for s in server.sockets)
    print(f"[FH Signaling Server] Serving HTTP & WebSocket /ws on {addrs}")
    print(f"[FH Signaling Server] Open http://localhost:{port}/index.html")
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[FH Signaling Server] Stopped.")
