/**
 * Football Heads (Cabezones) - Real P2P WebRTC Online Multiplayer
 * Architecture:
 *  - Authoritative Host-Client simulation reusing existing Box2DWeb + PixiJS engine.
 *  - Python signaling server (/ws) for rooms, codes, public directory & WebRTC SDP/ICE relay.
 *  - Dual WebRTC RTCDataChannels: "ctrl" (reliable ordered) + "state" (unreliable unordered 60Hz).
 *  - Snapshot interpolation for Ball, Host & Client (Fully Authoritative Visuals).
 */
(function (global) {
  "use strict";

  var overlayEl = null;
  var hudEl = null;
  var postMatchEl = null;

  var DEFAULT_PLAYER_NAME = "Jugador";
  try {
    var savedNick = global.localStorage && global.localStorage.getItem("fh_online_nick");
    if (savedNick) DEFAULT_PLAYER_NAME = savedNick;
  } catch (e) {}

  function defaultWsUrl() {
    if (global.location && global.location.protocol && global.location.protocol.indexOf("http") === 0 && global.location.host) {
      var wsProto = global.location.protocol === "https:" ? "wss:" : "ws:";
      return wsProto + "//" + global.location.host + "/ws";
    }
    return "ws://localhost:8765/ws";
  }

  var state = {
    view: "hub", // "hub" | "create" | "join" | "directory" | "room"
    serverUrl: defaultWsUrl(),
    playerName: DEFAULT_PLAYER_NAME,
    ws: null,
    wsStatus: "disconnected", // "disconnected" | "connecting" | "connected"
    peerId: null,
    iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }],
    allowRelayFallback: true,

    // Room state
    room: null,
    role: null, // "host" | "client"
    publicRooms: [],
    loadingRooms: false,
    pendingTimeout: null,
    banner: null, // { type: "err"|"info"|"ok", text: "..." }

    // Selection in room
    myTeamId: "arsenal",
    myPlayerIdx: 0,
    createRoomName: "",
    createIsPublic: true,
    joinCodeInput: "",

    // WebRTC P2P state
    pc: null,
    dcCtrl: null,
    dcState: null,
    rtcStatus: "idle", // "idle" | "connecting" | "connected" | "relay" | "failed"
    transportLabel: "Sin P2P",
    iceCandidateQueue: [],
    rtcTimeoutTimer: null,
    pingMs: null,
    pingTimer: null,
    hbTimer: null,

    // Match runtime state
    inMatch: false,
    matchConfig: null,
    remoteInputs: { seq: 0, l: false, r: false, u: false, d: false, k: false, prevU: false },
    localClientInputs: { seq: 0, l: false, r: false, u: false, d: false, k: false },
    clientKeyListenerBound: null,
    hostSeq: 0,
    lastHostSeqSeen: -1,
    snapshots: [],
    lastSnapshotArrival: 0,
    prevBallVx: 0,
    prevBallVy: 0,
    lastEndMatchTs: 0,
    remoteCustomAssets: { hostLogo: null, hostHead: null, guestLogo: null, guestHead: null, stadiumBg: null }
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function copyTextToClipboard(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setBanner("ok", okMsg);
      }).catch(function () {
        fallbackCopy(text, okMsg);
      });
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setBanner("ok", okMsg);
    } catch (e) {
      setBanner("info", "Código de sala: " + text);
    }
  }

  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function r3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }

  function playClick() {
    try {
      if (global.FH_GAME_INSTANCE && global.FH_GAME_INSTANCE.soundManager) {
        global.FH_GAME_INSTANCE.soundManager.playSound("buttonSound");
      }
    } catch (e) {}
  }

  function setBanner(type, text) {
    state.banner = text ? { type: type || "info", text: text } : null;
    render();
  }

  function clearPendingTimeout() {
    if (state.pendingTimeout) {
      clearTimeout(state.pendingTimeout);
      state.pendingTimeout = null;
    }
  }

  function getTeamList() {
    var map = global.FHModLoader ? global.FHModLoader.getAllTeamsMap() : {};
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function getTeamObj(teamId) {
    var map = global.FHModLoader ? global.FHModLoader.getAllTeamsMap() : {};
    return map[teamId] || map[Object.keys(map)[0]] || { idName: "arsenal", name: "Arsenal", players: [] };
  }

  function resolveHeadInfo(teamObj, idx) {
    var pMap = global.FHModLoader ? global.FHModLoader.getAllPlayersMap() : {};
    var sq = (teamObj && Array.isArray(teamObj.players)) ? teamObj.players : [];
    var pId = sq[idx % Math.max(1, sq.length)];
    var pObj = pId ? (typeof pId === "string" ? pMap[pId] : pId) : null;
    if (!pObj) return { name: "Jugador", headPathRight: "HeadHarryKaneRight.png", headPathLeft: "HeadHarryKaneLeft.png", customDataUrl: "" };
    var pName = global.FHModLoader ? global.FHModLoader.getDisplayName(pObj) : (pObj.name || "Jugador");
    if (pObj.customHeadDataUrl) {
      return { name: pName, headPathRight: "online_custom_head", headPathLeft: "online_custom_head", customDataUrl: pObj.customHeadDataUrl };
    }
    var base = pObj.head || "HeadHarryKane";
    return {
      name: pName,
      headPathRight: pObj.rightHead ? (pObj.rightHead.replace(/\.png$/i, "") + ".png") : (base + "Right.png"),
      headPathLeft: pObj.leftHead ? (pObj.leftHead.replace(/\.png$/i, "") + ".png") : (base + "Left.png"),
      customDataUrl: ""
    };
  }

  function getThumbForTeam(tObj) {
    if (!tObj) return "";
    if (tObj.logoDataUrl) return tObj.logoDataUrl;
    var gm = global.FH_GRAPHICS_MANAGER;
    var key = (tObj.logo || tObj.idName || "arsenal").replace(/\.png$/i, "") + "_83.png";
    if (!gm || !gm.texturesSearchList || !gm.texturesSearchList[key]) return "";
    try {
      var tex = gm.texturesSearchList[key];
      var src = tex.baseTexture.resource.source;
      var fr = tex.frame;
      var c = document.createElement("canvas");
      c.width = fr.width || 83;
      c.height = fr.height || 83;
      c.getContext("2d").drawImage(src, fr.x, fr.y, fr.width, fr.height, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    } catch (e) { return ""; }
  }

  function getThumbForHead(headPath, customDataUrl) {
    if (customDataUrl) return customDataUrl;
    var gm = global.FH_GRAPHICS_MANAGER;
    if (!gm || !gm.texturesSearchList || !gm.texturesSearchList[headPath]) return "";
    try {
      var tex = gm.texturesSearchList[headPath];
      var src = tex.baseTexture.resource.source;
      var fr = tex.frame;
      var c = document.createElement("canvas");
      c.width = fr.width || 50;
      c.height = fr.height || 50;
      c.getContext("2d").drawImage(src, fr.x, fr.y, fr.width, fr.height, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    } catch (e) { return ""; }
  }

  // ==================== SIGNALING WEBSOCKET ====================
  function ensureWS(onOpenCb) {
    if (state.ws && state.ws.readyState === 1) {
      if (onOpenCb) onOpenCb();
      return;
    }
    if (state.ws && state.ws.readyState === 0) {
      if (onOpenCb) {
        var waitOnce = function () {
          if (state.ws && state.ws.readyState === 1) { onOpenCb(); }
        };
        state.ws.addEventListener("open", waitOnce, { once: true });
      }
      return;
    }

    try { if (state.ws) state.ws.close(); } catch (e) {}
    state.wsStatus = "connecting";
    render();

    var ws;
    try {
      ws = new WebSocket(state.serverUrl);
    } catch (err) {
      state.wsStatus = "disconnected";
      setBanner("err", "URL del servidor inválida: " + err.message);
      return;
    }
    state.ws = ws;

    var connectTimer = setTimeout(function () {
      if (state.ws === ws && ws.readyState !== 1) {
        try { ws.close(); } catch (e) {}
        state.wsStatus = "disconnected";
        clearPendingTimeout();
        setBanner("err", "No se pudo conectar al servidor (" + state.serverUrl + "). Verificá que server.py esté ejecutándose.");
      }
    }, 6000);

    ws.onopen = function () {
      clearTimeout(connectTimer);
      state.wsStatus = "connected";
      if (state.hbTimer) clearInterval(state.hbTimer);
      state.hbTimer = setInterval(function () {
        if (state.ws && state.ws.readyState === 1) {
          wsSend({ type: "ping", ts: Date.now() });
        }
      }, 12000);
      render();
      if (onOpenCb) onOpenCb();
    };

    ws.onmessage = function (ev) {
      try {
        var msg = JSON.parse(ev.data);
        handleWsMessage(msg);
      } catch (e) {}
    };

    ws.onerror = function () {
      clearTimeout(connectTimer);
      state.wsStatus = "disconnected";
      clearPendingTimeout();
      if (state.inMatch && state.rtcStatus !== "connected") {
        abortMatchWithError("Se perdió la conexión con el servidor de señalización.");
      } else {
        setBanner("err", "Error de conexión con el servidor (" + state.serverUrl + "). Ejecutá server.py para habilitar el modo online.");
      }
    };

    ws.onclose = function () {
      clearTimeout(connectTimer);
      if (state.hbTimer) { clearInterval(state.hbTimer); state.hbTimer = null; }
      state.wsStatus = "disconnected";
      clearPendingTimeout();
      if (state.inMatch && state.rtcStatus === "relay") {
        abortMatchWithError("Se interrumpió la conexión de señalización durante el partido.");
      } else if (state.room && state.rtcStatus !== "connected") {
        state.room = null;
        state.role = null;
        cleanupWebRTC();
        state.view = "hub";
        setBanner("err", "Desconectado del servidor de señalización.");
      } else {
        render();
      }
    };
  }

  function wsSend(obj) {
    if (state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  function handleWsMessage(msg) {
    switch (msg.type) {
      case "welcome":
        state.peerId = msg.peerId;
        if (Array.isArray(msg.iceServers) && msg.iceServers.length) state.iceServers = msg.iceServers;
        if (typeof msg.allowRelayFallback === "boolean") state.allowRelayFallback = msg.allowRelayFallback;
        break;

      case "pong":
        break;

      case "error":
        clearPendingTimeout();
        setBanner("err", msg.message || "Error del servidor (" + (msg.code || "ERR") + ").");
        break;

      case "rooms_list":
      case "rooms_updated":
        state.loadingRooms = false;
        state.publicRooms = Array.isArray(msg.rooms) ? msg.rooms : [];
        render();
        break;

      case "room_created":
        clearPendingTimeout();
        state.role = "host";
        state.room = msg.room;
        if (Array.isArray(msg.iceServers)) state.iceServers = msg.iceServers;
        if (typeof msg.allowRelayFallback === "boolean") state.allowRelayFallback = msg.allowRelayFallback;
        state.view = "room";
        state.rtcStatus = "idle";
        state.transportLabel = "Esperando rival";
        setBanner("ok", "Sala creada (" + msg.room.code + "). Compartí el código para jugar.");
        break;

      case "room_joined":
        clearPendingTimeout();
        state.role = "client";
        state.room = msg.room;
        if (Array.isArray(msg.iceServers)) state.iceServers = msg.iceServers;
        if (typeof msg.allowRelayFallback === "boolean") state.allowRelayFallback = msg.allowRelayFallback;
        state.view = "room";
        state.rtcStatus = "connecting";
        state.transportLabel = "Conectando P2P...";
        setBanner("info", "Conectado a la sala " + msg.room.code + ". Estableciendo enlace P2P...");
        startWebRTCAsClient();
        break;

      case "peer_joined":
        state.room = msg.room;
        state.rtcStatus = "connecting";
        state.transportLabel = "Negociando WebRTC P2P...";
        setBanner("info", (msg.room.guest ? msg.room.guest.name : "Rival") + " se unió. Negociando canal WebRTC P2P...");
        startWebRTCAsHost();
        break;

      case "room_updated":
        state.room = msg.room;
        render();
        break;

      case "peer_left":
        state.room = msg.room;
        cleanupWebRTC();
        state.rtcStatus = "idle";
        state.transportLabel = "Esperando rival";
        if (state.inMatch) {
          abortMatchWithError(msg.message || "El otro jugador abandonó la partida.");
        } else {
          setBanner("err", msg.message || "El segundo jugador abandonó la sala.");
        }
        break;

      case "host_disconnected":
        state.room = null;
        state.role = null;
        cleanupWebRTC();
        if (state.inMatch) {
          abortMatchWithError(msg.message || "El anfitrión perdió conexión.");
        } else {
          state.view = "hub";
          setBanner("err", msg.message || "El anfitrión cerró la sala.");
        }
        break;

      case "rtc_signal":
        handleIncomingRtcSignal(msg);
        break;

      case "relay_msg":
        handleTransportPayload(msg.channel || "ctrl", msg.payload);
        break;
    }
  }

  // ==================== WEBRTC P2P + DATA CHANNELS ====================
  function cleanupWebRTC() {
    if (state.rtcTimeoutTimer) { clearTimeout(state.rtcTimeoutTimer); state.rtcTimeoutTimer = null; }
    if (state.pingTimer) { clearInterval(state.pingTimer); state.pingTimer = null; }
    state.iceCandidateQueue = [];
    state.pingMs = null;
    try { if (state.dcCtrl) state.dcCtrl.close(); } catch (e) {}
    try { if (state.dcState) state.dcState.close(); } catch (e) {}
    try { if (state.pc) state.pc.close(); } catch (e) {}
    state.dcCtrl = null;
    state.dcState = null;
    state.pc = null;
  }

  function createPeerConnection() {
    cleanupWebRTC();
    if (typeof RTCPeerConnection === "undefined") {
      activateRelayFallback("WebRTC no disponible en este navegador.");
      return null;
    }
    var pc = new RTCPeerConnection({ iceServers: state.iceServers });
    state.pc = pc;

    pc.onicecandidate = function (ev) {
      if (ev.candidate) {
        wsSend({ type: "rtc_signal", signalType: "ice", data: ev.candidate });
      }
    };

    pc.oniceconnectionstatechange = function () {
      if (!state.pc || state.pc !== pc) return;
      var st = pc.iceConnectionState;
      if (st === "connected" || st === "completed") {
        inspectWebRtcStats(pc);
      } else if (st === "failed") {
        activateRelayFallback("ICE P2P falló detrás de NAT/Firewall.");
      } else if (st === "disconnected") {
        if (state.inMatch && state.rtcStatus === "connected") {
          setTimeout(function () {
            if (state.pc === pc && pc.iceConnectionState === "disconnected") {
              abortMatchWithError("Conexión P2P interrumpida con el rival.");
            }
          }, 4500);
        }
      }
    };

    state.rtcTimeoutTimer = setTimeout(function () {
      if (state.pc === pc && state.rtcStatus === "connecting") {
        activateRelayFallback("Tiempo de espera P2P agotado.");
      }
    }, 9000);

    return pc;
  }

  function bindDataChannels() {
    if (state.dcCtrl) {
      state.dcCtrl.onopen = function () { checkChannelsReady(); };
      state.dcCtrl.onmessage = function (ev) {
        try { handleTransportPayload("ctrl", JSON.parse(ev.data)); } catch (e) {}
      };
      state.dcCtrl.onclose = function () {
        if (state.inMatch && state.rtcStatus === "connected") {
          abortMatchWithError("Canal P2P cerrado por el rival.");
        }
      };
    }
    if (state.dcState) {
      state.dcState.onopen = function () { checkChannelsReady(); };
      state.dcState.onmessage = function (ev) {
        try { handleTransportPayload("state", JSON.parse(ev.data)); } catch (e) {}
      };
    }
  }

  function checkChannelsReady() {
    if (!state.dcCtrl || !state.dcState) return;
    if (state.dcCtrl.readyState === "open" && state.dcState.readyState === "open") {
      if (state.rtcTimeoutTimer) { clearTimeout(state.rtcTimeoutTimer); state.rtcTimeoutTimer = null; }
      state.rtcStatus = "connected";
      state.transportLabel = "WebRTC P2P";
      if (state.pc) inspectWebRtcStats(state.pc);
      startPingLoop();
      setBanner("ok", "Conexión P2P WebRTC lista (" + state.transportLabel + ").");
      sendMyCustomAssets();
      render();
    }
  }

  function inspectWebRtcStats(pc) {
    if (!pc || !pc.getStats) return;
    pc.getStats().then(function (stats) {
      var selectedLocalId = null;
      var candidateTypes = {};
      stats.forEach(function (report) {
        if (report.type === "transport" && report.selectedCandidatePairId) {
          var pair = stats.get(report.selectedCandidatePairId);
          if (pair) selectedLocalId = pair.localCandidateId;
        }
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) {
          selectedLocalId = report.localCandidateId;
        }
        if (report.type === "local-candidate") {
          candidateTypes[report.id] = report.candidateType;
        }
      });
      var cType = selectedLocalId ? candidateTypes[selectedLocalId] : "";
      if (cType === "relay") state.transportLabel = "WebRTC TURN Relay";
      else if (cType === "srflx" || cType === "prflx") state.transportLabel = "WebRTC P2P (STUN)";
      else if (cType === "host") state.transportLabel = "WebRTC P2P (Directo)";
      else state.transportLabel = "WebRTC P2P";
      updateHud();
      render();
    }).catch(function () {});
  }

  function activateRelayFallback(reason) {
    if (!state.room) return;
    if (state.rtcTimeoutTimer) { clearTimeout(state.rtcTimeoutTimer); state.rtcTimeoutTimer = null; }
    if (state.allowRelayFallback && state.ws && state.ws.readyState === 1) {
      state.rtcStatus = "relay";
      state.transportLabel = "Relay WS (NAT)";
      startPingLoop();
      setBanner("info", reason + " Activado modo Relay por señalización para evitar bloqueos de red.");
      sendMyCustomAssets();
      render();
    } else {
      state.rtcStatus = "failed";
      state.transportLabel = "Error P2P";
      if (state.inMatch) abortMatchWithError(reason + " Configurá un servidor TURN en server_config.json.");
      else setBanner("err", reason + " Configurá TURN en server_config.json o usá otra red.");
    }
  }

  function startWebRTCAsHost() {
    var pc = createPeerConnection();
    if (!pc) return;
    state.dcCtrl = pc.createDataChannel("ctrl", { ordered: true });
    state.dcState = pc.createDataChannel("state", { ordered: false, maxRetransmits: 0 });
    bindDataChannels();

    pc.createOffer().then(function (offer) {
      return pc.setLocalDescription(offer);
    }).then(function () {
      wsSend({ type: "rtc_signal", signalType: "offer", data: pc.localDescription });
    }).catch(function (err) {
      activateRelayFallback("Fallo creando oferta WebRTC: " + err.message);
    });
  }

  function startWebRTCAsClient() {
    var pc = createPeerConnection();
    if (!pc) return;
    pc.ondatachannel = function (ev) {
      var ch = ev.channel;
      if (ch.label === "ctrl") state.dcCtrl = ch;
      else if (ch.label === "state") state.dcState = ch;
      bindDataChannels();
    };
  }

  function handleIncomingRtcSignal(msg) {
    var pc = state.pc;
    if (!pc) {
      if (msg.signalType === "offer" && state.role === "client") {
        startWebRTCAsClient();
        pc = state.pc;
      } else return;
    }
    if (msg.signalType === "offer") {
      pc.setRemoteDescription(new RTCSessionDescription(msg.data)).then(function () {
        flushIceQueue(pc);
        return pc.createAnswer();
      }).then(function (ans) {
        return pc.setLocalDescription(ans);
      }).then(function () {
        wsSend({ type: "rtc_signal", signalType: "answer", data: pc.localDescription });
      }).catch(function (err) {
        activateRelayFallback("Error en negociación SDP: " + err.message);
      });
    } else if (msg.signalType === "answer") {
      pc.setRemoteDescription(new RTCSessionDescription(msg.data)).then(function () {
        flushIceQueue(pc);
      }).catch(function () {});
    } else if (msg.signalType === "ice" && msg.data) {
      if (pc.remoteDescription) {
        pc.addIceCandidate(new RTCIceCandidate(msg.data)).catch(function () {});
      } else {
        state.iceCandidateQueue.push(msg.data);
      }
    }
  }

  function flushIceQueue(pc) {
    while (state.iceCandidateQueue.length > 0) {
      var cand = state.iceCandidateQueue.shift();
      pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function () {});
    }
  }

  function sendCtrl(payload) {
    if (state.rtcStatus === "connected" && state.dcCtrl && state.dcCtrl.readyState === "open") {
      state.dcCtrl.send(JSON.stringify(payload));
      return true;
    }
    if (state.rtcStatus === "relay") {
      return wsSend({ type: "relay_msg", channel: "ctrl", payload: payload });
    }
    return false;
  }

  function sendState(payload) {
    if (state.rtcStatus === "connected" && state.dcState && state.dcState.readyState === "open") {
      if (state.dcState.bufferedAmount < 65536) {
        state.dcState.send(JSON.stringify(payload));
      }
      return true;
    }
    if (state.rtcStatus === "relay") {
      return wsSend({ type: "relay_msg", channel: "state", payload: payload });
    }
    return false;
  }

  function startPingLoop() {
    if (state.pingTimer) clearInterval(state.pingTimer);
    state.pingTimer = setInterval(function () {
      if (state.rtcStatus === "connected" || state.rtcStatus === "relay") {
        sendState({ t: "ping", ts: performance.now() });
      }
    }, 1000);
  }

  function sendMyCustomAssets() {
    if (!state.room) return;
    var tObj = getTeamObj(state.myTeamId);
    var head = resolveHeadInfo(tObj, state.myPlayerIdx);
    var badgeData = (tObj.logoDataUrl || (tObj.logo && tObj.logo.indexOf("data:") === 0) ? (tObj.logoDataUrl || tObj.logo) : "");
    sendCtrl({
      t: "assets",
      role: state.role,
      teamName: global.FHModLoader ? global.FHModLoader.getDisplayName(tObj) : tObj.idName,
      badgeDataUrl: badgeData,
      headDataUrl: head.customDataUrl || ""
    });
  }

  // ==================== TRANSPORT MESSAGE HANDLER ====================
  function handleTransportPayload(channel, msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.t === "ping") {
      sendState({ t: "pong", ts: msg.ts });
      return;
    }
    if (msg.t === "pong") {
      state.pingMs = Math.max(1, Math.round(performance.now() - msg.ts));
      updateHud();
      if (!state.inMatch && state.view === "room") render();
      return;
    }
    if (msg.t === "assets") {
      if (msg.role === "host") {
        state.remoteCustomAssets.hostLogo = msg.badgeDataUrl || null;
        state.remoteCustomAssets.hostHead = msg.headDataUrl || null;
        state.remoteCustomAssets.hostTeamName = msg.teamName || "";
      } else {
        state.remoteCustomAssets.guestLogo = msg.badgeDataUrl || null;
        state.remoteCustomAssets.guestHead = msg.headDataUrl || null;
        state.remoteCustomAssets.guestTeamName = msg.teamName || "";
      }
      return;
    }
    if (msg.t === "match_start" && state.role === "client") {
      onClientReceiveMatchStart(msg);
      return;
    }
    if (msg.t === "i" && state.role === "host" && state.inMatch) {
      if (msg.seq >= state.remoteInputs.seq) {
        var prevU = state.remoteInputs.u;
        state.remoteInputs.seq = msg.seq;
        state.remoteInputs.l = Boolean(msg.l);
        state.remoteInputs.r = Boolean(msg.r);
        state.remoteInputs.u = Boolean(msg.u);
        state.remoteInputs.d = Boolean(msg.d);
        state.remoteInputs.k = Boolean(msg.k);
        if (state.remoteInputs.u && !prevU) {
          state.remoteInputs.jumpQueued = true;
        }
      }
      return;
    }
    if (msg.t === "s" && state.role === "client" && state.inMatch) {
      if (msg.seq > state.lastHostSeqSeen) {
        state.lastHostSeqSeen = msg.seq;
        msg._at = performance.now();
        state.lastSnapshotArrival = msg._at;
        state.snapshots.push(msg);
        if (state.snapshots.length > 8) state.snapshots.shift();
      }
      return;
    }
    if (msg.t === "evt" && state.role === "client" && state.inMatch) {
      handleClientMatchEvent(msg);
      return;
    }
    if (msg.t === "abort") {
      abortMatchWithError(msg.reason || "El otro jugador salió de la partida.");
      return;
    }
    if (msg.t === "back_to_room") {
      closePostMatchModal();
      openOverlay("room");
      setBanner("info", "De vuelta en la sala para revancha.");
    }
  }

  // ==================== MATCH SETUP & ENGINE INTEGRATION ====================
  function registerMatchCustomTextures(cfg) {
    var gm = global.FH_GRAPHICS_MANAGER;
    if (!gm) return;
    if (cfg.hostLogoDataUrl && gm.registerTeamLogo) {
      gm.registerTeamLogo("online_host_custom", cfg.hostLogoDataUrl);
    }
    if (cfg.guestLogoDataUrl && gm.registerTeamLogo) {
      gm.registerTeamLogo("online_guest_custom", cfg.guestLogoDataUrl);
    }
    if (cfg.hostHeadDataUrl && gm.registerCustomHead) {
      gm.registerCustomHead("OnlineHostHead", cfg.hostHeadDataUrl);
    }
    if (cfg.guestHeadDataUrl && gm.registerCustomHead) {
      gm.registerCustomHead("OnlineGuestHead", cfg.guestHeadDataUrl);
    }
    if (cfg.stadiumBgDataUrl && gm.registerStadium) {
      gm.registerStadium("online_match", cfg.stadiumBgDataUrl);
    }
  }

  function buildMatchStartPacket() {
    var st = (state.room && state.room.settings) || {};
    var hostT = getTeamObj((state.room && state.room.host && state.room.host.teamId) || state.myTeamId);
    var guestT = getTeamObj((state.room && state.room.guest && state.room.guest.teamId) || "chelsea");
    var hostHead = resolveHeadInfo(hostT, state.myPlayerIdx);
    var guestHeadPath = (state.room && state.room.guest && state.room.guest.headPath) || "HeadEdenHazardLeft.png";

    var stadiumId = st.stadiumId || "classic";
    var stadiumBgDataUrl = "";
    var stadiumName = "Clásico";
    var stadiumsMap = global.FHModLoader ? global.FHModLoader.getAllStadiumsMap() : {};
    if (stadiumId !== "classic" && stadiumsMap[stadiumId]) {
      stadiumBgDataUrl = stadiumsMap[stadiumId].bgDataUrl || stadiumsMap[stadiumId].bgPath || "";
      stadiumName = stadiumsMap[stadiumId].name || stadiumId;
    }

    return {
      t: "match_start",
      fieldID: Number(st.fieldID) || 0,
      weather: Boolean(st.weather),
      angry_fans: Boolean(st.angry_fans),
      duration: Number(st.duration) || 60,
      stadiumId: stadiumId,
      stadiumName: stadiumName,
      stadiumBgDataUrl: stadiumBgDataUrl,
      hostTeamId: hostT.idName,
      hostTeamName: global.FHModLoader ? global.FHModLoader.getDisplayName(hostT) : hostT.idName,
      hostLogoDataUrl: (hostT.logoDataUrl || (hostT.logo && hostT.logo.indexOf("data:") === 0 ? hostT.logo : "") || state.remoteCustomAssets.hostLogo || ""),
      hostHeadRight: hostHead.customDataUrl ? "OnlineHostHeadRight.png" : hostHead.headPathRight,
      hostHeadDataUrl: hostHead.customDataUrl || "",
      guestTeamId: guestT.idName,
      guestTeamName: state.remoteCustomAssets.guestTeamName || (global.FHModLoader ? global.FHModLoader.getDisplayName(guestT) : guestT.idName),
      guestLogoDataUrl: state.remoteCustomAssets.guestLogo || guestT.logoDataUrl || (guestT.logo && guestT.logo.indexOf("data:") === 0 ? guestT.logo : "") || "",
      guestHeadLeft: state.remoteCustomAssets.guestHead ? "OnlineGuestHeadLeft.png" : guestHeadPath,
      guestHeadDataUrl: state.remoteCustomAssets.guestHead || ""
    };
  }

  function launchGameplayFromConfig(cfg) {
    state.inMatch = true;
    state.matchConfig = cfg;
    state.snapshots = [];
    state.lastHostSeqSeen = -1;
    state.hostSeq = 0;
    state.remoteInputs = { seq: 0, l: false, r: false, u: false, d: false, k: false, jumpQueued: false };
    state.localClientInputs = { seq: 0, l: false, r: false, u: false, d: false, k: false };

    registerMatchCustomTextures(cfg);
    closeOverlay();
    closePostMatchModal();
    showHud();

    if (state.role === "client") {
      attachClientKeyboard();
    }

    var game = global.FH_GAME_INSTANCE;
    if (game && game.gameplayManager && game.windowManager && game.windowManager.interWindowScreen) {
      game.gameplayManager.setGameType("twoPlayerGame");
      game.windowManager.interWindowScreen.show("start_game_2p");
    }
  }

  function startOnlineMatchAsHost() {
    if (!state.room || !state.room.guest || (state.rtcStatus !== "connected" && state.rtcStatus !== "relay")) {
      setBanner("err", "Esperá a que el rival esté conectado por P2P antes de iniciar.");
      return;
    }
    var pkt = buildMatchStartPacket();
    wsSend({ type: "update_room", status: "playing" });
    sendCtrl(pkt);
    launchGameplayFromConfig(pkt);
  }

  function onClientReceiveMatchStart(pkt) {
    launchGameplayFromConfig(pkt);
  }

  // ==================== CLIENT INPUT CAPTURE & PREDICTION ====================
  var K_LEFT = [37, 65], K_RIGHT = [39, 68], K_UP = [38, 87], K_DOWN = [40, 83], K_KICK = [32, 80];
  function hasKey(code, list) { return list.indexOf(code) !== -1; }

  function attachClientKeyboard() {
    detachClientKeyboard();
    var fn = function (ev) {
      if (!state.inMatch || state.role !== "client") return;
      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      var isDown = ev.type === "keydown";
      var ci = state.localClientInputs;
      var changed = false;
      if (hasKey(ev.keyCode, K_LEFT) && ci.l !== isDown) { ci.l = isDown; changed = true; }
      if (hasKey(ev.keyCode, K_RIGHT) && ci.r !== isDown) { ci.r = isDown; changed = true; }
      if (hasKey(ev.keyCode, K_UP) && ci.u !== isDown) { ci.u = isDown; changed = true; }
      if (hasKey(ev.keyCode, K_DOWN) && ci.d !== isDown) { ci.d = isDown; changed = true; }
      if (hasKey(ev.keyCode, K_KICK) && ci.k !== isDown) { ci.k = isDown; changed = true; }
      if (hasKey(ev.keyCode, [37, 38, 39, 40, 32])) ev.preventDefault();
      if (changed) {
        ci.seq++;
        sendState({ t: "i", seq: ci.seq, l: ci.l ? 1 : 0, r: ci.r ? 1 : 0, u: ci.u ? 1 : 0, d: ci.d ? 1 : 0, k: ci.k ? 1 : 0 });
      }
    };
    state.clientKeyListenerBound = fn;
    global.addEventListener("keydown", fn);
    global.addEventListener("keyup", fn);
  }

  function detachClientKeyboard() {
    if (state.clientKeyListenerBound) {
      global.removeEventListener("keydown", state.clientKeyListenerBound);
      global.removeEventListener("keyup", state.clientKeyListenerBound);
      state.clientKeyListenerBound = null;
    }
  }

  function applyRemoteHostInputs(playersManager) {
    if (!playersManager || !playersManager.players || !playersManager.players.player2) return;
    var p2 = playersManager.players.player2;
    var ri = state.remoteInputs;
    p2.leftMove = ri.l;
    p2.rightMove = ri.r;
    p2.upMove = ri.u;
    p2.downMove = ri.d;
    p2.kickMove = ri.k;
    if (ri.jumpQueued) {
      p2.jumpBufferFrames = 6;
      ri.jumpQueued = false;
    }
  }

  function broadcastHostSnapshot(phys) {
    if (!state.inMatch || state.role !== "host" || !phys || !phys.playersManager) return;
    var b = phys.ball && phys.ball.physBody;
    var pm = phys.playersManager.players || {};
    var p1 = pm.player1, p2 = pm.player2;
    if (!b || !p1 || !p2 || !p1.playerBody || !p2.playerBody) return;

    var ps = phys.physScale || 30;
    var bp = b.GetPosition(), bv = b.GetLinearVelocity();
    var p1p = p1.playerBody.GetPosition(), p1v = p1.playerBody.GetLinearVelocity();
    var p1fp = p1.playerFoot.GetPosition();
    var p2p = p2.playerBody.GetPosition(), p2v = p2.playerBody.GetLinearVelocity();
    var p2fp = p2.playerFoot.GetPosition();

    var igp = global.FH_GAME_INSTANCE && global.FH_GAME_INSTANCE.windowManager && global.FH_GAME_INSTANCE.windowManager.gameplayWindow && global.FH_GAME_INSTANCE.windowManager.gameplayWindow.inGamePanel;
    var remSec = igp ? Math.max(0, (igp.matchDuration || 60) - (igp.timerCounter || 0)) : 60;

    state.hostSeq++;
    sendState({
      t: "s",
      seq: state.hostSeq,
      bx: r2(bp.x * ps), by: r2(bp.y * ps), ba: r3(b.GetAngle()),
      bvx: r2(bv.x * ps), bvy: r2(bv.y * ps),
      p1x: r2(p1p.x * ps), p1y: r2(p1p.y * ps), p1vx: r2(p1v.x * ps), p1vy: r2(p1v.y * ps),
      p1fx: r2(p1fp.x * ps), p1fy: r2(p1fp.y * ps), p1fa: r3(p1.playerFoot.GetAngle()), p1hit: p1.headHit ? 1 : 0,
      p2x: r2(p2p.x * ps), p2y: r2(p2p.y * ps), p2vx: r2(p2v.x * ps), p2vy: r2(p2v.y * ps),
      p2fx: r2(p2fp.x * ps), p2fy: r2(p2fp.y * ps), p2fa: r3(p2.playerFoot.GetAngle()), p2hit: p2.headHit ? 1 : 0,
      ack: state.remoteInputs.seq,
      wind: phys.weatherController ? r3(phys.weatherController.currentWindValue) : 0,
      rem: remSec
    });
  }

  function stepClientVisuals(phys) {
    if (!state.inMatch || state.role !== "client") return;
    var ci = state.localClientInputs;
    
    // Still send inputs to the host so they can move the player
    sendState({ t: "i", seq: ci.seq, l: ci.l ? 1 : 0, r: ci.r ? 1 : 0, u: ci.u ? 1 : 0, d: ci.d ? 1 : 0, k: ci.k ? 1 : 0 });

    var snaps = state.snapshots;
    if (!snaps.length) return;

    var game = global.FH_GAME_INSTANCE;
    if (!game || !game.graphicsManager) return;
    var gm = game.graphicsManager;

    // Interpolation timestamp: 32ms behind latest snapshot for smooth jitter absorption
    var latest = snaps[snaps.length - 1];
    var renderTime = performance.now() - 32;
    var s0 = latest, s1 = latest, alpha = 1;

    if (snaps.length >= 2) {
      for (var i = snaps.length - 1; i > 0; i--) {
        if (snaps[i - 1]._at <= renderTime && snaps[i]._at >= renderTime) {
          s0 = snaps[i - 1];
          s1 = snaps[i];
          var span = Math.max(1, s1._at - s0._at);
          alpha = Math.max(0, Math.min(1, (renderTime - s0._at) / span));
          break;
        }
      }
      if (renderTime > latest._at) {
        // Gentle short extrapolation up to 40ms
        var extra = Math.min(0.04, (renderTime - latest._at) / 1000);
        s0 = latest; s1 = latest; alpha = 1;
      }
    }

    function lerp(a, b) { return a + (b - a) * alpha; }

    // 1. Interpolate Ball (with brief hit audio cue on sudden bounce)
    var GM=gm.constructor;
    var bx = lerp(s0.bx, s1.bx);
    var by = lerp(s0.by, s1.by);
    var ba = lerp(s0.ba, s1.ba);
    gm.changeSpriteParams(GM.BALL, { x: bx, y: by }, ba);
    gm.changeSpriteParams(GM.BALL_SHADOW, { x: bx, y: 462 }, 0, by >= 360 ? (by - 360) / 100 : 0);

    // Trigger subtle bounce audio on sharp velocity reversal
    if (s1 === latest && state.prevBallVx !== 0 && ((s1.bvx * state.prevBallVx < -120) || (s1.bvy * state.prevBallVy < -120))) {
      var spd = Math.sqrt(s1.bvx * s1.bvx + s1.bvy * s1.bvy) / 1440;
      if (spd > 0.22) game.soundManager.playSound("ballSound", Math.min(1, spd * 0.8));
    }
    state.prevBallVx = s1.bvx; state.prevBallVy = s1.bvy;

    // 2. Interpolate Host Player (player1)
    var p1x = lerp(s0.p1x, s1.p1x);
    var p1y = lerp(s0.p1y, s1.p1y);
    var p1fx = lerp(s0.p1fx, s1.p1fx);
    var p1fy = lerp(s0.p1fy, s1.p1fy);
    var p1fa = lerp(s0.p1fa, s1.p1fa);
    gm.changeSpriteParams(GM.PLAYER1_VIEW, { x: p1x, y: p1y }, 0);
    gm.changeSpriteParams(GM.PLAYER1_FOOT, { x: p1fx, y: p1fy }, p1fa);
    gm.changeSpriteParams(GM.PLAYER1_SHADOW, { x: p1x + 5, y: 462 }, 0);

    // 3. Interpolate Client Player (player2) - FULLY AUTHORITATIVE
    // Removed all local prediction physics. The client visually mirrors exactly what the host sends.
    var p2x = lerp(s0.p2x, s1.p2x);
    var p2y = lerp(s0.p2y, s1.p2y);
    var p2fx = lerp(s0.p2fx, s1.p2fx);
    var p2fy = lerp(s0.p2fy, s1.p2fy);
    var p2fa = lerp(s0.p2fa, s1.p2fa);
    
    gm.changeSpriteParams(GM.PLAYER2_VIEW, { x: p2x, y: p2y }, 0);
    gm.changeSpriteParams(GM.PLAYER2_FOOT, { x: p2fx, y: p2fy }, p2fa);
    gm.changeSpriteParams(GM.PLAYER2_SHADOW, { x: p2x - 5, y: 462 }, 0);

    // 4. Sync Authoritative Clock & Wind UI
    var igp = game.windowManager && game.windowManager.gameplayWindow && game.windowManager.gameplayWindow.inGamePanel;
    if (igp && typeof latest.rem === "number") {
      var m = Math.floor(latest.rem / 60), s = latest.rem - 60 * m;
      gm.changeText(igp.timeTFID, "0" + m + ":" + (s <= 9 ? "0" + s : s));
      if (igp.windPanel && phys.weatherController) {
        phys.weatherController.currentWindValue = latest.wind || 0;
        igp.windPanel.setParams(latest.wind || 0, phys.weatherController.windStrength || 0.03);
      }
    }
  }

  function handleClientMatchEvent(msg) {
    var game = global.FH_GAME_INSTANCE;
    if (!game || !game.gameplayManager || !game.windowManager) return;
    var gp = game.gameplayManager;
    var gw = game.windowManager.gameplayWindow;
    var igp = gw && gw.inGamePanel;

    if (msg.ev === "phase2") {
      // Ball already drawn by createBall when entering gameplay, ensure visibility
      if (!gp.ball) gp.createBall();
      game.graphicsManager.sortGraphicsOnLayers();
    } else if (msg.ev === "phase3") {
      game.soundManager.playSound("stadiumSound");
      game.soundManager.playSound("startMatchWhistle");
    } else if (msg.ev === "goal") {
      game.soundManager.playSound("goalSound");
      gp.scoreManager.player1Score = msg.s1;
      gp.scoreManager.player2Score = msg.s2;
      if (igp) {
        igp.showScoreAnim();
        igp.refreshScore();
      }
      state.snapshots = [];
    } else if (msg.ev === "goal_p2") {
      gw && gw.inGameBlackScreen && gw.inGameBlackScreen.show();
    } else if (msg.ev === "goal_p4") {
      game.soundManager.playSound("startMatchWhistle");
      state.snapshots = [];
    } else if (msg.ev === "end_game") {
      finishMatchAndShowResult(msg.s1, msg.s2, Boolean(msg.aborted), msg.reason || "");
    }
  }

  function onHostSendEvent(evName, extra) {
    if (!state.inMatch || state.role !== "host") return;
    var pkt = { t: "evt", ev: evName };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) pkt[k] = extra[k];
      }
    }
    sendCtrl(pkt);
  }

  function onHostGameEnd(aborted) {
    if (!state.inMatch || state.role !== "host") return;
    var game = global.FH_GAME_INSTANCE;
    var sm = game && game.gameplayManager && game.gameplayManager.scoreManager;
    var s1 = sm ? sm.player1Score : 0;
    var s2 = sm ? sm.player2Score : 0;
    onHostSendEvent("end_game", { s1: s1, s2: s2, aborted: Boolean(aborted), reason: aborted ? "El anfitrión finalizó el partido." : "" });
    finishMatchAndShowResult(s1, s2, Boolean(aborted), "");
  }

  function finishMatchAndShowResult(s1, s2, aborted, reason) {
    var now = Date.now();
    if (!state.inMatch && now - state.lastEndMatchTs < 800) return;
    state.lastEndMatchTs = now;
    state.inMatch = false;
    detachClientKeyboard();
    hideHud();

    var game = global.FH_GAME_INSTANCE;
    if (game) {
      try {
        game.soundManager.stopSound("stadiumSound");
        if (!aborted) game.soundManager.playSound("endMatchWhistle");
        var gw = game.windowManager && game.windowManager.gameplayWindow;
        if (gw && gw.inGamePanel) {
          var igp = gw.inGamePanel;
          if (game.timerManager.getTimer(igp.timerID)) {
            game.timerManager.getTimer(igp.timerID).removeAllListeners("TIMER");
            game.timerManager.removeTimer(igp.timerID);
          }
          igp.timerCounter = 0;
          igp.stopScoreAnim();
        }
        game.gameplayManager.removeGame();
        game.windowManager.showWindow("mainMenuWindow");
      } catch (e) {}
    }

    if (state.role === "host" && state.room) {
      wsSend({ type: "update_room", status: "connected" });
    }

    showPostMatchModal(s1, s2, aborted, reason);
  }

  function abortMatchWithError(reason) {
    var wasInMatch = state.inMatch;
    state.inMatch = false;
    detachClientKeyboard();
    hideHud();
    if (wasInMatch) {
      var game = global.FH_GAME_INSTANCE;
      if (game) {
        try {
          game.soundManager.stopSound("stadiumSound");
          var gw = game.windowManager && game.windowManager.gameplayWindow;
          if (gw && gw.inGamePanel && game.timerManager.getTimer(gw.inGamePanel.timerID)) {
            game.timerManager.getTimer(gw.inGamePanel.timerID).removeAllListeners("TIMER");
            game.timerManager.removeTimer(gw.inGamePanel.timerID);
          }
          game.gameplayManager.removeGame();
          game.windowManager.showWindow("mainMenuWindow");
        } catch (e) {}
      }
      openOverlay(state.room ? "room" : "hub");
      setBanner("err", reason || "Partida interrumpida.");
    }
  }

  // ==================== IN-GAME HUD & POST-MATCH MODAL ====================
  function ensureHud() {
    if (hudEl) return hudEl;
    var root = document.getElementById("game-content") || document.body;
    hudEl = document.createElement("div");
    hudEl.id = "fh-online-hud";
    root.appendChild(hudEl);
    return hudEl;
  }

  function showHud() {
    ensureHud();
    hudEl.classList.add("active");
    updateHud();
  }

  function hideHud() {
    if (hudEl) hudEl.classList.remove("active");
  }

  function updateHud() {
    if (!hudEl || !state.inMatch) return;
    var roleTxt = state.role === "host" ? "HOST (Der.)" : "CLIENTE (Izq.)";
    var pingTxt = state.pingMs != null ? (state.pingMs + " ms") : "-- ms";
    hudEl.innerHTML =
      '<span style="color:#4ade80;">● ONLINE</span>' +
      '<span>' + esc(roleTxt) + '</span>' +
      '<span style="color:#f5c542;">' + esc(state.transportLabel) + ' · ' + esc(pingTxt) + '</span>' +
      '<button id="fh-hud-quit">Salir</button>';
    var btn = hudEl.querySelector("#fh-hud-quit");
    if (btn) {
      btn.onclick = function () {
        if (!confirm("¿Abandonar el partido online?")) return;
        sendCtrl({ t: "abort", reason: (state.playerName || "El rival") + " abandonó la partida." });
        if (state.role === "host") onHostGameEnd(true);
        else {
          leaveRoom();
          abortMatchWithError("Saliste de la partida.");
        }
      };
    }
  }

  function ensurePostMatch() {
    if (postMatchEl) return postMatchEl;
    var root = document.getElementById("game-content") || document.body;
    postMatchEl = document.createElement("div");
    postMatchEl.id = "fh-online-postmatch";
    root.appendChild(postMatchEl);
    return postMatchEl;
  }

  function closePostMatchModal() {
    if (postMatchEl) postMatchEl.classList.remove("open");
  }

  function showPostMatchModal(s1, s2, aborted, reason) {
    ensurePostMatch();
    var cfg = state.matchConfig || {};
    var hostWon = s1 > s2, guestWon = s2 > s1;
    var title = aborted ? "Partida Finalizada" : (s1 === s2 ? "¡Empate!" : ((state.role === "host" ? hostWon : guestWon) ? "🏆 ¡Ganaste el partido!" : "Derrota"));
    if (aborted && reason) title = reason;

    var hasRoom = Boolean(state.room && (state.rtcStatus === "connected" || state.rtcStatus === "relay"));
    postMatchEl.innerHTML =
      '<div class="fh-picker-card" style="width:490px;">' +
      '  <div class="fh-picker-header"><h3>⚽ Resultado Online</h3><button class="fh-btn fh-btn-danger" id="fh-pm-close">✕</button></div>' +
      '  <div style="padding:18px;display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center;">' +
      '    <div style="font-size:18px;font-weight:700;color:#f5c542;">' + esc(title) + '</div>' +
      '    <div style="display:flex;align-items:center;justify-content:center;gap:20px;width:100%;background:rgba(0,0,0,0.32);padding:14px;border-radius:8px;border:1px solid rgba(255,255,255,0.12);">' +
      '      <div style="flex:1;"><div style="font-size:11px;color:#a9cbb9;">Invitado (Izq.)</div><div style="font-size:14px;font-weight:700;">' + esc(cfg.guestTeamName || "Visitante") + '</div></div>' +
      '      <div style="font-size:32px;font-weight:900;color:#f5c542;">' + s2 + ' - ' + s1 + '</div>' +
      '      <div style="flex:1;"><div style="font-size:11px;color:#a9cbb9;">Host (Der.)</div><div style="font-size:14px;font-weight:700;">' + esc(cfg.hostTeamName || "Local") + '</div></div>' +
      '    </div>' +
      '    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">' +
      (hasRoom ? '<button class="fh-btn fh-btn-green" id="fh-pm-rematch">🔁 Volver a la sala (Revancha)</button>' : '') +
      '      <button class="fh-btn" id="fh-pm-menu">🚪 Salir al Menú</button>' +
      '    </div>' +
      '  </div>' +
      '</div>';
    postMatchEl.classList.add("open");

    var rmBtn = postMatchEl.querySelector("#fh-pm-rematch");
    if (rmBtn) rmBtn.onclick = function () {
      playClick();
      sendCtrl({ t: "back_to_room" });
      closePostMatchModal();
      openOverlay("room");
    };
    var closeBtn = postMatchEl.querySelector("#fh-pm-close");
    var menuBtn = postMatchEl.querySelector("#fh-pm-menu");
    var leaveFn = function () {
      playClick();
      closePostMatchModal();
      leaveRoom();
    };
    if (closeBtn) closeBtn.onclick = leaveFn;
    if (menuBtn) menuBtn.onclick = leaveFn;
  }

  // ==================== ROOM ACTIONS ====================
  function createRoomAction() {
    var tObj = getTeamObj(state.myTeamId);
    var head = resolveHeadInfo(tObj, state.myPlayerIdx);
    setBanner("info", "Creando sala en servidor...");
    clearPendingTimeout();
    state.pendingTimeout = setTimeout(function () {
      setBanner("err", "Tiempo de espera agotado al crear sala.");
    }, 8000);

    ensureWS(function () {
      wsSend({
        type: "create_room",
        playerName: state.playerName,
        roomName: state.createRoomName || ("Sala de " + state.playerName),
        isPublic: state.createIsPublic,
        teamId: tObj.idName,
        headPath: head.headPathRight,
        footballerName: head.name,
        settings: { fieldID: 0, stadiumId: "classic", weather: false, angry_fans: false, duration: 60 }
      });
    });
  }

  function joinRoomAction(code) {
    var clean = String(code || state.joinCodeInput || "").trim().toUpperCase();
    if (!clean || clean.length < 4) {
      setBanner("err", "Ingresá un código de sala válido (ej: K7M9P2).");
      return;
    }
    var tObj = getTeamObj(state.myTeamId);
    var head = resolveHeadInfo(tObj, state.myPlayerIdx);
    setBanner("info", "Uniéndose a la sala " + clean + "...");
    clearPendingTimeout();
    state.pendingTimeout = setTimeout(function () {
      setBanner("err", "Tiempo de espera agotado al intentar unirse.");
    }, 8000);

    ensureWS(function () {
      wsSend({
        type: "join_room",
        code: clean,
        playerName: state.playerName,
        teamId: tObj.idName,
        headPath: head.headPathLeft,
        footballerName: head.name
      });
    });
  }

  function refreshDirectoryAction() {
    state.loadingRooms = true;
    render();
    ensureWS(function () {
      wsSend({ type: "list_rooms" });
    });
  }

  function leaveRoom() {
    wsSend({ type: "leave_room" });
    cleanupWebRTC();
    state.room = null;
    state.role = null;
    state.rtcStatus = "idle";
    state.transportLabel = "Sin P2P";
    render();
  }

  // ==================== OVERLAY UI ====================
  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    var root = document.getElementById("game-content") || document.body;
    overlayEl = document.createElement("div");
    overlayEl.id = "fh-online-overlay";
    root.appendChild(overlayEl);
    return overlayEl;
  }

  function openOverlay(initialView) {
    ensureOverlay();
    if (initialView) state.view = initialView;
    global.FH_EDITOR_OPEN = true; // reuse input lock cleanly
    overlayEl.classList.add("open");
    render();
  }

  function closeOverlay() {
    global.FH_EDITOR_OPEN = false;
    if (overlayEl) overlayEl.classList.remove("open");
  }

  function renderHeader() {
    var wsCls = state.wsStatus === "connected" ? "ok" : (state.wsStatus === "connecting" ? "warn" : "err");
    var wsTxt = state.wsStatus === "connected" ? "Señalización OK" : (state.wsStatus === "connecting" ? "Conectando WS..." : "WS Desconectado");
    var rtcCls = state.rtcStatus === "connected" ? "ok" : (state.rtcStatus === "relay" || state.rtcStatus === "connecting" ? "warn" : "");
    var pingTxt = state.pingMs != null ? (" · " + state.pingMs + " ms") : "";

    return (
      '<div class="fh-on-header">' +
      '  <div class="fh-on-title">🌐 Multijugador Online (P2P WebRTC)</div>' +
      '  <div class="fh-on-conn-badges">' +
      '    <span class="fh-pill ' + wsCls + '">' + wsTxt + '</span>' +
      (state.room ? ('<span class="fh-pill ' + rtcCls + '">' + esc(state.transportLabel + pingTxt) + '</span>') : '') +
      '    <button class="fh-btn fh-btn-danger" id="fh-on-close">✕ Cerrar</button>' +
      '  </div>' +
      '</div>'
    );
  }

  function renderHub() {
    var html = [];
    html.push('<div class="fh-row">');
    html.push('  <div class="fh-field" style="flex:1">');
    html.push('    <label>Tu Nombre / Apodo</label>');
    html.push('    <input class="fh-input" id="fh-on-nick" type="text" maxlength="20" value="' + esc(state.playerName) + '">');
    html.push('  </div>');
    html.push('  <div class="fh-field" style="flex:1.6">');
    html.push('    <label>Servidor de Señalización (WebSocket)</label>');
    html.push('    <input class="fh-input" id="fh-on-wsurl" type="text" value="' + esc(state.serverUrl) + '">');
    html.push('  </div>');
    html.push('  <button class="fh-btn" id="fh-on-testws" style="margin-top:16px;">Conectar</button>');
    html.push('</div>');

    html.push('<div class="fh-on-hub-cards">');
    html.push('  <div class="fh-hub-card" id="fh-hub-create">');
    html.push('    <div class="fh-hub-icon">🏟</div>');
    html.push('    <h3>Crear Sala</h3>');
    html.push('    <p>Creá una partida como Host, elegí si es pública o privada y generá un código para invitar.</p>');
    html.push('    <span class="fh-btn fh-btn-gold">Crear Sala ▶</span>');
    html.push('  </div>');
    html.push('  <div class="fh-hub-card" id="fh-hub-join">');
    html.push('    <div class="fh-hub-icon">🔑</div>');
    html.push('    <h3>Unirse a una Sala</h3>');
    html.push('    <p>Ingresá el código de 6 letras/números que te pasó el anfitrión para conectarte directo.</p>');
    html.push('    <span class="fh-btn fh-btn-green">Ingresar Código ▶</span>');
    html.push('  </div>');
    html.push('  <div class="fh-hub-card" id="fh-hub-dir">');
    html.push('    <div class="fh-hub-icon">📋</div>');
    html.push('    <h3>Salas Públicas</h3>');
    html.push('    <p>Explorá el directorio en tiempo real de partidas abiertas buscando rival.</p>');
    html.push('    <span class="fh-btn">Ver Salas ▶</span>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="fh-section-box" style="margin-top:auto;">');
    html.push('  <div class="fh-section-title"><span>⚙ Arquitectura Host-Client P2P</span></div>');
    html.push('  <div style="font-size:11px;color:#bfd7ca;line-height:1.45;">');
    html.push('    • La simulación física (60 FPS) corre en la computadora del <strong>Host</strong> usando el motor real del juego.<br>');
    html.push('    • Ambos jugadores intercambian controles y estados por canales de datos <strong>WebRTC P2P</strong> (STUN/TURN) con interpolación suave y predicción local.');
    html.push('  </div>');
    html.push('</div>');
    return html.join("");
  }

  function renderCreateView() {
    var html = [];
    html.push('<div class="fh-row" style="justify-content:space-between;"><strong style="color:#f5c542;">CREAR NUEVA SALA (HOST)</strong><button class="fh-btn" id="fh-on-backhub">← Volver</button></div>');
    html.push('<div class="fh-section-box" style="gap:10px;padding:14px;">');
    html.push('  <div class="fh-field"><label>Nombre de la Sala</label><input class="fh-input" id="fh-cr-name" type="text" maxlength="32" placeholder="Ej: Copa Amigos" value="' + esc(state.createRoomName || ("Sala de " + state.playerName)) + '"></div>');
    html.push('  <div class="fh-field"><label>Visibilidad</label>');
    html.push('    <select class="fh-select" id="fh-cr-pub">');
    html.push('      <option value="1" ' + (state.createIsPublic ? "selected" : "") + '>🌐 Pública (aparece en el directorio de Salas Públicas)</option>');
    html.push('      <option value="0" ' + (!state.createIsPublic ? "selected" : "") + '>🔒 Privada (solo se ingresa por código)</option>');
    html.push('    </select>');
    html.push('  </div>');
    html.push('  <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">');
    html.push('    <button class="fh-btn fh-btn-gold" id="fh-cr-submit">🚀 Crear Sala ahora</button>');
    html.push('  </div>');
    html.push('</div>');
    return html.join("");
  }

  function renderJoinView() {
    var html = [];
    html.push('<div class="fh-row" style="justify-content:space-between;"><strong style="color:#f5c542;">UNIRSE POR CÓDIGO</strong><button class="fh-btn" id="fh-on-backhub">← Volver</button></div>');
    html.push('<div class="fh-section-box" style="gap:12px;padding:16px;align-items:center;">');
    html.push('  <div class="fh-field" style="width:280px;"><label>Código de Sala</label><input class="fh-input" id="fh-jn-code" type="text" maxlength="10" placeholder="EJ: K7M9P2" style="text-align:center;font-size:20px;font-weight:900;letter-spacing:4px;text-transform:uppercase;" value="' + esc(state.joinCodeInput) + '"></div>');
    html.push('  <button class="fh-btn fh-btn-green" id="fh-jn-submit" style="padding:8px 22px;font-size:14px;">🔗 Conectar a la Sala</button>');
    html.push('</div>');
    return html.join("");
  }

  function renderDirectoryView() {
    var html = [];
    html.push('<div class="fh-row" style="justify-content:space-between;">');
    html.push('  <strong style="color:#f5c542;">📋 DIRECTORIO DE SALAS PÚBLICAS</strong>');
    html.push('  <div style="display:flex;gap:6px;"><button class="fh-btn" id="fh-dir-refresh">' + (state.loadingRooms ? '<span class="fh-spinner"></span> Buscando...' : '↻ Actualizar') + '</button><button class="fh-btn" id="fh-on-backhub">← Volver</button></div>');
    html.push('</div>');

    html.push('<div class="fh-section-box" style="flex:1;min-height:0;overflow-y:auto;">');
    if (state.publicRooms.length === 0) {
      html.push('<div style="padding:26px;text-align:center;color:#a9cbb9;font-size:13px;">' + (state.loadingRooms ? '<span class="fh-spinner"></span> Buscando partidas disponibles...' : 'No hay salas públicas abiertas en este momento. ¡Creá una!') + '</div>');
    } else {
      html.push('<table class="fh-rooms-table"><thead><tr><th>Sala</th><th>Anfitrión</th><th>Jugadores</th><th>Estado</th><th></th></tr></thead><tbody>');
      for (var i = 0; i < state.publicRooms.length; i++) {
        var r = state.publicRooms[i];
        var stCls = r.isFull ? "err" : (r.status === "playing" ? "warn" : "ok");
        var lbl = r.isFull && r.status !== "playing" ? "Sala llena" : r.statusLabel;
        html.push('<tr>');
        html.push('  <td><strong>' + esc(r.name) + '</strong> <span style="font-size:10px;color:#f5c542;">(' + esc(r.code) + ')</span></td>');
        html.push('  <td>' + esc(r.hostName) + '</td>');
        html.push('  <td>' + r.playersCount + ' / ' + r.maxPlayers + '</td>');
        html.push('  <td><span class="fh-pill ' + stCls + '">' + esc(lbl) + '</span></td>');
        html.push('  <td style="text-align:right;">' + ((!r.isFull && r.status !== "playing") ? '<button class="fh-btn fh-btn-green" data-join-code="' + esc(r.code) + '">Unirse ▶</button>' : '<span style="font-size:10px;color:#9ca3af;">Ocupada</span>') + '</td>');
        html.push('</tr>');
      }
      html.push('</tbody></table>');
    }
    html.push('</div>');
    return html.join("");
  }

  function renderRoomView() {
    var rm = state.room;
    if (!rm) return renderHub();
    var isHost = state.role === "host";
    var hasGuest = Boolean(rm.guest);
    var p2pReady = (state.rtcStatus === "connected" || state.rtcStatus === "relay");

    var teams = getTeamList();
    var myTeam = getTeamObj(state.myTeamId);
    var myHead = resolveHeadInfo(myTeam, state.myPlayerIdx);

    var hostTeam = getTeamObj(rm.host.teamId);
    var guestTeam = hasGuest ? getTeamObj(rm.guest.teamId) : null;
    var stadiumsMap = global.FHModLoader ? global.FHModLoader.getAllStadiumsMap() : {};
    var stKeys = Object.keys(stadiumsMap);
    var stCfg = rm.settings || {};

    var html = [];
    html.push('<div class="fh-code-box">');
    html.push('  <div>');
    html.push('    <div style="font-size:10px;color:#a9cbb9;text-transform:uppercase;">' + esc(rm.name) + ' · ' + (rm.isPublic ? '🌐 Pública' : '🔒 Privada') + ' · Estado: <strong style="color:#4ade80;">' + esc(rm.statusLabel) + '</strong></div>');
    html.push('    <div style="display:flex;align-items:center;gap:10px;margin-top:2px;"><span style="font-size:12px;">CÓDIGO:</span><span class="fh-code-digits">' + esc(rm.code) + '</span></div>');
    html.push('  </div>');
    html.push('  <div style="display:flex;gap:6px;flex-wrap:wrap;">');
    html.push('    <button class="fh-btn fh-btn-gold" id="fh-rm-copy">📋 Copiar Código</button>');
    if (isHost) {
      html.push('    <button class="fh-btn" id="fh-rm-togglepub">' + (rm.isPublic ? '🔒 Pasar a Privada' : '🌐 Hacer Pública') + '</button>');
    }
    html.push('    <button class="fh-btn fh-btn-danger" id="fh-rm-leave">🚪 Abandonar</button>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="fh-players-vs">');
    html.push('  <div class="fh-slot-card ' + (isHost ? 'mine' : '') + '">');
    html.push('    <div class="fh-slot-head"><span>Anfitrión (Der.) ' + (isHost ? '· TÚ' : '') + '</span><span class="fh-pill ok">Conectado</span></div>');
    html.push('    <div style="font-weight:700;font-size:13px;">' + esc(rm.host.name) + '</div>');
    html.push('    <div class="fh-slot-team-preview">');
    var hBadge = getThumbForTeam(hostTeam);
    var hHeadUrl = getThumbForHead(rm.host.headPath, isHost ? myHead.customDataUrl : state.remoteCustomAssets.hostHead);
    if (hBadge) html.push('<img class="badge" src="' + esc(hBadge) + '">');
    if (hHeadUrl) html.push('<img class="head" src="' + esc(hHeadUrl) + '">');
    html.push('      <div style="font-size:11px;"><div><strong>' + esc(global.FHModLoader ? global.FHModLoader.getDisplayName(hostTeam) : hostTeam.idName) + '</strong></div><div style="color:#a9cbb9;">' + esc(rm.host.playerName || "") + '</div></div>');
    html.push('    </div>');
    html.push('  </div>');

    html.push('  <div class="fh-vs-mid">VS</div>');

    html.push('  <div class="fh-slot-card ' + (!isHost ? 'mine' : '') + '">');
    if (hasGuest) {
      html.push('    <div class="fh-slot-head"><span>Invitado (Izq.) ' + (!isHost ? '· TÚ' : '') + '</span><span class="fh-pill ok">Conectado</span></div>');
      html.push('    <div style="font-weight:700;font-size:13px;">' + esc(rm.guest.name) + '</div>');
      html.push('    <div class="fh-slot-team-preview">');
      var gBadge = getThumbForTeam(guestTeam);
      var gHeadUrl = getThumbForHead(rm.guest.headPath, !isHost ? myHead.customDataUrl : state.remoteCustomAssets.guestHead);
      if (gBadge) html.push('<img class="badge" src="' + esc(gBadge) + '">');
      if (gHeadUrl) html.push('<img class="head" src="' + esc(gHeadUrl) + '">');
      html.push('      <div style="font-size:11px;"><div><strong>' + esc(global.FHModLoader ? global.FHModLoader.getDisplayName(guestTeam) : guestTeam.idName) + '</strong></div><div style="color:#a9cbb9;">' + esc(rm.guest.playerName || "") + '</div></div>');
      html.push('    </div>');
    } else {
      html.push('    <div class="fh-slot-head"><span>Invitado (Izq.)</span><span class="fh-pill warn"><span class="fh-spinner"></span> Esperando</span></div>');
      html.push('    <div style="padding:18px 0;text-align:center;color:#a9cbb9;font-size:12px;">Esperando que se una un segundo jugador con el código <strong>' + esc(rm.code) + '</strong>...</div>');
    }
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="fh-row" style="align-items:stretch;">');
    html.push('  <div class="fh-section-box" style="flex:1;">');
    html.push('    <div class="fh-section-title"><span>Tu Equipo y Cabezón</span></div>');
    html.push('    <div class="fh-row" style="gap:6px;">');
    html.push('      <select class="fh-select" id="fh-rm-myteam" style="flex:1;">');
    for (var ti = 0; ti < teams.length; ti++) {
      var tm = teams[ti];
      html.push('<option value="' + esc(tm.idName) + '" ' + (tm.idName === state.myTeamId ? "selected" : "") + '>' + esc(global.FHModLoader.getDisplayName(tm)) + '</option>');
    }
    html.push('      </select>');
    html.push('      <button class="fh-btn" id="fh-rm-nextplayer">Cambiar Jugador (' + esc(myHead.name) + ')</button>');
    html.push('    </div>');
    html.push('  </div>');

    html.push('  <div class="fh-section-box" style="flex:1.15;">');
    html.push('    <div class="fh-section-title"><span>Opciones del Partido ' + (isHost ? '' : '(Elegidas por Host)') + '</span></div>');
    html.push('    <div class="fh-row" style="gap:6px;">');
    html.push('      <select class="fh-select" id="fh-rm-stadium" style="flex:1;" ' + (isHost ? '' : 'disabled') + '>');
    html.push('        <option value="classic" ' + ((!stCfg.stadiumId || stCfg.stadiumId === "classic") ? "selected" : "") + '>Estadio Clásico</option>');
    for (var si = 0; si < stKeys.length; si++) {
      var sk = stKeys[si];
      html.push('<option value="' + esc(sk) + '" ' + (stCfg.stadiumId === sk ? "selected" : "") + '>' + esc(stadiumsMap[sk].name || sk) + '</option>');
    }
    html.push('      </select>');
    html.push('      <select class="fh-select" id="fh-rm-field" style="width:110px;" ' + (isHost ? '' : 'disabled') + '>');
    html.push('        <option value="0" ' + (!stCfg.fieldID ? "selected" : "") + '>Sin obst.</option>');
    for (var m = 1; m <= 23; m++) {
      html.push('<option value="' + m + '" ' + (Number(stCfg.fieldID) === m ? "selected" : "") + '>Obst. #' + m + '</option>');
    }
    html.push('      </select>');
    html.push('      <select class="fh-select" id="fh-rm-dur" style="width:70px;" ' + (isHost ? '' : 'disabled') + '>');
    html.push('        <option value="60" ' + ((Number(stCfg.duration) || 60) === 60 ? "selected" : "") + '>60s</option>');
    html.push('        <option value="90" ' + (Number(stCfg.duration) === 90 ? "selected" : "") + '>90s</option>');
    html.push('      </select>');
    html.push('    </div>');
    html.push('  </div>');
    html.push('</div>');

    html.push('<div class="fh-ed-footer" style="margin-top:auto;">');
    html.push('  <span style="font-size:11px;color:#a9cbb9;">Controles: <strong>Flechas o WASD</strong> para mover/saltar · <strong>Espacio o P</strong> para patear</span>');
    if (isHost) {
      var canStart = hasGuest && p2pReady;
      html.push('  <button class="fh-btn ' + (canStart ? 'fh-btn-green' : '') + '" id="fh-rm-start" ' + (canStart ? '' : 'disabled style="opacity:0.5;cursor:not-allowed;"') + '>' + (canStart ? '⚽ INICIAR PARTIDO' : (hasGuest ? 'Conectando canal P2P...' : 'Esperando al 2° jugador...')) + '</button>');
    } else {
      html.push('  <span class="fh-pill ' + (p2pReady ? 'ok' : 'warn') + '">' + (p2pReady ? '✓ Listo · Esperando que el Host inicie' : 'Conectando canal P2P...') + '</span>');
    }
    html.push('</div>');
    return html.join("");
  }

  function render() {
    if (!overlayEl || !overlayEl.classList.contains("open")) return;
    var bodyHtml = "";
    if (state.view === "create") bodyHtml = renderCreateView();
    else if (state.view === "join") bodyHtml = renderJoinView();
    else if (state.view === "directory") bodyHtml = renderDirectoryView();
    else if (state.view === "room") bodyHtml = renderRoomView();
    else bodyHtml = renderHub();

    var bannerHtml = state.banner ? ('<div class="fh-on-banner ' + esc(state.banner.type) + '"><span>' + esc(state.banner.text) + '</span><button class="fh-btn" id="fh-bn-ok" style="padding:1px 7px;font-size:10px;">OK</button></div>') : '';

    overlayEl.innerHTML = renderHeader() + '<div class="fh-on-body">' + bannerHtml + bodyHtml + '</div>';
    bindEvents();
  }

  function bindEvents() {
    var bnOk = overlayEl.querySelector("#fh-bn-ok");
    if (bnOk) bnOk.onclick = function () { setBanner(null, ""); };

    var closeBtn = overlayEl.querySelector("#fh-on-close");
    if (closeBtn) closeBtn.onclick = function () {
      playClick();
      if (state.room) leaveRoom();
      closeOverlay();
    };

    var backHub = overlayEl.querySelector("#fh-on-backhub");
    if (backHub) backHub.onclick = function () {
      playClick();
      setBanner(null, "");
      state.view = "hub";
      render();
    };

    var nickEl = overlayEl.querySelector("#fh-on-nick");
    if (nickEl) nickEl.oninput = function () {
      state.playerName = this.value || DEFAULT_PLAYER_NAME;
      try { global.localStorage && global.localStorage.setItem("fh_online_nick", state.playerName); } catch (e) {}
    };

    var wsUrlEl = overlayEl.querySelector("#fh-on-wsurl");
    if (wsUrlEl) wsUrlEl.onchange = function () {
      state.serverUrl = this.value.trim() || defaultWsUrl();
      try { if (state.ws) state.ws.close(); } catch (e) {}
    };

    var testWs = overlayEl.querySelector("#fh-on-testws");
    if (testWs) testWs.onclick = function () {
      playClick();
      if (wsUrlEl) state.serverUrl = wsUrlEl.value.trim() || defaultWsUrl();
      try { if (state.ws) state.ws.close(); } catch (e) {}
      state.ws = null;
      ensureWS(function () { setBanner("ok", "Conectado al servidor de señalización ✓"); });
    };

    var cHub = overlayEl.querySelector("#fh-hub-create");
    if (cHub) cHub.onclick = function () { playClick(); setBanner(null, ""); state.view = "create"; render(); };

    var jHub = overlayEl.querySelector("#fh-hub-join");
    if (jHub) jHub.onclick = function () { playClick(); setBanner(null, ""); state.view = "join"; render(); };

    var dHub = overlayEl.querySelector("#fh-hub-dir");
    if (dHub) dHub.onclick = function () { playClick(); setBanner(null, ""); state.view = "directory"; refreshDirectoryAction(); };

    var crName = overlayEl.querySelector("#fh-cr-name");
    if (crName) crName.oninput = function () { state.createRoomName = this.value; };
    var crPub = overlayEl.querySelector("#fh-cr-pub");
    if (crPub) crPub.onchange = function () { state.createIsPublic = this.value === "1"; };
    var crSub = overlayEl.querySelector("#fh-cr-submit");
    if (crSub) crSub.onclick = function () { playClick(); createRoomAction(); };

    var jnCode = overlayEl.querySelector("#fh-jn-code");
    if (jnCode) jnCode.oninput = function () { state.joinCodeInput = this.value.toUpperCase(); };
    var jnSub = overlayEl.querySelector("#fh-jn-submit");
    if (jnSub) jnSub.onclick = function () { playClick(); joinRoomAction(jnCode ? jnCode.value : state.joinCodeInput); };

    var dirRef = overlayEl.querySelector("#fh-dir-refresh");
    if (dirRef) dirRef.onclick = function () { playClick(); refreshDirectoryAction(); };

    var joinBtns = overlayEl.querySelectorAll("[data-join-code]");
    for (var i = 0; i < joinBtns.length; i++) {
      joinBtns[i].onclick = function () {
        playClick();
        joinRoomAction(this.getAttribute("data-join-code"));
      };
    }

    var rmCopy = overlayEl.querySelector("#fh-rm-copy");
    if (rmCopy && state.room) rmCopy.onclick = function () {
      playClick();
      copyTextToClipboard(state.room.code, "Código " + state.room.code + " copiado al portapapeles ✓");
    };

    var rmPub = overlayEl.querySelector("#fh-rm-togglepub");
    if (rmPub && state.room) rmPub.onclick = function () {
      playClick();
      wsSend({ type: "update_room", isPublic: !state.room.isPublic });
    };

    var rmLeave = overlayEl.querySelector("#fh-rm-leave");
    if (rmLeave) rmLeave.onclick = function () {
      playClick();
      leaveRoom();
      state.view = "hub";
      setBanner(null, "");
    };

    function pushMyTeamToRoom() {
      var tObj = getTeamObj(state.myTeamId);
      var head = resolveHeadInfo(tObj, state.myPlayerIdx);
      wsSend({
        type: "update_room",
        playerMeta: {
          teamId: tObj.idName,
          headPath: state.role === "host" ? head.headPathRight : head.headPathLeft,
          playerName: head.name
        }
      });
      sendMyCustomAssets();
    }

    var rmTeam = overlayEl.querySelector("#fh-rm-myteam");
    if (rmTeam) rmTeam.onchange = function () {
      state.myTeamId = this.value;
      state.myPlayerIdx = 0;
      pushMyTeamToRoom();
    };

    var rmNextP = overlayEl.querySelector("#fh-rm-nextplayer");
    if (rmNextP) rmNextP.onclick = function () {
      playClick();
      state.myPlayerIdx++;
      pushMyTeamToRoom();
    };

    function pushHostSettings() {
      var stSel = overlayEl.querySelector("#fh-rm-stadium");
      var fSel = overlayEl.querySelector("#fh-rm-field");
      var dSel = overlayEl.querySelector("#fh-rm-dur");
      wsSend({
        type: "update_room",
        settings: {
          stadiumId: stSel ? stSel.value : "classic",
          fieldID: fSel ? (parseInt(fSel.value, 10) || 0) : 0,
          duration: dSel ? (parseInt(dSel.value, 10) || 60) : 60
        }
      });
    }

    var stSelEl = overlayEl.querySelector("#fh-rm-stadium");
    if (stSelEl) stSelEl.onchange = pushHostSettings;
    var fSelEl = overlayEl.querySelector("#fh-rm-field");
    if (fSelEl) fSelEl.onchange = pushHostSettings;
    var dSelEl = overlayEl.querySelector("#fh-rm-dur");
    if (dSelEl) dSelEl.onchange = pushHostSettings;

    var rmStart = overlayEl.querySelector("#fh-rm-start");
    if (rmStart) rmStart.onclick = function () {
      playClick();
      startOnlineMatchAsHost();
    };
  }

  global.addEventListener("load", function () {
    try {
      var params = new URLSearchParams(global.location.search);
      var code = params.get("sala");
      if (code) {
        state.joinCodeInput = code.toUpperCase();
        setTimeout(function () { openOverlay("join"); }, 600);
      }
    } catch (e) {}
  });

  global.FHOnline = {
    open: openOverlay,
    close: closeOverlay,
    isActiveMatch: function () { return Boolean(state.inMatch); },
    isHostMatch: function () { return Boolean(state.inMatch && state.role === "host"); },
    isClientMatch: function () { return Boolean(state.inMatch && state.role === "client"); },
    getMatchSettings: function () {
      var cfg = state.matchConfig || {};
      var bgTex = cfg.stadiumBgDataUrl ? "stadium_online_match_bg.png" : "gameplay_background.png";
      return {
        fieldID: Number(cfg.fieldID) || 0,
        stadiumConfig: { id: cfg.stadiumId || "classic", name: cfg.stadiumName || "Clásico", bgTexture: bgTex, mapPhysId: Number(cfg.fieldID) || 0, isCustomStadium: Boolean(cfg.stadiumBgDataUrl) },
        weather: Boolean(cfg.weather),
        angry_fans: Boolean(cfg.angry_fans),
        random: false
      };
    },
    getMatchDuration: function () { return (state.matchConfig && state.matchConfig.duration) || 60; },
    getMatchDisplayTeams: function () {
      var cfg = state.matchConfig || {};
      return {
        p1Name: (cfg.hostTeamName || "HOST").toUpperCase(),
        p2Name: (cfg.guestTeamName || "CLIENTE").toUpperCase(),
        p1Logo: cfg.hostLogoDataUrl ? "online_host_custom_28.png" : null,
        p2Logo: cfg.guestLogoDataUrl ? "online_guest_custom_28.png" : null,
        p1TeamId: cfg.hostTeamId || "arsenal",
        p2TeamId: cfg.guestTeamId || "chelsea"
      };
    },
    getPlayerHeads: function () {
      var cfg = state.matchConfig || {};
      return {
        player1: cfg.hostHeadRight || "HeadHarryKaneRight.png",
        player2: cfg.guestHeadLeft || "HeadEdenHazardLeft.png"
      };
    },
    applyRemoteHostInputs: applyRemoteHostInputs,
    broadcastHostSnapshot: broadcastHostSnapshot,
    stepClientVisuals: stepClientVisuals,
    onHostSendEvent: onHostSendEvent,
    onHostGameEnd: onHostGameEnd
  };
})(window);