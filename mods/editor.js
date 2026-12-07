/**
 * Football Heads - In-Game Editor Mode & Championship Picker
 * Allows creating teams, importing badges (escudos), choosing/creating players,
 * building custom championships, and importing/exporting JSON/JS mods.
 */
(function (global) {
  "use strict";

  var thumbCache = {};
  var overlayEl = null;
  var pickerEl = null;
  var seasonEl = null;

  var state = {
    tab: "teams", // "teams" | "champs" | "stadiums" | "mods"
    selectedTeamId: null,
    teamDraft: null,
    playerSearch: "",
    showNewPlayerForm: false,
    newPlayerCustomHeadUrl: "",
    selectedChampId: null,
    champDraft: null,
    selectedDivIdx: 0,
    showFixturePreview: false,
    selectedStadiumId: null,
    stadiumDraft: null,
    stadiumSrcImg: null,
    stadiumShowGuides: true,
    toastMsg: "",
    toastTimer: null
  };

  function playClickSound() {
    try {
      if (global.FH_GAME_INSTANCE && global.FH_GAME_INSTANCE.soundManager) {
        global.FH_GAME_INSTANCE.soundManager.playSound("button_sound");
      }
    } catch (e) {}
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getTextureThumb(key) {
    if (!key) return "";
    if (key.indexOf("data:") === 0 || key.indexOf("/") !== -1 || /\.(png|jpg|jpeg|webp|svg)$/i.test(key) && key.indexOf("Head") !== 0 && key.indexOf("_") === -1) {
      return key;
    }
    if (thumbCache[key]) return thumbCache[key];

    var gm = global.FH_GRAPHICS_MANAGER;
    if (!gm || !gm.texturesSearchList) return "";
    var tex = gm.texturesSearchList[key];
    if (!tex || !tex.baseTexture || !tex.baseTexture.resource || !tex.baseTexture.resource.source) {
      return "";
    }
    try {
      var src = tex.baseTexture.resource.source;
      var fr = tex.frame;
      var c = document.createElement("canvas");
      c.width = fr.width || 50;
      c.height = fr.height || 50;
      var ctx = c.getContext("2d");
      ctx.drawImage(src, fr.x, fr.y, fr.width, fr.height, 0, 0, c.width, c.height);
      var url = c.toDataURL("image/png");
      thumbCache[key] = url;
      return url;
    } catch (e) {
      return "";
    }
  }

  function getTeamThumb(teamObj) {
    if (!teamObj) return "";
    if (teamObj.logoDataUrl) return teamObj.logoDataUrl;
    var logo = teamObj.logo || teamObj.idName;
    if (logo && (logo.indexOf("data:") === 0 || logo.indexOf("/") !== -1)) {
      return logo;
    }
    return getTextureThumb(logo + "_83.png") || getTextureThumb(logo + "_28.png") || getTextureThumb(teamObj.idName + "_83.png");
  }

  function getPlayerThumb(playerObj) {
    if (!playerObj) return "";
    if (playerObj.customHeadDataUrl) return playerObj.customHeadDataUrl;
    var head = playerObj.head || "HeadHarryKane";
    if (head.indexOf(".png") !== -1) return getTextureThumb(head);
    return getTextureThumb(head + "Right.png") || getTextureThumb(head + "Left.png");
  }

  function showToast(msg) {
    state.toastMsg = msg;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    var el = overlayEl && overlayEl.querySelector(".fh-status-toast");
    if (el) el.textContent = msg;
    state.toastTimer = setTimeout(function () {
      state.toastMsg = "";
      var el2 = overlayEl && overlayEl.querySelector(".fh-status-toast");
      if (el2) el2.textContent = "";
    }, 3000);
  }

  function loadTeamDraft(idName) {
    var teams = global.FHModLoader.getAllTeamsMap();
    var t = teams[idName];
    if (!t) {
      state.selectedTeamId = null;
      state.teamDraft = {
        idName: "",
        name: "Nuevo Equipo",
        power: 7.0,
        logo: "arsenal",
        logoDataUrl: "",
        players: ["p_aguero", "p_salah"]
      };
      return;
    }
    state.selectedTeamId = idName;
    state.teamDraft = {
      id: t.id,
      idName: t.idName,
      name: global.FHModLoader.getDisplayName(t),
      power: Number(t.power) || 6.5,
      logo: t.logo || t.idName,
      logoDataUrl: t.logoDataUrl || "",
      players: Array.isArray(t.players) ? t.players.slice() : [],
      _source: t._source
    };
  }

  function syncDraftBoundaries(divs) {
    if (!Array.isArray(divs) || !divs.length) return;
    divs[0].directPromote = 0;
    divs[0].playoffPromote = 0;
    divs[divs.length - 1].directRelegate = 0;
    divs[divs.length - 1].playoffRelegate = 0;
    for (var i = 0; i < divs.length - 1; i++) {
      var u = divs[i], l = divs[i + 1];
      var maxSwap = Math.max(0, Math.min(u.teams.length - 1, l.teams.length - 1));
      u.directRelegate = Math.max(0, Math.min(maxSwap, parseInt(u.directRelegate, 10) || 0));
      var rem = Math.max(0, maxSwap - u.directRelegate);
      u.playoffRelegate = Math.max(0, Math.min(rem, parseInt(u.playoffRelegate, 10) || 0));
      l.directPromote = u.directRelegate;
      l.playoffPromote = u.playoffRelegate;
    }
  }

  function loadChampDraft(cid) {
    var champs = global.FHModLoader.getAllChampionshipsMap();
    var c = champs[cid];
    state.selectedDivIdx = 0;
    if (!c) {
      var allTeams = Object.keys(global.FHModLoader.getAllTeamsMap());
      state.selectedChampId = null;
      var defTeams = allTeams.slice(0, Math.min(6, allTeams.length));
      state.champDraft = {
        id: "",
        name: "Mi Campeonato",
        doubleRoundRobin: true,
        teams: defTeams.slice(),
        divisions: [{
          id: "div_1",
          name: "Primera División",
          teams: defTeams.slice(),
          doubleRoundRobin: true,
          directPromote: 0,
          playoffPromote: 0,
          directRelegate: 0,
          playoffRelegate: 0
        }]
      };
      return;
    }
    state.selectedChampId = cid;
    var normDivs = global.FHModLoader.normalizeChampionshipDivisions(c);
    state.champDraft = {
      id: c.id,
      name: global.FHModLoader.getDisplayName(c),
      doubleRoundRobin: c.doubleRoundRobin !== false,
      teams: (normDivs[0] ? normDivs[0].teams : []).slice(),
      divisions: normDivs,
      _source: c._source
    };
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    var root = document.getElementById("game-content") || document.body;
    overlayEl = document.createElement("div");
    overlayEl.id = "fh-editor-overlay";
    root.appendChild(overlayEl);
    return overlayEl;
  }

  function openEditor(initialTab) {
    ensureOverlay();
    if (initialTab) state.tab = initialTab;
    var teams = global.FHModLoader.getAllTeamsMap();
    if (!state.teamDraft || (state.selectedTeamId && !teams[state.selectedTeamId])) {
      var firstT = Object.keys(teams)[0];
      loadTeamDraft(firstT);
    }
    var champs = global.FHModLoader.getAllChampionshipsMap();
    if (!state.champDraft || (state.selectedChampId && !champs[state.selectedChampId])) {
      loadChampDraft(global.FHModLoader.getActiveChampionshipId());
    }
    var stadiums = global.FHModLoader.getAllStadiumsMap();
    if (!state.stadiumDraft || (state.selectedStadiumId && !stadiums[state.selectedStadiumId])) {
      var firstS = Object.keys(stadiums)[0] || null;
      loadStadiumDraft(firstS);
    }
    global.FH_EDITOR_OPEN = true;
    overlayEl.classList.add("open");
    renderEditor();
  }

  function loadStadiumDraft(sid) {
    var stadiums = global.FHModLoader.getAllStadiumsMap();
    var s = sid ? stadiums[sid] : null;
    state.stadiumSrcImg = null;
    if (!s) {
      state.selectedStadiumId = null;
      state.stadiumDraft = {
        id: "",
        name: "Nuevo Estadio",
        mapPhysId: 0,
        homeTeam: "",
        bgDataUrl: "",
        bgPath: "",
        fitMode: "cover",
        cropRect: { x: 0, y: 0, w: 800, h: 550 }
      };
      return;
    }
    state.selectedStadiumId = sid;
    state.stadiumDraft = {
      id: s.id,
      name: s.name || s.id,
      mapPhysId: Number(s.mapPhysId) || 0,
      homeTeam: s.homeTeam || "",
      bgDataUrl: s.bgDataUrl || "",
      bgPath: s.bgPath || "",
      fitMode: "cover",
      cropRect: { x: 0, y: 0, w: 800, h: 550 },
      _source: s._source
    };
  }

  function closeEditor() {
    global.FH_EDITOR_OPEN = false;
    if (overlayEl) overlayEl.classList.remove("open");
    // Reload active champ in background so any team/logo edits apply immediately
    try {
      global.FHModLoader.activateAndReloadInGame(global.FHModLoader.getActiveChampionshipId(), false);
    } catch (e) {}
  }

  function renderEditor() {
    if (!overlayEl) return;
    var html = [];
    html.push('<div class="fh-ed-header">');
    html.push('  <div class="fh-ed-title">⚽ Modo Editor</div>');
    html.push('  <div class="fh-ed-tabs">');
    html.push('    <button class="fh-ed-tab ' + (state.tab === "teams" ? "active" : "") + '" data-tab="teams">1. Equipos</button>');
    html.push('    <button class="fh-ed-tab ' + (state.tab === "champs" ? "active" : "") + '" data-tab="champs">2. Campeonatos</button>');
    html.push('    <button class="fh-ed-tab ' + (state.tab === "stadiums" ? "active" : "") + '" data-tab="stadiums">3. Estadios</button>');
    html.push('    <button class="fh-ed-tab ' + (state.tab === "mods" ? "active" : "") + '" data-tab="mods">4. Mods</button>');
    html.push('  </div>');
    html.push('  <button class="fh-btn fh-btn-danger" id="fh-ed-close">✕ Volver</button>');
    html.push('</div>');

    html.push('<div class="fh-ed-body">');
    if (state.tab === "teams") {
      html.push(renderTeamsTab());
    } else if (state.tab === "champs") {
      html.push(renderChampsTab());
    } else if (state.tab === "stadiums") {
      html.push(renderStadiumsTab());
    } else {
      html.push(renderModsTab());
    }
    html.push('</div>');

    overlayEl.innerHTML = html.join("");
    bindEditorEvents();
  }

  function renderTeamsTab() {
    var teamsMap = global.FHModLoader.getAllTeamsMap();
    var playersMap = global.FHModLoader.getAllPlayersMap();
    var teamIds = Object.keys(teamsMap);
    var d = state.teamDraft;

    var left = [];
    left.push('<div class="fh-ed-sidebar">');
    left.push('  <button class="fh-btn fh-btn-gold" id="fh-new-team">+ Nuevo Equipo</button>');
    left.push('  <div class="fh-ed-list">');
    for (var i = 0; i < teamIds.length; i++) {
      var tid = teamIds[i];
      var t = teamsMap[tid];
      var sel = (state.selectedTeamId === tid) ? "selected" : "";
      var thumb = getTeamThumb(t);
      var tag = t._source === "custom" ? '<span class="fh-tag">Edit</span>' : (t._source === "mod" ? '<span class="fh-tag fh-tag-green">Mod</span>' : "");
      left.push('    <div class="fh-list-item ' + sel + '" data-select-team="' + esc(tid) + '">');
      left.push('      <img src="' + esc(thumb) + '" alt="">');
      left.push('      <div class="fh-list-meta">');
      left.push('        <div class="fh-list-name">' + esc(global.FHModLoader.getDisplayName(t)) + '</div>');
      left.push('        <div class="fh-list-sub">' + (t.players ? t.players.length : 0) + ' jug. · Fuerza ' + (Number(t.power) || 6).toFixed(1) + '</div>');
      left.push('      </div>');
      left.push(tag);
      left.push('    </div>');
    }
    left.push('  </div>');
    left.push('</div>');

    // Right main form
    var previewSrc = getTeamThumb(d);
    var builtinLogos = ((global.FH_BASE_DATA && global.FH_BASE_DATA.teams) || []).map(function (bt) {
      return bt.logo || bt.idName;
    });

    var right = [];
    right.push('<div class="fh-ed-main">');

    // Name & Power
    right.push('  <div class="fh-row">');
    right.push('    <div class="fh-field" style="flex:2">');
    right.push('      <label>Nombre del Equipo</label>');
    right.push('      <input class="fh-input" id="fh-team-name" type="text" maxlength="32" value="' + esc(d.name) + '">');
    right.push('    </div>');
    right.push('    <div class="fh-field" style="flex:1">');
    right.push('      <label>Fuerza IA: <span id="fh-power-val">' + Number(d.power).toFixed(1) + '</span></label>');
    right.push('      <input id="fh-team-power" type="range" min="1" max="10" step="0.5" value="' + esc(d.power) + '">');
    right.push('    </div>');
    right.push('  </div>');

    // Badge Importer
    right.push('  <div class="fh-badge-box" id="fh-badge-dropzone">');
    right.push('    <div class="fh-badge-preview"><img id="fh-badge-preview-img" src="' + esc(previewSrc) + '" alt="Escudo"></div>');
    right.push('    <div style="flex:1;display:flex;flex-direction:column;gap:5px;">');
    right.push('      <div class="fh-row" style="gap:6px;">');
    right.push('        <label class="fh-btn fh-btn-gold" style="display:inline-block;cursor:pointer;">');
    right.push('          📁 Importar Escudo (PNG/JPG/SVG)');
    right.push('          <input id="fh-badge-file" type="file" accept="image/*" style="display:none;">');
    right.push('        </label>');
    right.push('        <select class="fh-select" id="fh-builtin-logo" title="Escudos incluidos">');
    right.push('          <option value="">-- Usar escudo base --</option>');
    for (var b = 0; b < builtinLogos.length; b++) {
      var bl = builtinLogos[b];
      var bSel = (!d.logoDataUrl && d.logo === bl) ? "selected" : "";
      right.push('          <option value="' + esc(bl) + '" ' + bSel + '>' + esc(bl.replace(/_/g, " ")) + '</option>');
    }
    right.push('        </select>');
    right.push('      </div>');
    right.push('      <div style="font-size:10px;color:#a9cbb9;">También podés arrastrar una imagen aquí o pegar una ruta local (ej: <code>mods/logos/escudo.png</code>):');
    right.push('        <input class="fh-input" id="fh-logo-path" type="text" placeholder="Ruta opcional (mods/logos/...)" value="' + esc(d.logoDataUrl ? "" : d.logo) + '" style="margin-top:3px;width:100%;box-sizing:border-box;">');
    right.push('      </div>');
    right.push('    </div>');
    right.push('  </div>');

    // Squad Section
    right.push('  <div class="fh-section-box">');
    right.push('    <div class="fh-section-title">');
    right.push('      <span>Plantel del equipo (' + d.players.length + ' jugadores)</span>');
    right.push('      <button class="fh-btn" id="fh-toggle-new-player">' + (state.showNewPlayerForm ? "Cerrar creador" : "+ Crear Jugador Nuevo") + '</button>');
    right.push('    </div>');

    if (state.showNewPlayerForm) {
      var headChoices = ((global.FH_BASE_DATA && global.FH_BASE_DATA.players) || []);
      right.push('  <div class="fh-inline-creator">');
      right.push('    <div class="fh-field" style="flex:2;min-width:120px;">');
      right.push('      <label>Nombre Jugador</label>');
      right.push('      <input class="fh-input" id="fh-np-name" type="text" placeholder="Ej: Lionel Messi">');
      right.push('    </div>');
      right.push('    <div class="fh-field" style="flex:0 0 55px;min-width:55px;">');
      right.push('      <label>Dorsal</label>');
      right.push('      <input class="fh-input" id="fh-np-num" type="number" min="1" max="99" value="10">');
      right.push('    </div>');
      right.push('    <div class="fh-field" style="flex:2;min-width:130px;">');
      right.push('      <label>Cabeza base</label>');
      right.push('      <select class="fh-select" id="fh-np-head">');
      for (var h = 0; h < headChoices.length; h++) {
        right.push('        <option value="' + esc(headChoices[h].head) + '">' + esc(headChoices[h].name) + '</option>');
      }
      right.push('      </select>');
      right.push('    </div>');
      right.push('    <label class="fh-btn" style="cursor:pointer;">');
      right.push('      📷 Subir Cabeza');
      right.push('      <input id="fh-np-file" type="file" accept="image/*" style="display:none;">');
      right.push('    </label>');
      right.push('    <button class="fh-btn fh-btn-green" id="fh-np-create">Agregar</button>');
      right.push('  </div>');
    }

    right.push('    <div class="fh-squad-chips">');
    if (d.players.length === 0) {
      right.push('<span style="font-size:11px;color:#fca5a5;">Elegí al menos 1 jugador abajo.</span>');
    } else {
      for (var s = 0; s < d.players.length; s++) {
        var spid = d.players[s];
        var sp = playersMap[spid];
        if (!sp) continue;
        right.push('<div class="fh-chip">');
        right.push('  <img src="' + esc(getPlayerThumb(sp)) + '" alt="">');
        right.push('  <span>#' + esc(sp.pNumber || 1) + ' ' + esc(global.FHModLoader.getDisplayName(sp)) + '</span>');
        right.push('  <button type="button" data-remove-player="' + esc(spid) + '" title="Quitar">×</button>');
        right.push('</div>');
      }
    }
    right.push('    </div>');

    // Catalog picker
    right.push('    <div class="fh-row" style="margin-top:2px;">');
    right.push('      <input class="fh-input" id="fh-player-search" type="text" placeholder="🔍 Buscar jugador para agregar o quitar..." value="' + esc(state.playerSearch) + '" style="flex:1;">');
    right.push('    </div>');
    right.push('    <div class="fh-players-grid">');
    var q = state.playerSearch.trim().toLowerCase();
    var allPIds = Object.keys(playersMap);
    for (var pi = 0; pi < allPIds.length; pi++) {
      var pid = allPIds[pi];
      var p = playersMap[pid];
      var pName = global.FHModLoader.getDisplayName(p);
      var pTeam = p.team || "custom";
      if (q && pName.toLowerCase().indexOf(q) === -1 && pTeam.toLowerCase().indexOf(q) === -1) continue;
      var inSquad = d.players.indexOf(pid) !== -1;
      right.push('      <div class="fh-player-card ' + (inSquad ? "in-squad" : "") + '" data-toggle-player="' + esc(pid) + '">');
      right.push('        <img src="' + esc(getPlayerThumb(p)) + '" alt="">');
      right.push('        <div class="fh-player-info">');
      right.push('          <div class="fh-player-name">' + esc(pName) + '</div>');
      right.push('          <div class="fh-player-sub">#' + esc(p.pNumber || 1) + ' · ' + esc(pTeam.replace(/_/g, " ")) + '</div>');
      right.push('        </div>');
      right.push('      </div>');
    }
    right.push('    </div>');
    right.push('  </div>');

    // Footer
    right.push('  <div class="fh-ed-footer">');
    right.push('    <div style="display:flex;gap:6px;">');
    right.push('      <button class="fh-btn fh-btn-green" id="fh-save-team">💾 Guardar Equipo</button>');
    right.push('      <button class="fh-btn" id="fh-dup-team">⧉ Duplicar</button>');
    if (state.selectedTeamId && d._source !== "builtin") {
      right.push('      <button class="fh-btn fh-btn-danger" id="fh-del-team">🗑 Eliminar</button>');
    }
    right.push('    </div>');
    right.push('    <div class="fh-status-toast">' + esc(state.toastMsg) + '</div>');
    right.push('  </div>');

    right.push('</div>');
    return left.join("") + right.join("");
  }

  function renderChampsTab() {
    var champsMap = global.FHModLoader.getAllChampionshipsMap();
    var teamsMap = global.FHModLoader.getAllTeamsMap();
    var activeId = global.FHModLoader.getActiveChampionshipId();
    var champIds = Object.keys(champsMap);
    var d = state.champDraft;
    var divs = d.divisions || [];
    if (state.selectedDivIdx >= divs.length) state.selectedDivIdx = Math.max(0, divs.length - 1);
    syncDraftBoundaries(divs);
    var curDiv = divs[state.selectedDivIdx];

    var left = [];
    left.push('<div class="fh-ed-sidebar">');
    left.push('  <button class="fh-btn fh-btn-gold" id="fh-new-champ">+ Nuevo Campeonato</button>');
    left.push('  <div class="fh-ed-list">');
    for (var i = 0; i < champIds.length; i++) {
      var cid = champIds[i];
      var c = champsMap[cid];
      var sel = (state.selectedChampId === cid) ? "selected" : "";
      var isAct = (cid === activeId);
      var cDivs = (Array.isArray(c.divisions) && c.divisions.length > 1) ? c.divisions : null;
      var tCount = cDivs ? cDivs.reduce(function (a, dv) { return a + (dv.teams ? dv.teams.length : 0); }, 0) : (c.teams || []).length;
      var rounds = (c.teams || []).length >= 2 ? (((c.teams.length % 2 === 1 ? c.teams.length : c.teams.length - 1) * (c.doubleRoundRobin !== false ? 2 : 1))) : 0;
      var subLabel = cDivs ? (cDivs.length + ' divisiones · ' + tCount + ' eq.') : (tCount + ' equipos · ' + rounds + ' fechas');
      left.push('    <div class="fh-list-item ' + sel + '" data-select-champ="' + esc(cid) + '">');
      left.push('      <div class="fh-list-meta">');
      left.push('        <div class="fh-list-name">' + esc(global.FHModLoader.getDisplayName(c)) + '</div>');
      left.push('        <div class="fh-list-sub">' + subLabel + '</div>');
      left.push('      </div>');
      if (isAct) left.push('<span class="fh-tag fh-tag-green">Activo</span>');
      left.push('    </div>');
    }
    left.push('  </div>');
    left.push('</div>');

    var right = [];
    right.push('<div class="fh-ed-main">');
    right.push('  <div class="fh-row" style="align-items:flex-end;">');
    right.push('    <div class="fh-field" style="flex:2">');
    right.push('      <label>Nombre del Campeonato / Liga</label>');
    right.push('      <input class="fh-input" id="fh-champ-name" type="text" maxlength="40" value="' + esc(d.name) + '">');
    right.push('    </div>');
    right.push('    <button class="fh-btn fh-btn-gold" id="fh-add-div" style="height:29px;">+ Agregar División</button>');
    right.push('  </div>');

    // Division selector bar when multiple divisions exist
    if (divs.length > 1) {
      right.push('  <div class="fh-div-tabs">');
      for (var di = 0; di < divs.length; di++) {
        var dv = divs[di];
        var dAct = (di === state.selectedDivIdx) ? "active" : "";
        right.push('    <button class="fh-div-pill ' + dAct + '" data-sel-div="' + di + '">' + (di + 1) + 'ª: ' + esc(dv.name) + ' (' + dv.teams.length + ')</button>');
      }
      if (state.selectedDivIdx > 0) {
        right.push('    <button class="fh-btn" id="fh-div-up" title="Subir categoría">▲</button>');
      }
      if (state.selectedDivIdx < divs.length - 1) {
        right.push('    <button class="fh-btn" id="fh-div-down" title="Bajar categoría">▼</button>');
      }
      if (divs.length > 1) {
        right.push('    <button class="fh-btn fh-btn-danger" id="fh-div-del" title="Quitar esta división">✕ Div</button>');
      }
      right.push('  </div>');
    }

    // Current division configuration
    right.push('  <div class="fh-row" style="gap:6px;">');
    if (divs.length > 1) {
      right.push('    <div class="fh-field" style="flex:1.5;min-width:120px;">');
      right.push('      <label>Nombre ' + (state.selectedDivIdx + 1) + 'ª División</label>');
      right.push('      <input class="fh-input" id="fh-div-name" type="text" maxlength="32" value="' + esc(curDiv.name) + '">');
      right.push('    </div>');
    }
    right.push('    <div class="fh-field" style="flex:1;min-width:105px;">');
    right.push('      <label>Formato</label>');
    right.push('      <select class="fh-select" id="fh-champ-format">');
    right.push('        <option value="double" ' + (curDiv.doubleRoundRobin ? "selected" : "") + '>Ida y Vuelta</option>');
    right.push('        <option value="single" ' + (!curDiv.doubleRoundRobin ? "selected" : "") + '>Solo Ida</option>');
    right.push('      </select>');
    right.push('    </div>');

    if (state.selectedDivIdx > 0) {
      right.push('    <div class="fh-field" style="flex:0.75;min-width:85px;">');
      right.push('      <label>🟢 Asc. Directos</label>');
      right.push('      <input class="fh-input" id="fh-div-prom-dir" type="number" min="0" max="15" value="' + curDiv.directPromote + '">');
      right.push('    </div>');
      right.push('    <div class="fh-field" style="flex:0.75;min-width:85px;">');
      right.push('      <label>🟡 Promoción (↑)</label>');
      right.push('      <input class="fh-input" id="fh-div-prom-po" type="number" min="0" max="10" value="' + curDiv.playoffPromote + '">');
      right.push('    </div>');
    }
    if (state.selectedDivIdx < divs.length - 1) {
      right.push('    <div class="fh-field" style="flex:0.75;min-width:85px;">');
      right.push('      <label>🔴 Desc. Directos</label>');
      right.push('      <input class="fh-input" id="fh-div-rel-dir" type="number" min="0" max="15" value="' + curDiv.directRelegate + '">');
      right.push('    </div>');
      right.push('    <div class="fh-field" style="flex:0.75;min-width:85px;">');
      right.push('      <label>🟠 Promoción (↓)</label>');
      right.push('      <input class="fh-input" id="fh-div-rel-po" type="number" min="0" max="10" value="' + curDiv.playoffRelegate + '">');
      right.push('    </div>');
    }
    right.push('  </div>');

    if (divs.length > 1) {
      var zParts = [];
      if (curDiv.directPromote > 0) zParts.push('<span><span class="fh-zdot" style="background:#22c55e"></span>1°-' + curDiv.directPromote + '° Ascienden</span>');
      if (curDiv.playoffPromote > 0) zParts.push('<span><span class="fh-zdot" style="background:#eab308"></span>' + (curDiv.directPromote + 1) + '°-' + (curDiv.directPromote + curDiv.playoffPromote) + '° Promoción ascenso</span>');
      if (curDiv.playoffRelegate > 0 && curDiv.teams.length > 0) {
        var pFrom = Math.max(1, curDiv.teams.length - curDiv.directRelegate - curDiv.playoffRelegate + 1);
        var pTo = Math.max(pFrom, curDiv.teams.length - curDiv.directRelegate);
        zParts.push('<span><span class="fh-zdot" style="background:#f97316"></span>' + pFrom + '°-' + pTo + '° Promoción descenso</span>');
      }
      if (curDiv.directRelegate > 0 && curDiv.teams.length > 0) {
        var rFrom = Math.max(1, curDiv.teams.length - curDiv.directRelegate + 1);
        zParts.push('<span><span class="fh-zdot" style="background:#ef4444"></span>' + rFrom + '°-' + curDiv.teams.length + '° Descienden</span>');
      }
      if (zParts.length === 0) zParts.push('<span style="color:#9ec0ae;">Configurá cuántos ascienden, descienden o juegan Promoción.</span>');
      right.push('  <div class="fh-zone-legend">' + zParts.join("") + '</div>');
    }

    var teamCount = curDiv.teams.length;
    var genTours = global.FHModLoader.generateTours(curDiv.teams, curDiv.doubleRoundRobin);
    var totalMatches = genTours.reduce(function (acc, r) { return acc + r.length; }, 0);

    // Map which division each team currently belongs to (if any)
    var teamToDivIdx = {};
    for (var dj = 0; dj < divs.length; dj++) {
      for (var tk = 0; tk < divs[dj].teams.length; tk++) {
        teamToDivIdx[divs[dj].teams[tk]] = dj;
      }
    }

    right.push('  <div class="fh-section-box" style="flex:1;min-height:0;">');
    right.push('    <div class="fh-section-title">');
    right.push('      <span>Equipos en esta división (' + teamCount + ') · ' + genTours.length + ' fechas · ' + totalMatches + ' partidos</span>');
    right.push('      <div style="display:flex;gap:4px;">');
    right.push('        <button class="fh-btn" id="fh-ch-all">Disponibles</button>');
    right.push('        <button class="fh-btn" id="fh-ch-custom">Solo Custom</button>');
    right.push('        <button class="fh-btn" id="fh-ch-none">Limpiar</button>');
    right.push('      </div>');
    right.push('    </div>');

    right.push('    <div class="fh-teams-checklist">');
    var allTIds = Object.keys(teamsMap);
    for (var ti = 0; ti < allTIds.length; ti++) {
      var tid = allTIds[ti];
      var t = teamsMap[tid];
      var ownerDiv = teamToDivIdx[tid];
      var checked = (ownerDiv === state.selectedDivIdx);
      var inOther = (typeof ownerDiv === "number" && ownerDiv !== state.selectedDivIdx);
      right.push('      <div class="fh-check-item ' + (checked ? "checked" : "") + '" data-toggle-champ-team="' + esc(tid) + '">');
      right.push('        <input type="checkbox" ' + (checked ? "checked" : "") + ' style="pointer-events:none;">');
      right.push('        <img src="' + esc(getTeamThumb(t)) + '" alt="">');
      right.push('        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(global.FHModLoader.getDisplayName(t)) + '</span>');
      if (inOther) right.push('<span class="fh-tag" style="background:#334155;color:#e2e8f0;">En ' + (ownerDiv + 1) + 'ª</span>');
      else if (t._source === "custom") right.push('<span class="fh-tag">Custom</span>');
      right.push('      </div>');
    }
    right.push('    </div>');

    if (state.showFixturePreview && genTours.length > 0) {
      right.push('    <div style="max-height:70px;overflow-y:auto;font-size:10px;background:rgba(0,0,0,0.35);padding:6px;border-radius:5px;">');
      for (var ri = 0; ri < Math.min(genTours.length, 6); ri++) {
        var rStr = genTours[ri].map(function (m) {
          var n1 = teamsMap[m[0]] ? global.FHModLoader.getDisplayName(teamsMap[m[0]]) : m[0];
          var n2 = teamsMap[m[1]] ? global.FHModLoader.getDisplayName(teamsMap[m[1]]) : m[1];
          return n1 + " vs " + n2;
        }).join("  |  ");
        right.push('<div><strong>Fecha ' + (ri + 1) + ':</strong> ' + esc(rStr) + '</div>');
      }
      if (genTours.length > 6) right.push('<div>... y ' + (genTours.length - 6) + ' fechas más.</div>');
      right.push('    </div>');
    }
    right.push('  </div>');

    right.push('  <div class="fh-ed-footer">');
    right.push('    <div style="display:flex;gap:6px;flex-wrap:wrap;">');
    right.push('      <button class="fh-btn fh-btn-green" id="fh-save-champ">💾 Guardar</button>');
    right.push('      <button class="fh-btn fh-btn-gold" id="fh-play-champ">▶ Guardar y Jugar</button>');
    right.push('      <button class="fh-btn" id="fh-preview-fixture">' + (state.showFixturePreview ? "Ocultar Fixture" : "Ver Fixture") + '</button>');
    right.push('      <button class="fh-btn" id="fh-dup-champ">⧉ Duplicar</button>');
    if (state.selectedChampId && d._source !== "builtin") {
      right.push('      <button class="fh-btn fh-btn-danger" id="fh-del-champ">🗑 Eliminar</button>');
    }
    right.push('    </div>');
    right.push('    <div class="fh-status-toast">' + esc(state.toastMsg) + '</div>');
    right.push('  </div>');

    right.push('</div>');
    return left.join("") + right.join("");
  }

  function renderStadiumsTab() {
    var stadiumsMap = global.FHModLoader.getAllStadiumsMap();
    var teamsMap = global.FHModLoader.getAllTeamsMap();
    var sIds = Object.keys(stadiumsMap);
    var tIds = Object.keys(teamsMap);
    var d = state.stadiumDraft;

    var left = [];
    left.push('<div class="fh-ed-sidebar">');
    left.push('  <button class="fh-btn fh-btn-gold" id="fh-new-stadium">+ Nuevo Estadio</button>');
    left.push('  <div class="fh-ed-list">');
    if (sIds.length === 0) {
      left.push('    <div style="font-size:11px;color:#a9cbb9;padding:8px;">Todavía no creaste estadios. ¡Importá una imagen para crear uno!</div>');
    }
    for (var i = 0; i < sIds.length; i++) {
      var sid = sIds[i];
      var s = stadiumsMap[sid];
      var sel = (state.selectedStadiumId === sid) ? "selected" : "";
      var thumb = s.bgDataUrl || s.bgPath || "";
      var homeLabel = s.homeTeam ? (teamsMap[s.homeTeam] ? global.FHModLoader.getDisplayName(teamsMap[s.homeTeam]) : s.homeTeam) : "";
      var subTxt = (homeLabel ? ("Local: " + homeLabel + " · ") : "") + (s.mapPhysId ? ("Obstáculos #" + s.mapPhysId) : "Clásico");
      left.push('    <div class="fh-list-item ' + sel + '" data-select-stadium="' + esc(sid) + '">');
      if (thumb) left.push('      <img src="' + esc(thumb) + '" alt="" style="width:36px;height:25px;object-fit:cover;border-radius:3px;">');
      left.push('      <div class="fh-list-meta">');
      left.push('        <div class="fh-list-name">' + esc(s.name || s.id) + '</div>');
      left.push('        <div class="fh-list-sub">' + esc(subTxt) + '</div>');
      left.push('      </div>');
      left.push('    </div>');
    }
    left.push('  </div>');
    left.push('</div>');

    var right = [];
    right.push('<div class="fh-ed-main">');
    right.push('  <div class="fh-row">');
    right.push('    <div class="fh-field" style="flex:1.4">');
    right.push('      <label>Nombre del Estadio</label>');
    right.push('      <input class="fh-input" id="fh-st-name" type="text" maxlength="32" value="' + esc(d.name) + '">');
    right.push('    </div>');
    right.push('    <div class="fh-field" style="flex:1.2">');
    right.push('      <label>Equipo Local (Auto)</label>');
    right.push('      <select class="fh-select" id="fh-st-home-team">');
    right.push('        <option value="">-- Ninguno (Neutral) --</option>');
    for (var ti = 0; ti < tIds.length; ti++) {
      var htid = tIds[ti];
      var ht = teamsMap[htid];
      right.push('        <option value="' + esc(htid) + '" ' + (d.homeTeam === htid ? "selected" : "") + '>' + esc(global.FHModLoader.getDisplayName(ht)) + '</option>');
    }
    right.push('      </select>');
    right.push('    </div>');
    right.push('    <div class="fh-field" style="flex:1">');
    right.push('      <label>Obstáculos</label>');
    right.push('      <select class="fh-select" id="fh-st-phys">');
    right.push('        <option value="0" ' + (d.mapPhysId === 0 ? "selected" : "") + '>Sin obstáculos (Clásico)</option>');
    for (var m = 1; m <= 23; m++) {
      right.push('        <option value="' + m + '" ' + (d.mapPhysId === m ? "selected" : "") + '>Obstáculos #' + m + '</option>');
    }
    right.push('      </select>');
    right.push('    </div>');
    right.push('  </div>');

    right.push('  <div class="fh-row" style="align-items:flex-start;">');
    right.push('    <div class="fh-stadium-preview-wrap">');
    right.push('      <canvas id="fh-st-preview-canvas" width="280" height="192"></canvas>');
    right.push('    </div>');
    right.push('    <div style="flex:1;display:flex;flex-direction:column;gap:6px;min-width:210px;">');
    right.push('      <div class="fh-row" style="gap:6px;">');
    right.push('        <label class="fh-btn fh-btn-gold" style="cursor:pointer;">');
    right.push('          🖼 Importar Imagen / Spritesheet');
    right.push('          <input id="fh-st-file" type="file" accept="image/*" style="display:none;">');
    right.push('        </label>');
    right.push('        <button class="fh-btn" id="fh-st-load-sprites" title="Cargar sprites.png para recortar">Cargar sprites.png</button>');
    right.push('      </div>');
    right.push('      <div class="fh-field">');
    right.push('        <label>Modo de Ajuste / Recorte</label>');
    right.push('        <select class="fh-select" id="fh-st-fit">');
    right.push('          <option value="cover" ' + (d.fitMode === "cover" ? "selected" : "") + '>Ajustar automático (Cover 800×550)</option>');
    right.push('          <option value="stretch" ' + (d.fitMode === "stretch" ? "selected" : "") + '>Estirar (800×550)</option>');
    right.push('          <option value="crop" ' + (d.fitMode === "crop" ? "selected" : "") + '>Recortar región de imagen grande</option>');
    right.push('        </select>');
    right.push('      </div>');
    right.push('      <label style="font-size:11px;display:flex;align-items:center;gap:5px;cursor:pointer;">');
    right.push('        <input type="checkbox" id="fh-st-guides" ' + (state.stadiumShowGuides ? "checked" : "") + '> Mostrar guía de arcos y césped');
    right.push('      </label>');
    right.push('      <input class="fh-input" id="fh-st-path" type="text" placeholder="O ruta local ej: mods/stadiums/cancha.jpg" value="' + esc(d.bgPath || "") + '">');
    right.push('    </div>');
    right.push('  </div>');

    if (d.fitMode === "crop") {
      var cr = d.cropRect || { x: 0, y: 0, w: 800, h: 550 };
      var imgInfo = state.stadiumSrcImg ? (state.stadiumSrcImg.width + "×" + state.stadiumSrcImg.height) : "Cargá una imagen primero";
      right.push('  <div class="fh-section-box">');
      right.push('    <div class="fh-section-title"><span>Recorte (' + imgInfo + ') — clic en la imagen para mover</span><button class="fh-btn" id="fh-st-preset-800">800×550</button></div>');
      right.push('    <div class="fh-row" style="gap:6px;">');
      right.push('      <div class="fh-field" style="min-width:60px;"><label>X</label><input class="fh-input fh-crop-inp" id="fh-cx" type="number" value="' + cr.x + '"></div>');
      right.push('      <div class="fh-field" style="min-width:60px;"><label>Y</label><input class="fh-input fh-crop-inp" id="fh-cy" type="number" value="' + cr.y + '"></div>');
      right.push('      <div class="fh-field" style="min-width:60px;"><label>Ancho</label><input class="fh-input fh-crop-inp" id="fh-cw" type="number" value="' + cr.w + '"></div>');
      right.push('      <div class="fh-field" style="min-width:60px;"><label>Alto</label><input class="fh-input fh-crop-inp" id="fh-ch" type="number" value="' + cr.h + '"></div>');
      right.push('    </div>');
      if (state.stadiumSrcImg) {
        right.push('    <div class="fh-crop-stage"><canvas id="fh-st-crop-canvas"></canvas></div>');
      }
      right.push('  </div>');
    }

    right.push('  <div class="fh-ed-footer">');
    right.push('    <div style="display:flex;gap:6px;flex-wrap:wrap;">');
    right.push('      <button class="fh-btn fh-btn-green" id="fh-save-stadium">💾 Guardar Estadio</button>');
    right.push('      <button class="fh-btn fh-btn-gold" id="fh-use-stadium">⚽ Usar por defecto</button>');
    if (state.selectedStadiumId) {
      right.push('      <button class="fh-btn fh-btn-danger" id="fh-del-stadium">🗑 Eliminar</button>');
    }
    right.push('    </div>');
    right.push('    <div class="fh-status-toast">' + esc(state.toastMsg) + '</div>');
    right.push('  </div>');

    right.push('</div>');
    return left.join("") + right.join("");
  }

  function renderModsTab() {
    var champsMap = global.FHModLoader.getAllChampionshipsMap();
    var cids = Object.keys(champsMap);
    var activeId = global.FHModLoader.getActiveChampionshipId();

    var out = [];
    out.push('<div class="fh-ed-main" style="padding:14px;gap:12px;">');
    out.push('  <div class="fh-mod-card">');
    out.push('    <h4>📤 Exportar Campeonato / Pack de Mod</h4>');
    out.push('    <p>Exportá cualquier campeonato junto con sus equipos, jugadores y escudos importados para compartirlo o guardarlo como mod en la carpeta <code>mods/</code>.</p>');
    out.push('    <div class="fh-row">');
    out.push('      <select class="fh-select" id="fh-export-champ-id" style="flex:1;">');
    for (var i = 0; i < cids.length; i++) {
      var cid = cids[i];
      out.push('        <option value="' + esc(cid) + '" ' + (cid === activeId ? "selected" : "") + '>' + esc(global.FHModLoader.getDisplayName(champsMap[cid])) + '</option>');
    }
    out.push('      </select>');
    out.push('      <button class="fh-btn fh-btn-gold" id="fh-export-json">⬇ Descargar .JSON</button>');
    out.push('      <button class="fh-btn fh-btn-green" id="fh-export-js">⬇ Descargar Script .JS</button>');
    out.push('    </div>');
    out.push('  </div>');

    out.push('  <div class="fh-mod-card">');
    out.push('    <h4>📥 Importar Mod (.JSON)</h4>');
    out.push('    <p>Cargá un archivo <code>.json</code> exportado previamente para agregar sus equipos, escudos, jugadores y campeonatos al juego al instante.</p>');
    out.push('    <div class="fh-row">');
    out.push('      <label class="fh-btn fh-btn-gold" style="cursor:pointer;">');
    out.push('        📂 Seleccionar archivo .JSON');
    out.push('        <input id="fh-import-json-file" type="file" accept=".json,application/json" style="display:none;">');
    out.push('      </label>');
    out.push('      <button class="fh-btn fh-btn-danger" id="fh-reset-mods" style="margin-left:auto;">⚠ Restaurar datos por defecto</button>');
    out.push('    </div>');
    out.push('  </div>');

    out.push('  <div class="fh-mod-card">');
    out.push('    <h4>🛠 Modding fácil por archivos (carpeta <code>mods/</code>)</h4>');
    out.push('    <p>También podés editar o sumar archivos JS en <code>mods/</code> (como <code>mods/ejemplo_mod.js</code>) e incluirlos en <code>index.html</code>. Revisá <code>mods/README_MODDING.md</code> para ver la estructura.</p>');
    out.push('  </div>');
    out.push('  <div class="fh-status-toast">' + esc(state.toastMsg) + '</div>');
    out.push('</div>');
    return out.join("");
  }

  function downloadTextFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime || "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function bindEditorEvents() {
    var closeBtn = overlayEl.querySelector("#fh-ed-close");
    if (closeBtn) closeBtn.onclick = function () { playClickSound(); closeEditor(); };

    var tabs = overlayEl.querySelectorAll("[data-tab]");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].onclick = function () {
        playClickSound();
        state.tab = this.getAttribute("data-tab");
        renderEditor();
      };
    }

    if (state.tab === "teams") bindTeamsEvents();
    else if (state.tab === "champs") bindChampsEvents();
    else if (state.tab === "stadiums") bindStadiumsEvents();
    else bindModsEvents();
  }

  function drawStadiumPreviews() {
    var d = state.stadiumDraft;
    var pCanvas = overlayEl && overlayEl.querySelector("#fh-st-preview-canvas");
    if (pCanvas) {
      var ctx = pCanvas.getContext("2d");
      ctx.clearRect(0, 0, pCanvas.width, pCanvas.height);
      if (state.stadiumSrcImg) {
        var rendered = global.FHModLoader.renderStadiumCanvas(state.stadiumSrcImg, d.fitMode, d.cropRect);
        ctx.drawImage(rendered, 0, 0, pCanvas.width, pCanvas.height);
      } else if (d.bgDataUrl || d.bgPath) {
        var tmpImg = new Image();
        tmpImg.onload = function () {
          ctx.clearRect(0, 0, pCanvas.width, pCanvas.height);
          ctx.drawImage(tmpImg, 0, 0, pCanvas.width, pCanvas.height);
          if (state.stadiumShowGuides) drawGuidesOnPreview(ctx, pCanvas.width, pCanvas.height);
        };
        tmpImg.src = d.bgDataUrl || d.bgPath;
      } else {
        var baseUrl = getTextureThumb("gameplay_background.png");
        if (baseUrl) {
          var bImg = new Image();
          bImg.onload = function () {
            ctx.drawImage(bImg, 0, 0, pCanvas.width, pCanvas.height);
            if (state.stadiumShowGuides) drawGuidesOnPreview(ctx, pCanvas.width, pCanvas.height);
          };
          bImg.src = baseUrl;
        }
      }
      if (state.stadiumShowGuides) drawGuidesOnPreview(ctx, pCanvas.width, pCanvas.height);
    }

    var cCanvas = overlayEl && overlayEl.querySelector("#fh-st-crop-canvas");
    if (cCanvas && state.stadiumSrcImg) {
      var img = state.stadiumSrcImg;
      var maxW = 500, maxH = 140;
      var scale = Math.min(maxW / img.width, maxH / img.height);
      cCanvas.width = Math.max(1, Math.round(img.width * scale));
      cCanvas.height = Math.max(1, Math.round(img.height * scale));
      var cctx = cCanvas.getContext("2d");
      cctx.drawImage(img, 0, 0, cCanvas.width, cCanvas.height);
      var cr = d.cropRect;
      cctx.strokeStyle = "#f5c542";
      cctx.lineWidth = 2;
      cctx.fillStyle = "rgba(245, 197, 66, 0.2)";
      var rx = cr.x * scale, ry = cr.y * scale, rw = cr.w * scale, rh = cr.h * scale;
      cctx.fillRect(rx, ry, rw, rh);
      cctx.strokeRect(rx, ry, rw, rh);
    }
  }

  function drawGuidesOnPreview(ctx, w, h) {
    var sx = w / 800, sy = h / 550;
    ctx.save();
    // Grass floor line at y=462
    ctx.strokeStyle = "rgba(74, 222, 128, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, 462 * sy);
    ctx.lineTo(w, 462 * sy);
    ctx.stroke();
    // Goals left & right
    ctx.fillStyle = "rgba(245, 197, 66, 0.28)";
    ctx.strokeStyle = "rgba(245, 197, 66, 0.9)";
    ctx.setLineDash([]);
    ctx.fillRect(0, 340 * sy, 56 * sx, 137 * sy);
    ctx.strokeRect(0, 340 * sy, 56 * sx, 137 * sy);
    ctx.fillRect((800 - 56) * sx, 340 * sy, 56 * sx, 137 * sy);
    ctx.strokeRect((800 - 56) * sx, 340 * sy, 56 * sx, 137 * sy);
    ctx.restore();
  }

  function bindStadiumsEvents() {
    var d = state.stadiumDraft;
    drawStadiumPreviews();

    var newBtn = overlayEl.querySelector("#fh-new-stadium");
    if (newBtn) newBtn.onclick = function () { playClickSound(); loadStadiumDraft(null); renderEditor(); };

    var selItems = overlayEl.querySelectorAll("[data-select-stadium]");
    for (var i = 0; i < selItems.length; i++) {
      selItems[i].onclick = function () { playClickSound(); loadStadiumDraft(this.getAttribute("data-select-stadium")); renderEditor(); };
    }

    var nameEl = overlayEl.querySelector("#fh-st-name");
    if (nameEl) nameEl.oninput = function () { d.name = this.value; };

    var homeEl = overlayEl.querySelector("#fh-st-home-team");
    if (homeEl) homeEl.onchange = function () { d.homeTeam = this.value || ""; };

    var physEl = overlayEl.querySelector("#fh-st-phys");
    if (physEl) physEl.onchange = function () { d.mapPhysId = parseInt(this.value, 10) || 0; };

    var fitEl = overlayEl.querySelector("#fh-st-fit");
    if (fitEl) fitEl.onchange = function () { d.fitMode = this.value; renderEditor(); };

    var guidesEl = overlayEl.querySelector("#fh-st-guides");
    if (guidesEl) guidesEl.onchange = function () { state.stadiumShowGuides = this.checked; drawStadiumPreviews(); };

    var pathEl = overlayEl.querySelector("#fh-st-path");
    if (pathEl) pathEl.onchange = function () {
      d.bgPath = this.value.trim();
      if (d.bgPath) {
        d.bgDataUrl = "";
        state.stadiumSrcImg = null;
        drawStadiumPreviews();
      }
    };

    var fileEl = overlayEl.querySelector("#fh-st-file");
    if (fileEl) fileEl.onchange = function () {
      if (!this.files || !this.files[0]) return;
      global.FHModLoader.loadStadiumImageFile(this.files[0]).then(function (img) {
        state.stadiumSrcImg = img;
        d.cropRect = { x: 0, y: 0, w: Math.min(800, img.width), h: Math.min(550, img.height) };
        if (img.width > 1000 && img.height > 700) {
          d.fitMode = "crop";
        }
        d.bgDataUrl = global.FHModLoader.processStadiumImage(img, d.fitMode, d.cropRect);
        showToast("Imagen cargada (" + img.width + "×" + img.height + ") ✓");
        renderEditor();
      }).catch(function (err) { alert("Error cargando imagen: " + err.message); });
    };

    var loadSpritesBtn = overlayEl.querySelector("#fh-st-load-sprites");
    if (loadSpritesBtn) loadSpritesBtn.onclick = function () {
      playClickSound();
      var img = new Image();
      img.onload = function () {
        state.stadiumSrcImg = img;
        d.fitMode = "crop";
        d.cropRect = { x: 0, y: 551, w: 800, h: 550 };
        d.bgDataUrl = global.FHModLoader.processStadiumImage(img, d.fitMode, d.cropRect);
        showToast("sprites.png cargado en recorte ✓");
        renderEditor();
      };
      img.src = "resources/imgs/sprites.png";
    };

    var preset800 = overlayEl.querySelector("#fh-st-preset-800");
    if (preset800) preset800.onclick = function () {
      d.cropRect.w = 800; d.cropRect.h = 550;
      renderEditor();
    };

    var cropInputs = overlayEl.querySelectorAll(".fh-crop-inp");
    for (var ci = 0; ci < cropInputs.length; ci++) {
      cropInputs[ci].oninput = function () {
        d.cropRect = {
          x: parseInt(overlayEl.querySelector("#fh-cx").value, 10) || 0,
          y: parseInt(overlayEl.querySelector("#fh-cy").value, 10) || 0,
          w: Math.max(10, parseInt(overlayEl.querySelector("#fh-cw").value, 10) || 800),
          h: Math.max(10, parseInt(overlayEl.querySelector("#fh-ch").value, 10) || 550)
        };
        if (state.stadiumSrcImg) {
          d.bgDataUrl = global.FHModLoader.processStadiumImage(state.stadiumSrcImg, d.fitMode, d.cropRect);
        }
        drawStadiumPreviews();
      };
    }

    var cCanvas = overlayEl.querySelector("#fh-st-crop-canvas");
    if (cCanvas && state.stadiumSrcImg) {
      cCanvas.onclick = function (ev) {
        var rect = cCanvas.getBoundingClientRect();
        var scale = state.stadiumSrcImg.width / cCanvas.width;
        var clickX = (ev.clientX - rect.left) * scale;
        var clickY = (ev.clientY - rect.top) * scale;
        d.cropRect.x = Math.max(0, Math.min(state.stadiumSrcImg.width - d.cropRect.w, Math.round(clickX - d.cropRect.w / 2)));
        d.cropRect.y = Math.max(0, Math.min(state.stadiumSrcImg.height - d.cropRect.h, Math.round(clickY - d.cropRect.h / 2)));
        d.bgDataUrl = global.FHModLoader.processStadiumImage(state.stadiumSrcImg, d.fitMode, d.cropRect);
        renderEditor();
      };
    }

    function persistStadium() {
      if (!d.name || !d.name.trim()) { alert("Ingresá un nombre para el estadio."); return null; }
      var bgData = d.bgDataUrl || "";
      if (state.stadiumSrcImg) {
        bgData = global.FHModLoader.processStadiumImage(state.stadiumSrcImg, d.fitMode, d.cropRect);
      }
      if (!bgData && !d.bgPath) {
        alert("Importá una imagen o ingresá una ruta para el estadio.");
        return null;
      }
      return global.FHModLoader.saveStadium({
        id: d.id || undefined,
        name: d.name.trim(),
        homeTeam: d.homeTeam || "",
        mapPhysId: Number(d.mapPhysId) || 0,
        bgDataUrl: bgData,
        bgPath: d.bgPath || ""
      });
    }

    var saveSt = overlayEl.querySelector("#fh-save-stadium");
    if (saveSt) saveSt.onclick = function () {
      var saved = persistStadium();
      if (!saved) return;
      playClickSound();
      loadStadiumDraft(saved.id);
      showToast("Estadio guardado: " + saved.name + " ✓");
      renderEditor();
    };

    var useSt = overlayEl.querySelector("#fh-use-stadium");
    if (useSt) useSt.onclick = function () {
      var saved = persistStadium();
      if (!saved) return;
      playClickSound();
      loadStadiumDraft(saved.id);
      var game = global.FH_GAME_INSTANCE;
      if (game && game.windowManager) {
        if (game.windowManager.gameSettingsWindow) {
          var gsw1 = game.windowManager.gameSettingsWindow;
          if (gsw1.stadiumSelector) {
            gsw1.stadiumSelector.refreshEntries();
            gsw1.stadiumSelector.setStadiumById(saved.id, true);
          }
          if (gsw1.playfieldSelector) {
            gsw1.playfieldSelector.setPlayfieldID(Number(saved.mapPhysId) || 0);
          }
          if (gsw1.randomCheckbox) gsw1.randomCheckbox.setFlag(false);
        }
        if (game.windowManager.gameSettingsWindow2P) {
          var gsw2 = game.windowManager.gameSettingsWindow2P;
          if (gsw2.stadiumSelector) {
            gsw2.stadiumSelector.refreshEntries();
            gsw2.stadiumSelector.setStadiumById(saved.id, true);
          }
          if (gsw2.playfieldSelector) {
            gsw2.playfieldSelector.setPlayfieldID(Number(saved.mapPhysId) || 0);
          }
          if (gsw2.randomCheckbox) gsw2.randomCheckbox.setFlag(false);
        }
        game.game && game.game.saveGame();
      }
      showToast("Estadio seleccionado como predeterminado ✓");
      renderEditor();
    };

    var delSt = overlayEl.querySelector("#fh-del-stadium");
    if (delSt) delSt.onclick = function () {
      if (!state.selectedStadiumId) return;
      if (!confirm("¿Eliminar este estadio?")) return;
      playClickSound();
      global.FHModLoader.deleteStadium(state.selectedStadiumId);
      var firstS = Object.keys(global.FHModLoader.getAllStadiumsMap())[0] || null;
      loadStadiumDraft(firstS);
      showToast("Estadio eliminado");
      renderEditor();
    };
  }

  function bindTeamsEvents() {
    var d = state.teamDraft;

    var newBtn = overlayEl.querySelector("#fh-new-team");
    if (newBtn) newBtn.onclick = function () {
      playClickSound();
      loadTeamDraft(null);
      renderEditor();
    };

    var items = overlayEl.querySelectorAll("[data-select-team]");
    for (var i = 0; i < items.length; i++) {
      items[i].onclick = function () {
        playClickSound();
        loadTeamDraft(this.getAttribute("data-select-team"));
        renderEditor();
      };
    }

    var nameInput = overlayEl.querySelector("#fh-team-name");
    if (nameInput) nameInput.oninput = function () { d.name = this.value; };

    var powerInput = overlayEl.querySelector("#fh-team-power");
    var powerVal = overlayEl.querySelector("#fh-power-val");
    if (powerInput) powerInput.oninput = function () {
      d.power = parseFloat(this.value) || 6;
      if (powerVal) powerVal.textContent = d.power.toFixed(1);
    };

    var builtinSel = overlayEl.querySelector("#fh-builtin-logo");
    if (builtinSel) builtinSel.onchange = function () {
      if (this.value) {
        d.logo = this.value;
        d.logoDataUrl = "";
        renderEditor();
      }
    };

    var logoPathInput = overlayEl.querySelector("#fh-logo-path");
    if (logoPathInput) logoPathInput.onchange = function () {
      var val = this.value.trim();
      if (val) {
        d.logo = val;
        d.logoDataUrl = "";
        renderEditor();
      }
    };

    function handleBadgeFile(file) {
      if (!file) return;
      global.FHModLoader.importBadgeFile(file).then(function (dataUrl) {
        d.logoDataUrl = dataUrl;
        showToast("Escudo importado ✓");
        renderEditor();
      }).catch(function (err) {
        alert("Error al importar escudo: " + err.message);
      });
    }

    var fileInput = overlayEl.querySelector("#fh-badge-file");
    if (fileInput) fileInput.onchange = function () {
      if (this.files && this.files[0]) handleBadgeFile(this.files[0]);
    };

    var dropzone = overlayEl.querySelector("#fh-badge-dropzone");
    if (dropzone) {
      dropzone.ondragover = function (ev) { ev.preventDefault(); };
      dropzone.ondrop = function (ev) {
        ev.preventDefault();
        if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
          handleBadgeFile(ev.dataTransfer.files[0]);
        }
      };
    }

    var remBtns = overlayEl.querySelectorAll("[data-remove-player]");
    for (var r = 0; r < remBtns.length; r++) {
      remBtns[r].onclick = function (ev) {
        ev.stopPropagation();
        playClickSound();
        var pid = this.getAttribute("data-remove-player");
        d.players = d.players.filter(function (x) { return x !== pid; });
        renderEditor();
      };
    }

    var togBtns = overlayEl.querySelectorAll("[data-toggle-player]");
    for (var t = 0; t < togBtns.length; t++) {
      togBtns[t].onclick = function () {
        playClickSound();
        var pid = this.getAttribute("data-toggle-player");
        var idx = d.players.indexOf(pid);
        if (idx === -1) d.players.push(pid);
        else d.players.splice(idx, 1);
        renderEditor();
      };
    }

    var searchEl = overlayEl.querySelector("#fh-player-search");
    if (searchEl) {
      searchEl.oninput = function () {
        var pos = this.selectionStart;
        state.playerSearch = this.value;
        renderEditor();
        var s2 = overlayEl.querySelector("#fh-player-search");
        if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); }
      };
    }

    var toggleNp = overlayEl.querySelector("#fh-toggle-new-player");
    if (toggleNp) toggleNp.onclick = function () {
      playClickSound();
      state.showNewPlayerForm = !state.showNewPlayerForm;
      state.newPlayerCustomHeadUrl = "";
      renderEditor();
    };

    var npFile = overlayEl.querySelector("#fh-np-file");
    if (npFile) npFile.onchange = function () {
      if (this.files && this.files[0]) {
        global.FHModLoader.importHeadFile(this.files[0]).then(function (dataUrl) {
          state.newPlayerCustomHeadUrl = dataUrl;
          showToast("Cabeza personalizada lista ✓");
        }).catch(function (err) {
          alert("Error al importar imagen: " + err.message);
        });
      }
    };

    var npCreate = overlayEl.querySelector("#fh-np-create");
    if (npCreate) npCreate.onclick = function () {
      var nEl = overlayEl.querySelector("#fh-np-name");
      var numEl = overlayEl.querySelector("#fh-np-num");
      var headEl = overlayEl.querySelector("#fh-np-head");
      var pName = (nEl && nEl.value.trim()) || "";
      if (!pName) { alert("Ingresá un nombre para el jugador."); return; }
      playClickSound();
      var savedP = global.FHModLoader.savePlayer({
        name: pName,
        pNumber: parseInt(numEl && numEl.value, 10) || 10,
        team: d.idName || "custom",
        head: (headEl && headEl.value) || "HeadHarryKane",
        customHeadDataUrl: state.newPlayerCustomHeadUrl || ""
      });
      d.players.unshift(savedP.id);
      state.showNewPlayerForm = false;
      state.newPlayerCustomHeadUrl = "";
      showToast("Jugador creado: " + savedP.name);
      renderEditor();
    };

    var saveBtn = overlayEl.querySelector("#fh-save-team");
    if (saveBtn) saveBtn.onclick = function () {
      if (!d.name || !d.name.trim()) { alert("Poné un nombre al equipo."); return; }
      if (!d.players || d.players.length === 0) { alert("Elegí al menos 1 jugador para el equipo."); return; }
      playClickSound();
      var saved = global.FHModLoader.saveTeam({
        id: d.id,
        idName: d.idName || undefined,
        name: d.name.trim(),
        power: Number(d.power) || 6.5,
        logo: d.logo || "arsenal",
        logoDataUrl: d.logoDataUrl || "",
        players: d.players.slice()
      });
      loadTeamDraft(saved.idName);
      showToast("Equipo guardado: " + saved.name);
      renderEditor();
    };

    var dupBtn = overlayEl.querySelector("#fh-dup-team");
    if (dupBtn) dupBtn.onclick = function () {
      playClickSound();
      var saved = global.FHModLoader.saveTeam({
        name: (d.name || "Equipo") + " II",
        power: Number(d.power) || 6.5,
        logo: d.logo || "arsenal",
        logoDataUrl: d.logoDataUrl || "",
        players: d.players.slice()
      });
      loadTeamDraft(saved.idName);
      showToast("Equipo duplicado ✓");
      renderEditor();
    };

    var delBtn = overlayEl.querySelector("#fh-del-team");
    if (delBtn) delBtn.onclick = function () {
      if (!state.selectedTeamId) return;
      if (!confirm("¿Eliminar este equipo?")) return;
      playClickSound();
      global.FHModLoader.deleteTeam(state.selectedTeamId);
      var firstT = Object.keys(global.FHModLoader.getAllTeamsMap())[0];
      loadTeamDraft(firstT);
      showToast("Equipo eliminado");
      renderEditor();
    };
  }

  function bindChampsEvents() {
    var d = state.champDraft;
    var divs = d.divisions;
    var curDiv = divs[state.selectedDivIdx];

    var newBtn = overlayEl.querySelector("#fh-new-champ");
    if (newBtn) newBtn.onclick = function () {
      playClickSound();
      loadChampDraft(null);
      renderEditor();
    };

    var items = overlayEl.querySelectorAll("[data-select-champ]");
    for (var i = 0; i < items.length; i++) {
      items[i].onclick = function () {
        playClickSound();
        loadChampDraft(this.getAttribute("data-select-champ"));
        renderEditor();
      };
    }

    var nameEl = overlayEl.querySelector("#fh-champ-name");
    if (nameEl) nameEl.oninput = function () { d.name = this.value; };

    var addDivBtn = overlayEl.querySelector("#fh-add-div");
    if (addDivBtn) addDivBtn.onclick = function () {
      playClickSound();
      var allT = Object.keys(global.FHModLoader.getAllTeamsMap());
      var used = {};
      for (var di = 0; di < divs.length; di++) {
        for (var ti = 0; ti < divs[di].teams.length; ti++) used[divs[di].teams[ti]] = true;
      }
      var freeTeams = allT.filter(function (k) { return !used[k]; });
      var newDivTeams = freeTeams.slice(0, Math.min(6, freeTeams.length));
      if (divs.length === 1 && divs[0].teams.length > 6 && freeTeams.length < 2) {
        // Split teams cleanly if user had all teams in Division 1
        var half = Math.ceil(divs[0].teams.length / 2);
        newDivTeams = divs[0].teams.splice(half);
        showToast("Se repartieron equipos en la nueva división ✓");
      }
      divs.push({
        id: "div_" + (divs.length + 1) + "_" + Math.floor(Math.random() * 100),
        name: (divs.length === 1 ? "Segunda División" : (divs.length === 2 ? "Tercera División" : ("División " + (divs.length + 1)))),
        teams: newDivTeams,
        doubleRoundRobin: d.doubleRoundRobin,
        directPromote: 2,
        playoffPromote: 1,
        directRelegate: 0,
        playoffRelegate: 0
      });
      if (divs.length >= 2) {
        divs[divs.length - 2].directRelegate = 2;
        divs[divs.length - 2].playoffRelegate = 1;
      }
      syncDraftBoundaries(divs);
      state.selectedDivIdx = divs.length - 1;
      renderEditor();
    };

    var divTabs = overlayEl.querySelectorAll("[data-sel-div]");
    for (var dt = 0; dt < divTabs.length; dt++) {
      divTabs[dt].onclick = function () {
        playClickSound();
        state.selectedDivIdx = parseInt(this.getAttribute("data-sel-div"), 10) || 0;
        renderEditor();
      };
    }

    var upBtn = overlayEl.querySelector("#fh-div-up");
    if (upBtn) upBtn.onclick = function () {
      if (state.selectedDivIdx <= 0) return;
      playClickSound();
      var tmp = divs[state.selectedDivIdx - 1];
      divs[state.selectedDivIdx - 1] = divs[state.selectedDivIdx];
      divs[state.selectedDivIdx] = tmp;
      state.selectedDivIdx--;
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var downBtn = overlayEl.querySelector("#fh-div-down");
    if (downBtn) downBtn.onclick = function () {
      if (state.selectedDivIdx >= divs.length - 1) return;
      playClickSound();
      var tmp = divs[state.selectedDivIdx + 1];
      divs[state.selectedDivIdx + 1] = divs[state.selectedDivIdx];
      divs[state.selectedDivIdx] = tmp;
      state.selectedDivIdx++;
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var delDivBtn = overlayEl.querySelector("#fh-div-del");
    if (delDivBtn) delDivBtn.onclick = function () {
      if (divs.length <= 1) return;
      playClickSound();
      divs.splice(state.selectedDivIdx, 1);
      if (state.selectedDivIdx >= divs.length) state.selectedDivIdx = divs.length - 1;
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var divNameEl = overlayEl.querySelector("#fh-div-name");
    if (divNameEl) divNameEl.oninput = function () { curDiv.name = this.value; };

    var fmtEl = overlayEl.querySelector("#fh-champ-format");
    if (fmtEl) fmtEl.onchange = function () {
      curDiv.doubleRoundRobin = (this.value === "double");
      if (divs.length === 1) d.doubleRoundRobin = curDiv.doubleRoundRobin;
      renderEditor();
    };

    function bindBoundaryInput(selId, targetProp, mirrorDiv, mirrorProp) {
      var el = overlayEl.querySelector(selId);
      if (!el) return;
      el.onchange = function () {
        var val = Math.max(0, parseInt(this.value, 10) || 0);
        curDiv[targetProp] = val;
        if (mirrorDiv) mirrorDiv[mirrorProp] = val;
        syncDraftBoundaries(divs);
        renderEditor();
      };
    }
    if (state.selectedDivIdx > 0) {
      bindBoundaryInput("#fh-div-prom-dir", "directPromote", divs[state.selectedDivIdx - 1], "directRelegate");
      bindBoundaryInput("#fh-div-prom-po", "playoffPromote", divs[state.selectedDivIdx - 1], "playoffRelegate");
    }
    if (state.selectedDivIdx < divs.length - 1) {
      bindBoundaryInput("#fh-div-rel-dir", "directRelegate", divs[state.selectedDivIdx + 1], "directPromote");
      bindBoundaryInput("#fh-div-rel-po", "playoffRelegate", divs[state.selectedDivIdx + 1], "playoffPromote");
    }

    var chkBtns = overlayEl.querySelectorAll("[data-toggle-champ-team]");
    for (var c = 0; c < chkBtns.length; c++) {
      chkBtns[c].onclick = function () {
        playClickSound();
        var tid = this.getAttribute("data-toggle-champ-team");
        var idx = curDiv.teams.indexOf(tid);
        if (idx === -1) {
          // Remove from any other division in this league so no team appears in 2 divisions at once
          for (var od = 0; od < divs.length; od++) {
            var oIdx = divs[od].teams.indexOf(tid);
            if (oIdx !== -1) {
              divs[od].teams.splice(oIdx, 1);
              showToast("Movido desde " + divs[od].name);
            }
          }
          curDiv.teams.push(tid);
        } else {
          curDiv.teams.splice(idx, 1);
        }
        syncDraftBoundaries(divs);
        renderEditor();
      };
    }

    var allBtn = overlayEl.querySelector("#fh-ch-all");
    if (allBtn) allBtn.onclick = function () {
      playClickSound();
      var taken = {};
      for (var od = 0; od < divs.length; od++) {
        if (od === state.selectedDivIdx) continue;
        for (var tk = 0; tk < divs[od].teams.length; tk++) taken[divs[od].teams[tk]] = true;
      }
      curDiv.teams = Object.keys(global.FHModLoader.getAllTeamsMap()).filter(function (k) { return !taken[k]; });
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var customBtn = overlayEl.querySelector("#fh-ch-custom");
    if (customBtn) customBtn.onclick = function () {
      playClickSound();
      var tm = global.FHModLoader.getAllTeamsMap();
      curDiv.teams = Object.keys(tm).filter(function (k) { return tm[k]._source !== "builtin"; });
      for (var od = 0; od < divs.length; od++) {
        if (od === state.selectedDivIdx) continue;
        divs[od].teams = divs[od].teams.filter(function (k) { return curDiv.teams.indexOf(k) === -1; });
      }
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var noneBtn = overlayEl.querySelector("#fh-ch-none");
    if (noneBtn) noneBtn.onclick = function () {
      playClickSound();
      curDiv.teams = [];
      syncDraftBoundaries(divs);
      renderEditor();
    };

    var prevBtn = overlayEl.querySelector("#fh-preview-fixture");
    if (prevBtn) prevBtn.onclick = function () {
      playClickSound();
      state.showFixturePreview = !state.showFixturePreview;
      renderEditor();
    };

    function persistChampDraft() {
      if (!d.name || !d.name.trim()) { alert("Ingresá un nombre para el campeonato."); return null; }
      for (var vi = 0; vi < divs.length; vi++) {
        if (!divs[vi].teams || divs[vi].teams.length < 2) {
          alert("La división \"" + divs[vi].name + "\" necesita al menos 2 equipos.");
          return null;
        }
      }
      syncDraftBoundaries(divs);
      var cleanDivs = divs.map(function (dv) {
        return {
          id: dv.id,
          name: (dv.name || "División").trim(),
          teams: dv.teams.slice(),
          doubleRoundRobin: dv.doubleRoundRobin !== false,
          directPromote: dv.directPromote || 0,
          playoffPromote: dv.playoffPromote || 0,
          directRelegate: dv.directRelegate || 0,
          playoffRelegate: dv.playoffRelegate || 0
        };
      });
      return global.FHModLoader.saveChampionship({
        id: d.id || undefined,
        name: d.name.trim(),
        doubleRoundRobin: cleanDivs[0].doubleRoundRobin,
        teams: cleanDivs[0].teams.slice(),
        divisions: cleanDivs
      });
    }

    var saveBtn = overlayEl.querySelector("#fh-save-champ");
    if (saveBtn) saveBtn.onclick = function () {
      var saved = persistChampDraft();
      if (!saved) return;
      playClickSound();
      loadChampDraft(saved.id);
      showToast("Campeonato guardado ✓");
      renderEditor();
    };

    var playBtn = overlayEl.querySelector("#fh-play-champ");
    if (playBtn) playBtn.onclick = function () {
      var saved = persistChampDraft();
      if (!saved) return;
      playClickSound();
      global.FH_EDITOR_OPEN = false;
      overlayEl.classList.remove("open");
      global.FH_PENDING_START_DIV = state.selectedDivIdx;
      global.FHModLoader.activateAndReloadInGame(saved.id, true, state.selectedDivIdx);
    };

    var dupBtn = overlayEl.querySelector("#fh-dup-champ");
    if (dupBtn) dupBtn.onclick = function () {
      if (!divs[0].teams || divs[0].teams.length < 2) { alert("Seleccioná al menos 2 equipos."); return; }
      playClickSound();
      syncDraftBoundaries(divs);
      var saved = global.FHModLoader.saveChampionship({
        name: (d.name || "Campeonato") + " (Copia)",
        doubleRoundRobin: divs[0].doubleRoundRobin,
        teams: divs[0].teams.slice(),
        divisions: divs.map(function (dv) { return JSON.parse(JSON.stringify(dv)); })
      });
      loadChampDraft(saved.id);
      showToast("Campeonato duplicado ✓");
      renderEditor();
    };

    var delBtn = overlayEl.querySelector("#fh-del-champ");
    if (delBtn) delBtn.onclick = function () {
      if (!state.selectedChampId) return;
      if (!confirm("¿Eliminar este campeonato?")) return;
      playClickSound();
      global.FHModLoader.deleteChampionship(state.selectedChampId);
      loadChampDraft(global.FHModLoader.getActiveChampionshipId());
      showToast("Campeonato eliminado");
      renderEditor();
    };
  }

  function bindModsEvents() {
    var expJson = overlayEl.querySelector("#fh-export-json");
    if (expJson) expJson.onclick = function () {
      playClickSound();
      var cid = overlayEl.querySelector("#fh-export-champ-id").value;
      var pack = global.FHModLoader.exportChampionshipPack(cid);
      if (!pack) return;
      downloadTextFile("mod_" + global.FHModLoader.slugify(cid) + ".json", JSON.stringify(pack, null, 2), "application/json");
      showToast("Mod .JSON exportado ✓");
    };

    var expJs = overlayEl.querySelector("#fh-export-js");
    if (expJs) expJs.onclick = function () {
      playClickSound();
      var cid = overlayEl.querySelector("#fh-export-champ-id").value;
      var jsStr = global.FHModLoader.exportAsJsMod(cid);
      if (!jsStr) return;
      downloadTextFile("mod_" + global.FHModLoader.slugify(cid) + ".js", jsStr, "application/javascript");
      showToast("Script .JS exportado ✓");
    };

    var impFile = overlayEl.querySelector("#fh-import-json-file");
    if (impFile) impFile.onchange = function () {
      if (!this.files || !this.files[0]) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        try {
          var data = JSON.parse(ev.target.result);
          var res = global.FHModLoader.importModPack(data);
          showToast("Importado: " + res.championships + " torneos, " + res.teams + " equipos, " + res.players + " jugadores ✓");
          renderEditor();
        } catch (err) {
          alert("Error al importar JSON: " + err.message);
        }
      };
      reader.readAsText(this.files[0]);
    };

    var resetBtn = overlayEl.querySelector("#fh-reset-mods");
    if (resetBtn) resetBtn.onclick = function () {
      if (!confirm("¿Seguro que querés borrar todos los equipos y campeonatos personalizados guardados en el navegador?")) return;
      playClickSound();
      global.FHModLoader.resetAllCustomMods();
      state.selectedTeamId = null;
      state.teamDraft = null;
      state.selectedChampId = null;
      state.champDraft = null;
      showToast("Datos restaurados por defecto");
      openEditor(state.tab);
    };
  }

  /**
   * Championship Picker Modal (opened from Main Menu "New Championship" when > 1 champ exists)
   */
  function ensurePicker() {
    if (pickerEl) return pickerEl;
    var root = document.getElementById("game-content") || document.body;
    pickerEl = document.createElement("div");
    pickerEl.id = "fh-champ-picker-overlay";
    root.appendChild(pickerEl);
    return pickerEl;
  }

  function openChampionshipPicker(onSelected) {
    var champsMap = global.FHModLoader.getAllChampionshipsMap();
    var cids = Object.keys(champsMap);
    var hasMultiDiv = cids.some(function (id) {
      return Array.isArray(champsMap[id].divisions) && champsMap[id].divisions.length > 1;
    });
    if (cids.length <= 1 && !hasMultiDiv) {
      if (onSelected) onSelected(cids[0]);
      return;
    }
    ensurePicker();
    var activeId = global.FHModLoader.getActiveChampionshipId();
    var html = [];
    html.push('<div class="fh-picker-card">');
    html.push('  <div class="fh-picker-header">');
    html.push('    <h3>🏆 Elegir Campeonato</h3>');
    html.push('    <div style="display:flex;gap:6px;">');
    html.push('      <button class="fh-btn fh-btn-gold" id="fh-pk-editor">Abrir Editor</button>');
    html.push('      <button class="fh-btn fh-btn-danger" id="fh-pk-close">✕</button>');
    html.push('    </div>');
    html.push('  </div>');
    html.push('  <div class="fh-picker-list">');
    for (var i = 0; i < cids.length; i++) {
      var cid = cids[i];
      var c = champsMap[cid];
      var divs = global.FHModLoader.normalizeChampionshipDivisions(c);
      var tCount = divs.reduce(function (a, dv) { return a + dv.teams.length; }, 0);
      var rounds = divs[0] && divs[0].teams.length >= 2 ? ((divs[0].teams.length % 2 === 1 ? divs[0].teams.length : divs[0].teams.length - 1) * (divs[0].doubleRoundRobin ? 2 : 1)) : 0;
      var isAct = cid === activeId;
      var curDivSel = global.FHModLoader.getActiveDivisionIndex(cid);
      html.push('    <div class="fh-picker-item ' + (isAct ? "active" : "") + '" style="flex-direction:column;align-items:stretch;gap:6px;">');
      html.push('      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">');
      html.push('        <div>');
      html.push('          <div style="font-weight:700;font-size:14px;">' + esc(global.FHModLoader.getDisplayName(c)) + '</div>');
      if (divs.length > 1) {
        html.push('          <div style="font-size:11px;color:#a9cbb9;">' + divs.length + ' divisiones · ' + tCount + ' equipos · Ascensos / Descensos</div>');
      } else {
        html.push('          <div style="font-size:11px;color:#a9cbb9;">' + tCount + ' equipos · ' + rounds + ' fechas · ' + (c.doubleRoundRobin !== false ? "Ida y vuelta" : "Solo ida") + '</div>');
      }
      html.push('        </div>');
      html.push('        <button class="fh-btn fh-btn-green" data-pick-champ="' + esc(cid) + '">Elegir ▶</button>');
      html.push('      </div>');
      if (divs.length > 1) {
        html.push('      <div style="display:flex;align-items:center;gap:8px;font-size:11px;background:rgba(0,0,0,0.28);padding:5px 8px;border-radius:5px;">');
        html.push('        <span style="color:#f5c542;font-weight:700;">Empezar en:</span>');
        html.push('        <select class="fh-select" data-pick-div-for="' + esc(cid) + '" style="flex:1;padding:3px 6px;font-size:11px;">');
        for (var di = 0; di < divs.length; di++) {
          html.push('          <option value="' + di + '" ' + (di === curDivSel ? "selected" : "") + '>' + (di + 1) + 'ª: ' + esc(divs[di].name) + ' (' + divs[di].teams.length + ' eq.)</option>');
        }
        html.push('        </select>');
        html.push('      </div>');
      }
      html.push('    </div>');
    }
    html.push('  </div>');
    html.push('</div>');
    pickerEl.innerHTML = html.join("");
    pickerEl.classList.add("open");

    pickerEl.querySelector("#fh-pk-close").onclick = function () {
      playClickSound();
      pickerEl.classList.remove("open");
    };
    pickerEl.querySelector("#fh-pk-editor").onclick = function () {
      playClickSound();
      pickerEl.classList.remove("open");
      openEditor("champs");
    };
    var pItems = pickerEl.querySelectorAll("[data-pick-champ]");
    for (var j = 0; j < pItems.length; j++) {
      pItems[j].onclick = function () {
        playClickSound();
        var chosen = this.getAttribute("data-pick-champ");
        var divSel = pickerEl.querySelector('[data-pick-div-for="' + chosen + '"]');
        var divIdx = divSel ? (parseInt(divSel.value, 10) || 0) : 0;
        pickerEl.classList.remove("open");
        global.FH_PENDING_START_DIV = divIdx;
        global.FHModLoader.activateAndReloadInGame(chosen, false, divIdx);
        if (onSelected) onSelected(chosen, divIdx);
      };
    }
  }

  /**
   * Divisions Standings Viewer & End-of-Season Promotion/Relegation/Promoción Modal
   */
  function ensureSeasonModal() {
    if (seasonEl) return seasonEl;
    var root = document.getElementById("game-content") || document.body;
    seasonEl = document.createElement("div");
    seasonEl.id = "fh-season-overlay";
    root.appendChild(seasonEl);
    return seasonEl;
  }

  function closeSeasonModal() {
    if (seasonEl) seasonEl.classList.remove("open");
  }

  function openDivisionsModal(optDivIdx) {
    var game = global.FH_GAME_INSTANCE;
    if (!game || !game.champ || !game.champ.getDivisionsTables) return;
    ensureSeasonModal();
    var tables = game.champ.getDivisionsTables();
    var viewIdx = (typeof optDivIdx === "number" && optDivIdx >= 0 && optDivIdx < tables.length)
      ? optDivIdx
      : (game.champ.activeDivIndex || 0);
    var teamsMap = global.FHModLoader.getAllTeamsMap();
    var playerTeamId = game.champ.getPlayerTeamIDName();

    function renderDivView() {
      var cur = tables[viewIdx] || tables[0];
      var html = [];
      html.push('<div class="fh-season-card">');
      html.push('  <div class="fh-picker-header">');
      html.push('    <h3>📊 Tablas por División · Temporada ' + (game.champ.seasonNumber || 1) + '</h3>');
      html.push('    <button class="fh-btn fh-btn-danger" id="fh-seas-close">✕ Cerrar</button>');
      html.push('  </div>');
      if (tables.length > 1) {
        html.push('  <div class="fh-div-tabs" style="padding:8px 12px 0;">');
        for (var i = 0; i < tables.length; i++) {
          var isPlayerDiv = (i === (game.champ.activeDivIndex || 0));
          html.push('    <button class="fh-div-pill ' + (i === viewIdx ? "active" : "") + '" data-view-div="' + i + '">' + (i + 1) + 'ª: ' + esc(tables[i].name) + (isPlayerDiv ? " ★" : "") + '</button>');
        }
        html.push('  </div>');
      }
      html.push('  <div class="fh-season-body">');
      if (tables.length > 1) {
        html.push('    <div class="fh-zone-legend">');
        if (viewIdx === 0) html.push('<span><span class="fh-zdot" style="background:#f5c542"></span>1° Campeón</span>');
        if (cur.directPromote > 0) html.push('<span><span class="fh-zdot" style="background:#22c55e"></span>Ascenso directo (' + cur.directPromote + ')</span>');
        if (cur.playoffPromote > 0) html.push('<span><span class="fh-zdot" style="background:#eab308"></span>Promoción ↑ (' + cur.playoffPromote + ')</span>');
        if (cur.playoffRelegate > 0) html.push('<span><span class="fh-zdot" style="background:#f97316"></span>Promoción ↓ (' + cur.playoffRelegate + ')</span>');
        if (cur.directRelegate > 0) html.push('<span><span class="fh-zdot" style="background:#ef4444"></span>Descenso directo (' + cur.directRelegate + ')</span>');
        html.push('    </div>');
      }
      html.push('    <table class="fh-standings-table">');
      html.push('      <thead><tr><th>#</th><th style="text-align:left;">Equipo</th><th>PJ</th><th>G</th><th>E</th><th>P</th><th>GF:GC</th><th>DG</th><th>PTS</th></tr></thead>');
      html.push('      <tbody>');
      for (var r = 0; r < cur.rows.length; r++) {
        var row = cur.rows[r];
        var isMe = (row.idName === playerTeamId);
        var zCls = "";
        if (row.zone === "champ") zCls = "fh-zone-champ";
        else if (row.zone === "up") zCls = "fh-zone-up";
        else if (row.zone === "playoff-up") zCls = "fh-zone-playoff-up";
        else if (row.zone === "playoff-down") zCls = "fh-zone-playoff-down";
        else if (row.zone === "down") zCls = "fh-zone-down";
        var tm = teamsMap[row.idName];
        var thumb = tm ? getTeamThumb(tm) : "";
        html.push('        <tr class="' + (isMe ? "me" : "") + '">');
        html.push('          <td class="fh-zone-cell ' + zCls + '">' + (r + 1) + '</td>');
        html.push('          <td style="text-align:left;display:flex;align-items:center;gap:6px;">' + (thumb ? '<img src="' + esc(thumb) + '" style="width:16px;height:16px;object-fit:contain;">' : '') + '<span>' + esc(row.name) + '</span></td>');
        html.push('          <td>' + row.numGames + '</td><td>' + row.wins + '</td><td>' + row.draw + '</td><td>' + row.loss + '</td>');
        html.push('          <td>' + row.gs + '</td><td>' + (row.goalsDelta >= 0 ? "+" + row.goalsDelta : row.goalsDelta) + '</td>');
        html.push('          <td style="font-weight:700;color:#f5c542;">' + row.score + '</td>');
        html.push('        </tr>');
      }
      html.push('      </tbody>');
      html.push('    </table>');
      html.push('  </div>');
      html.push('</div>');
      seasonEl.innerHTML = html.join("");
      seasonEl.classList.add("open");

      seasonEl.querySelector("#fh-seas-close").onclick = function () { playClickSound(); closeSeasonModal(); };
      var dtbs = seasonEl.querySelectorAll("[data-view-div]");
      for (var k = 0; k < dtbs.length; k++) {
        dtbs[k].onclick = function () {
          playClickSound();
          viewIdx = parseInt(this.getAttribute("data-view-div"), 10) || 0;
          renderDivView();
        };
      }
    }
    renderDivView();
  }

  function openSeasonEndModal() {
    var game = global.FH_GAME_INSTANCE;
    if (!game || !game.champ || !game.champ.prepareSeasonEnd) return;
    ensureSeasonModal();
    var summary = game.champ.prepareSeasonEnd();
    var teamsMap = global.FHModLoader.getAllTeamsMap();
    var playerTeamId = game.champ.getPlayerTeamIDName();

    function teamBadgeHtml(idName) {
      var tm = teamsMap[idName];
      var th = tm ? getTeamThumb(tm) : "";
      var nm = tm ? global.FHModLoader.getDisplayName(tm) : idName;
      return '<span style="display:inline-flex;align-items:center;gap:5px;">' +
        (th ? '<img src="' + esc(th) + '" style="width:18px;height:18px;object-fit:contain;">' : '') +
        '<span>' + esc(nm) + '</span></span>';
    }

    var ties = summary.ties || [];
    var playerPending = null;
    for (var ti = 0; ti < ties.length; ti++) {
      if ((ties[ti].upperTeamId === playerTeamId || ties[ti].lowerTeamId === playerTeamId) && !ties[ti].played) {
        playerPending = ties[ti];
        break;
      }
    }

    var html = [];
    html.push('<div class="fh-season-card">');
    html.push('  <div class="fh-picker-header">');
    html.push('    <h3>🏆 Fin de Temporada ' + (game.champ.seasonNumber || 1) + ' · Ascensos y Descensos</h3>');
    html.push('    <div style="display:flex;gap:6px;">');
    html.push('      <button class="fh-btn" id="fh-se-tables">Ver Tablas</button>');
    html.push('      <button class="fh-btn fh-btn-danger" id="fh-se-close">✕</button>');
    html.push('    </div>');
    html.push('  </div>');
    html.push('  <div class="fh-season-body">');

    if (summary.champions && summary.champions.length) {
      html.push('    <div class="fh-section-box">');
      html.push('      <div class="fh-section-title"><span>🥇 Campeones de la Temporada</span></div>');
      for (var ci = 0; ci < summary.champions.length; ci++) {
        var ch = summary.champions[ci];
        html.push('      <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">');
        html.push('        <span style="color:#a9cbb9;">' + esc(ch.divName) + ':</span>');
        html.push('        <strong style="color:#f5c542;">' + teamBadgeHtml(ch.teamId) + ' (' + ch.score + ' pts)</strong>');
        html.push('      </div>');
      }
      html.push('    </div>');
    }

    if (ties.length > 0) {
      html.push('    <div class="fh-section-box">');
      html.push('      <div class="fh-section-title"><span>⚡ Partidos de Promoción</span></div>');
      for (var pi = 0; pi < ties.length; pi++) {
        var t = ties[pi];
        var isMine = (t.upperTeamId === playerTeamId || t.lowerTeamId === playerTeamId);
        html.push('      <div class="fh-promo-tie ' + (isMine ? "mine" : "") + '">');
        html.push('        <div style="flex:1;">');
        html.push('          <div style="font-size:10px;color:#f5c542;margin-bottom:3px;">' + esc(t.upperDivName) + ' (' + t.upperRank + '°) vs ' + esc(t.lowerDivName) + ' (' + t.lowerRank + '°)</div>');
        html.push('          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' + teamBadgeHtml(t.upperTeamId) + ' <strong>vs</strong> ' + teamBadgeHtml(t.lowerTeamId) + '</div>');
        if (t.played) {
          var wName = teamsMap[t.winnerId] ? global.FHModLoader.getDisplayName(teamsMap[t.winnerId]) : t.winnerId;
          var scoreStr = (typeof t.scoreUpper === "number") ? (' (' + t.scoreUpper + ' - ' + t.scoreLower + ')') : "";
          var outcome = (t.winnerId === t.lowerTeamId) ? ("🟢 Asciende " + wName + scoreStr) : ("🛡 Mantiene " + wName + scoreStr);
          html.push('          <div style="font-size:11px;color:#4ade80;margin-top:3px;">' + esc(outcome) + '</div>');
        } else if (isMine && t.draws > 0) {
          html.push('          <div style="font-size:11px;color:#facc15;margin-top:3px;">⚠ Empate (' + t.lastScoreStr + ') — ¡Se define en partido desempate!</div>');
        }
        html.push('        </div>');
        if (isMine && !t.played) {
          html.push('        <button class="fh-btn fh-btn-gold" data-play-prom="' + esc(t.id) + '">' + (t.draws > 0 ? "⚽ Jugar Desempate" : "⚽ Jugar Promoción") + '</button>');
        }
        html.push('      </div>');
      }
      html.push('    </div>');
    }

    if (summary.directUp && summary.directUp.length) {
      html.push('    <div class="fh-section-box">');
      html.push('      <div class="fh-section-title"><span>🟢 Ascensos Directos</span></div>');
      for (var ui = 0; ui < summary.directUp.length; ui++) {
        var u = summary.directUp[ui];
        html.push('      <div style="display:flex;justify-content:space-between;font-size:12px;">' + teamBadgeHtml(u.teamId) + '<span style="color:#4ade80;">→ ' + esc(u.toDivName) + '</span></div>');
      }
      html.push('    </div>');
    }

    if (summary.directDown && summary.directDown.length) {
      html.push('    <div class="fh-section-box">');
      html.push('      <div class="fh-section-title"><span>🔴 Descensos Directos</span></div>');
      for (var di = 0; di < summary.directDown.length; di++) {
        var dItem = summary.directDown[di];
        html.push('      <div style="display:flex;justify-content:space-between;font-size:12px;">' + teamBadgeHtml(dItem.teamId) + '<span style="color:#fca5a5;">↓ ' + esc(dItem.toDivName) + '</span></div>');
      }
      html.push('    </div>');
    }

    html.push('  </div>');
    html.push('  <div class="fh-ed-footer" style="padding:10px 12px;background:#08150f;">');
    if (playerPending) {
      html.push('    <span style="font-size:12px;color:#f5c542;">⚠ Tenés que jugar tu partido de Promoción para avanzar de temporada.</span>');
      html.push('    <button class="fh-btn fh-btn-gold" data-play-prom="' + esc(playerPending.id) + '">⚽ Jugar Promoción</button>');
    } else {
      html.push('    <span style="font-size:12px;color:#a9cbb9;">Todo listo para iniciar la Temporada ' + ((game.champ.seasonNumber || 1) + 1) + '.</span>');
      html.push('    <button class="fh-btn fh-btn-green" id="fh-next-season">▶ Empezar Temporada ' + ((game.champ.seasonNumber || 1) + 1) + '</button>');
    }
    html.push('  </div>');
    html.push('</div>');

    seasonEl.innerHTML = html.join("");
    seasonEl.classList.add("open");

    seasonEl.querySelector("#fh-se-close").onclick = function () { playClickSound(); closeSeasonModal(); };
    seasonEl.querySelector("#fh-se-tables").onclick = function () { playClickSound(); openDivisionsModal(); };

    var pBtns = seasonEl.querySelectorAll("[data-play-prom]");
    for (var b = 0; b < pBtns.length; b++) {
      pBtns[b].onclick = function () {
        playClickSound();
        var tid = this.getAttribute("data-play-prom");
        closeSeasonModal();
        game.champ.startPromocionMatch(tid);
      };
    }

    var nextBtn = seasonEl.querySelector("#fh-next-season");
    if (nextBtn) nextBtn.onclick = function () {
      playClickSound();
      game.champ.advanceToNextSeason();
      closeSeasonModal();
      if (game.windowManager && game.windowManager.tournamentWindow) {
        game.windowManager.tournamentWindow.refresh();
      }
    };
  }

  global.FHEditor = {
    open: openEditor,
    close: closeEditor
  };
  global.FHChampSelector = {
    open: openChampionshipPicker
  };
  global.FHSeasonUI = {
    openDivisions: openDivisionsModal,
    openSeasonEnd: openSeasonEndModal,
    close: closeSeasonModal
  };
})(window);
