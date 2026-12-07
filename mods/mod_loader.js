/**
 * Football Heads - Mod Loader & Championship Engine
 * Eliminates hardcoded 20-team / 38-round / remote-server limits.
 * Supports:
 *  - Drop-in .js mod scripts (works offline via file:// and http://)
 *  - In-game Editor persistence (localStorage)
 *  - JSON / JS mod pack import & export
 *  - Custom imported badges (dataURL or relative file paths) & custom player heads
 *  - Dynamic Berger round-robin schedule generation for any team count >= 2
 */
(function (global) {
  "use strict";

  var STORAGE_KEY = "fh_custom_mods_v1";

  var registeredMods = {
    players: [],
    teams: [],
    championships: [],
    stadiums: []
  };

  var userStore = {
    players: {},       // id -> player obj
    teams: {},         // idName -> team obj
    championships: {}, // id -> champ obj
    stadiums: {},      // id -> stadium obj
    deletedTeams: {},
    deletedChamps: {},
    deletedStadiums: {},
    activeChampId: "premier_league_1920",
    activeDivByChamp: {}
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function slugify(str) {
    return String(str || "item")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || ("id_" + Date.now());
  }

  function loadUserStore() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          userStore.players = parsed.players || {};
          userStore.teams = parsed.teams || {};
          userStore.championships = parsed.championships || {};
          userStore.stadiums = parsed.stadiums || {};
          userStore.deletedTeams = parsed.deletedTeams || {};
          userStore.deletedChamps = parsed.deletedChamps || {};
          userStore.deletedStadiums = parsed.deletedStadiums || {};
          if (parsed.activeChampId) userStore.activeChampId = parsed.activeChampId;
          userStore.activeDivByChamp = parsed.activeDivByChamp || {};
        }
      }
    } catch (e) {
      console.warn("[FHModLoader] Error loading user store:", e);
    }
  }

  function saveUserStore() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(userStore));
      }
    } catch (e) {
      console.warn("[FHModLoader] Error saving user store (storage full?):", e);
      alert("No se pudo guardar en localStorage (posiblemente demasiadas imágenes pesadas). Probá exportar el mod a JSON.");
    }
  }

  loadUserStore();

  function normalizeNames(obj, fallback) {
    if (obj && obj.names && typeof obj.names === "object") {
      var copy = deepClone(obj.names);
      if (!copy.default && fallback) copy.default = fallback;
      return copy;
    }
    var n = (obj && obj.name) ? String(obj.name) : String(fallback || "Unnamed");
    return { "en|es|pt|fr|de|ru|tr": n, default: n };
  }

  function getDisplayName(obj) {
    if (!obj) return "";
    if (obj.name) return String(obj.name);
    if (obj.names) {
      if (obj.names.es) return obj.names.es;
      if (obj.names.en) return obj.names.en;
      if (obj.names.default) return obj.names.default;
      var keys = Object.keys(obj.names);
      if (keys.length) return obj.names[keys[0]];
    }
    return obj.idName || obj.id || "";
  }

  function getAllPlayersMap() {
    var map = {};
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.players) || [];
    var lists = [base, registeredMods.players];
    for (var l = 0; l < lists.length; l++) {
      for (var i = 0; i < lists[l].length; i++) {
        var p = lists[l][i];
        if (!p || !p.id) continue;
        map[p.id] = deepClone(p);
        map[p.id]._source = (l === 0) ? "builtin" : "mod";
      }
    }
    for (var pid in userStore.players) {
      if (Object.prototype.hasOwnProperty.call(userStore.players, pid)) {
        map[pid] = deepClone(userStore.players[pid]);
        map[pid]._source = "custom";
      }
    }
    return map;
  }

  function getAllTeamsMap() {
    var map = {};
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.teams) || [];
    var lists = [base, registeredMods.teams];
    for (var l = 0; l < lists.length; l++) {
      for (var i = 0; i < lists[l].length; i++) {
        var t = lists[l][i];
        if (!t || !t.idName) continue;
        if (userStore.deletedTeams[t.idName]) continue;
        map[t.idName] = deepClone(t);
        map[t.idName]._source = (l === 0) ? "builtin" : "mod";
      }
    }
    for (var tid in userStore.teams) {
      if (Object.prototype.hasOwnProperty.call(userStore.teams, tid) && !userStore.deletedTeams[tid]) {
        map[tid] = deepClone(userStore.teams[tid]);
        map[tid]._source = "custom";
      }
    }
    return map;
  }

  function getAllChampionshipsMap() {
    var map = {};
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.championships) || [];
    var lists = [base, registeredMods.championships];
    for (var l = 0; l < lists.length; l++) {
      for (var i = 0; i < lists[l].length; i++) {
        var c = lists[l][i];
        if (!c || !c.id) continue;
        if (userStore.deletedChamps[c.id]) continue;
        map[c.id] = deepClone(c);
        map[c.id]._source = (l === 0) ? "builtin" : "mod";
      }
    }
    for (var cid in userStore.championships) {
      if (Object.prototype.hasOwnProperty.call(userStore.championships, cid) && !userStore.deletedChamps[cid]) {
        map[cid] = deepClone(userStore.championships[cid]);
        map[cid]._source = "custom";
      }
    }
    return map;
  }

  /**
   * Berger round-robin generator supporting even or odd team counts >= 2.
   * Returns array of tours: [ [ [homeId, awayId], ... ], ... ]
   */
  function generateTours(teamIds, doubleRoundRobin) {
    var list = (teamIds || []).slice();
    if (list.length < 2) return [];
    var hasBye = false;
    if (list.length % 2 === 1) {
      list.push("__BYE__");
      hasBye = true;
    }
    var n = list.length;
    var roundsCount = n - 1;
    var half = n / 2;
    var firstLeg = [];

    // Standard circle method with first element fixed
    var rotating = list.slice(1);
    for (var r = 0; r < roundsCount; r++) {
      var roundMatches = [];
      var order = [list[0]].concat(rotating);
      for (var m = 0; m < half; m++) {
        var t1 = order[m];
        var t2 = order[n - 1 - m];
        if (t1 === "__BYE__" || t2 === "__BYE__") continue;
        if ((r + m) % 2 === 1) {
          roundMatches.push([t2, t1]);
        } else {
          roundMatches.push([t1, t2]);
        }
      }
      firstLeg.push(roundMatches);
      rotating.unshift(rotating.pop());
    }

    if (!doubleRoundRobin) return firstLeg;

    var secondLeg = [];
    for (var r2 = 0; r2 < firstLeg.length; r2++) {
      var revRound = [];
      for (var m2 = 0; m2 < firstLeg[r2].length; m2++) {
        revRound.push([firstLeg[r2][m2][1], firstLeg[r2][m2][0]]);
      }
      secondLeg.push(revRound);
    }
    return firstLeg.concat(secondLeg);
  }

  function getActiveChampionshipId() {
    var champs = getAllChampionshipsMap();
    if (champs[userStore.activeChampId]) return userStore.activeChampId;
    var keys = Object.keys(champs);
    if (keys.length > 0) {
      userStore.activeChampId = keys[0];
      saveUserStore();
      return keys[0];
    }
    return null;
  }

  function setActiveChampionship(champId) {
    var champs = getAllChampionshipsMap();
    if (!champs[champId]) return false;
    userStore.activeChampId = champId;
    saveUserStore();
    return true;
  }

  function getActiveDivisionIndex(champId) {
    var cid = champId || getActiveChampionshipId();
    var idx = userStore.activeDivByChamp && userStore.activeDivByChamp[cid];
    return typeof idx === "number" && idx >= 0 ? idx : 0;
  }

  function setActiveDivisionIndex(champId, idx) {
    var cid = champId || getActiveChampionshipId();
    userStore.activeDivByChamp = userStore.activeDivByChamp || {};
    userStore.activeDivByChamp[cid] = Math.max(0, Number(idx) || 0);
    saveUserStore();
  }

  /**
   * Normalize divisions of any championship (supports legacy single-division and multi-division).
   */
  function normalizeChampionshipDivisions(champ, teamsMap) {
    teamsMap = teamsMap || getAllTeamsMap();
    var rawDivs = (Array.isArray(champ.divisions) && champ.divisions.length > 0)
      ? champ.divisions
      : [{
          id: "div_1",
          name: getDisplayName(champ),
          teams: (champ.teams || []).slice(),
          doubleRoundRobin: champ.doubleRoundRobin !== false,
          directRelegate: 0,
          playoffRelegate: 0,
          directPromote: 0,
          playoffPromote: 0
        }];

    var divs = [];
    var usedTeams = {};
    for (var i = 0; i < rawDivs.length; i++) {
      var rd = rawDivs[i] || {};
      var validTeams = [];
      var srcList = Array.isArray(rd.teams) ? rd.teams : [];
      for (var j = 0; j < srcList.length; j++) {
        var tid = srcList[j];
        if (teamsMap[tid] && !usedTeams[tid]) {
          validTeams.push(tid);
          usedTeams[tid] = true;
        }
      }
      if (validTeams.length < 2 && i === 0 && rawDivs.length === 1) {
        validTeams = Object.keys(teamsMap).slice(0, Math.max(2, Object.keys(teamsMap).length));
      }
      divs.push({
        id: rd.id || ("div_" + (i + 1)),
        name: rd.name || ("División " + (i + 1)),
        teams: validTeams,
        doubleRoundRobin: rd.doubleRoundRobin !== undefined ? Boolean(rd.doubleRoundRobin) : (champ.doubleRoundRobin !== false),
        directRelegate: Math.max(0, parseInt(rd.directRelegate, 10) || 0),
        playoffRelegate: Math.max(0, parseInt(rd.playoffRelegate, 10) || 0),
        directPromote: Math.max(0, parseInt(rd.directPromote, 10) || 0),
        playoffPromote: Math.max(0, parseInt(rd.playoffPromote, 10) || 0),
        toursData: Array.isArray(rd.toursData) ? deepClone(rd.toursData) : null
      });
    }

    // Sync adjacent boundaries cleanly so promotions & relegations always stay balanced
    if (divs.length > 0) {
      divs[0].directPromote = 0;
      divs[0].playoffPromote = 0;
      divs[divs.length - 1].directRelegate = 0;
      divs[divs.length - 1].playoffRelegate = 0;
    }
    for (var k = 0; k < divs.length - 1; k++) {
      var upper = divs[k];
      var lower = divs[k + 1];
      var maxSwap = Math.max(0, Math.min(upper.teams.length - 1, lower.teams.length - 1));
      var direct = Math.max(0, Math.min(maxSwap, upper.directRelegate || lower.directPromote || 0));
      var remaining = Math.max(0, maxSwap - direct);
      var playoff = Math.max(0, Math.min(remaining, upper.playoffRelegate || lower.playoffPromote || 0));
      upper.directRelegate = direct;
      lower.directPromote = direct;
      upper.playoffRelegate = playoff;
      lower.playoffPromote = playoff;
    }
    return divs;
  }

  function buildChampionshipPayload(champId, optDivIdx) {
    var champsMap = getAllChampionshipsMap();
    var teamsMap = getAllTeamsMap();
    var playersMap = getAllPlayersMap();

    var champ = champsMap[champId || getActiveChampionshipId()];
    if (!champ) {
      var firstKey = Object.keys(champsMap)[0];
      champ = champsMap[firstKey];
    }
    if (!champ) {
      throw new Error("No championship available.");
    }

    var divisions = normalizeChampionshipDivisions(champ, teamsMap);
    var activeDivIdx = (typeof optDivIdx === "number" && optDivIdx >= 0) ? optDivIdx : getActiveDivisionIndex(champ.id);
    if (activeDivIdx < 0 || activeDivIdx >= divisions.length) activeDivIdx = 0;

    // Collect every team across all divisions so Promoción cross-division matches have full rosters & badges
    var allTeamIds = [];
    var seenTeams = {};
    for (var di = 0; di < divisions.length; di++) {
      var dt = divisions[di].teams || [];
      for (var tj = 0; tj < dt.length; tj++) {
        if (!seenTeams[dt[tj]] && teamsMap[dt[tj]]) {
          seenTeams[dt[tj]] = true;
          allTeamIds.push(dt[tj]);
        }
      }
    }

    var allTeamsData = [];
    var teamsDataById = {};
    var allPlayersData = [];
    var logoSources = {};
    var customHeads = {};
    var usedPlayerGlobalIds = {};
    var nextNumericId = 1;

    for (var i = 0; i < allTeamIds.length; i++) {
      var tid = allTeamIds[i];
      var tObj = teamsMap[tid];
      var tIdNum = (typeof tObj.id === "number") ? tObj.id : (1000 + i);

      var tEntry = {
        id: tIdNum,
        idName: tObj.idName,
        names: normalizeNames(tObj, tObj.idName),
        power: Number(tObj.power) || 6.0
      };
      allTeamsData.push(tEntry);
      teamsDataById[tObj.idName] = tEntry;

      logoSources[tObj.idName] = tObj.logoDataUrl || tObj.logo || tObj.idName;

      var squadIds = Array.isArray(tObj.players) ? tObj.players.slice() : [];
      if (squadIds.length === 0) {
        for (var pk in playersMap) {
          if (playersMap[pk].team === tObj.idName) squadIds.push(pk);
        }
      }
      if (squadIds.length === 0) {
        var allPKeys = Object.keys(playersMap);
        if (allPKeys.length > 0) squadIds.push(allPKeys[i % allPKeys.length]);
      }

      for (var pIdx = 0; pIdx < squadIds.length; pIdx++) {
        var entry = squadIds[pIdx];
        var pObj = (typeof entry === "string") ? playersMap[entry] : entry;
        if (!pObj) continue;

        var basePid = pObj.id || ("p_" + tid + "_" + pIdx);
        var scopedId = usedPlayerGlobalIds[basePid] ? (basePid + "__" + tid + "_" + pIdx) : basePid;
        usedPlayerGlobalIds[scopedId] = true;

        var headBase = pObj.head || pObj.leftHead || "HeadHarryKane";
        var leftHead = pObj.leftHead ? pObj.leftHead.replace(/\.png$/i, "") : (headBase + "Left");
        var rightHead = pObj.rightHead ? pObj.rightHead.replace(/\.png$/i, "") : (headBase + "Right");

        if (pObj.customHeadDataUrl) {
          var customKey = "CustomHead_" + slugify(basePid);
          customHeads[customKey] = pObj.customHeadDataUrl;
          leftHead = customKey + "Left";
          rightHead = customKey + "Right";
        }

        allPlayersData.push({
          id: scopedId,
          numericId: nextNumericId++,
          team: tObj.idName,
          pNumber: Number(pObj.pNumber) || (pIdx + 1),
          names: normalizeNames(pObj, pObj.name || basePid),
          leftHead: leftHead,
          rightHead: rightHead,
          isGone: false
        });
      }
    }

    var activeDiv = divisions[activeDivIdx];
    var activeTeamsData = (activeDiv.teams || []).map(function (id) { return teamsDataById[id]; }).filter(Boolean);
    var activeToursData = (Array.isArray(activeDiv.toursData) && activeDiv.toursData.length > 0)
      ? activeDiv.toursData
      : ((divisions.length === 1 && Array.isArray(champ.toursData) && champ.toursData.length > 0)
          ? deepClone(champ.toursData)
          : generateTours(activeDiv.teams, activeDiv.doubleRoundRobin));

    var divisionsPayload = divisions.map(function (dv) {
      return {
        id: dv.id,
        name: dv.name,
        teams: dv.teams.slice(),
        doubleRoundRobin: dv.doubleRoundRobin,
        directPromote: dv.directPromote,
        playoffPromote: dv.playoffPromote,
        directRelegate: dv.directRelegate,
        playoffRelegate: dv.playoffRelegate,
        toursData: (dv.toursData && dv.toursData.length > 0) ? dv.toursData : generateTours(dv.teams, dv.doubleRoundRobin)
      };
    });

    return {
      id: champ.id,
      name: getDisplayName(champ),
      doubleRoundRobin: activeDiv.doubleRoundRobin,
      activeDivIndex: activeDivIdx,
      divisions: divisionsPayload,
      playersData: allPlayersData,
      teamsData: activeTeamsData,
      allTeamsData: allTeamsData,
      toursData: activeToursData,
      logoSources: logoSources,
      customHeads: customHeads
    };
  }

  /**
   * Image utilities for importing shields (83x83 PNG) and custom heads (50x50 PNG).
   */
  function loadFileAsImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function (ev) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error("Archivo de imagen inválido")); };
        img.src = ev.target.result;
      };
      reader.onerror = function () { reject(new Error("No se pudo leer el archivo")); };
      reader.readAsDataURL(file);
    });
  }

  function resizeImageContain(img, targetW, targetH) {
    var canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, targetW, targetH);
    var scale = Math.min(targetW / img.width, targetH / img.height);
    var drawW = Math.round(img.width * scale);
    var drawH = Math.round(img.height * scale);
    var dx = Math.floor((targetW - drawW) / 2);
    var dy = Math.floor((targetH - drawH) / 2);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, dx, dy, drawW, drawH);
    return canvas;
  }

  function importBadgeFile(file) {
    return loadFileAsImage(file).then(function (img) {
      return resizeImageContain(img, 83, 83).toDataURL("image/png");
    });
  }

  function getAllStadiumsMap() {
    var map = {};
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.stadiums) || [];
    var lists = [base, registeredMods.stadiums];
    for (var l = 0; l < lists.length; l++) {
      for (var i = 0; i < lists[l].length; i++) {
        var st = lists[l][i];
        if (!st || !st.id) continue;
        if (userStore.deletedStadiums[st.id]) continue;
        map[st.id] = deepClone(st);
        map[st.id]._source = (l === 0) ? "builtin" : "mod";
      }
    }
    for (var sid in userStore.stadiums) {
      if (Object.prototype.hasOwnProperty.call(userStore.stadiums, sid) && !userStore.deletedStadiums[sid]) {
        map[sid] = deepClone(userStore.stadiums[sid]);
        map[sid]._source = "custom";
      }
    }
    return map;
  }

  function getTeamNameById(teamId) {
    if (!teamId) return "";
    var teams = getAllTeamsMap();
    return teams[teamId] ? getDisplayName(teams[teamId]) : teamId;
  }

  /**
   * Find a stadium associated with any of the provided team IDs (in priority order).
   * Custom editor stadiums take precedence over mod stadiums.
   */
  function findStadiumForTeams(teamIds) {
    if (!Array.isArray(teamIds) || !teamIds.length) return null;
    var stadiumsMap = getAllStadiumsMap();
    var sKeys = Object.keys(stadiumsMap);
    for (var i = 0; i < teamIds.length; i++) {
      var tid = teamIds[i];
      if (!tid) continue;
      var modMatch = null;
      for (var j = 0; j < sKeys.length; j++) {
        var st = stadiumsMap[sKeys[j]];
        if (st && st.homeTeam === tid) {
          if (st._source === "custom") {
            return { stadium: st, teamId: tid, teamName: getTeamNameById(tid) };
          }
          if (!modMatch) modMatch = st;
        }
      }
      if (modMatch) {
        return { stadium: modMatch, teamId: tid, teamName: getTeamNameById(tid) };
      }
    }
    return null;
  }

  /**
   * Obstacle layouts (0 = Sin obstáculos, 1..23 = Campo #1..#23)
   */
  function getObstacleEntries() {
    var entries = [
      { index: 0, id: "obstacle_0", name: "Sin obstáculos", mapPhysId: 0 }
    ];
    for (var m = 1; m <= 23; m++) {
      entries.push({
        index: m,
        id: "obstacle_" + m,
        name: "Campo #" + m,
        mapPhysId: m
      });
    }
    return entries;
  }

  /**
   * Selectable Stadium backgrounds (0 = Clásico Original, 1..N = Custom & Mod stadiums)
   */
  function getStadiumEntries() {
    var entries = [
      {
        index: 0,
        id: "classic",
        name: "Clásico (Original)",
        bgTexture: "gameplay_background.png",
        mapPhysId: 0,
        homeTeam: "",
        homeTeamName: "",
        isCustomStadium: false
      }
    ];
    var stadiumsMap = getAllStadiumsMap();
    var sKeys = Object.keys(stadiumsMap);
    for (var i = 0; i < sKeys.length; i++) {
      var s = stadiumsMap[sKeys[i]];
      entries.push({
        index: entries.length,
        id: s.id,
        name: s.name || s.id,
        bgTexture: "stadium_" + s.id + "_bg.png",
        bgSource: s.bgDataUrl || s.bgPath || "gameplay_background.png",
        mapPhysId: Number(s.mapPhysId) || 0,
        homeTeam: s.homeTeam || "",
        homeTeamName: s.homeTeam ? getTeamNameById(s.homeTeam) : "",
        isCustomStadium: true
      });
    }
    return entries;
  }

  /**
   * Build unified ordered list (backward compatibility)
   */
  function getPlayfieldEntries() {
    return getObstacleEntries();
  }

  function importHeadFile(file) {
    return loadFileAsImage(file).then(function (img) {
      return resizeImageContain(img, 50, 50).toDataURL("image/png");
    });
  }

  /**
   * Render an 800x550 stadium texture from an Image object + crop/fit parameters.
   * fitMode: "cover" | "stretch" | "crop"
   * cropRect: { x, y, w, h } when fitMode === "crop"
   */
  function renderStadiumCanvas(img, fitMode, cropRect) {
    var targetW = 800, targetH = 550;
    var canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0b1e16";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (fitMode === "crop" && cropRect && cropRect.w > 0 && cropRect.h > 0) {
      var sx = Math.max(0, Math.min(img.width - 1, cropRect.x));
      var sy = Math.max(0, Math.min(img.height - 1, cropRect.y));
      var sw = Math.max(1, Math.min(img.width - sx, cropRect.w));
      var sh = Math.max(1, Math.min(img.height - sy, cropRect.h));
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
    } else if (fitMode === "stretch") {
      ctx.drawImage(img, 0, 0, targetW, targetH);
    } else {
      // cover (default)
      var scale = Math.max(targetW / img.width, targetH / img.height);
      var dw = img.width * scale;
      var dh = img.height * scale;
      var dx = (targetW - dw) / 2;
      var dy = (targetH - dh) / 2;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
    return canvas;
  }

  function processStadiumImage(img, fitMode, cropRect) {
    return renderStadiumCanvas(img, fitMode, cropRect).toDataURL("image/jpeg", 0.9);
  }

  function loadStadiumImageFile(file) {
    return loadFileAsImage(file);
  }

  /**
   * Sync custom team logos, heads & stadiums into GraphicsManager if initialized.
   */
  function syncGraphicsAssets(payload) {
    if (!global.FH_GRAPHICS_MANAGER) return;
    var gm = global.FH_GRAPHICS_MANAGER;
    var pl = payload || buildChampionshipPayload();
    if (gm.registerTeamLogo && pl.logoSources) {
      for (var tid in pl.logoSources) {
        if (Object.prototype.hasOwnProperty.call(pl.logoSources, tid)) {
          gm.registerTeamLogo(tid, pl.logoSources[tid]);
        }
      }
    }
    if (gm.registerCustomHead && pl.customHeads) {
      for (var hid in pl.customHeads) {
        if (Object.prototype.hasOwnProperty.call(pl.customHeads, hid)) {
          gm.registerCustomHead(hid, pl.customHeads[hid]);
        }
      }
    }
    if (gm.registerStadium) {
      var stadiums = getAllStadiumsMap();
      for (var sid in stadiums) {
        if (Object.prototype.hasOwnProperty.call(stadiums, sid)) {
          var st = stadiums[sid];
          var src = st.bgDataUrl || st.bgPath;
          if (src) gm.registerStadium(st.id, src);
        }
      }
    }
  }

  function saveTeam(teamObj) {
    var t = deepClone(teamObj);
    if (!t.idName) {
      t.idName = "team_" + slugify(t.name || "custom") + "_" + Math.floor(Math.random() * 1000);
    }
    if (!t.id) t.id = Date.now() % 1000000;
    delete userStore.deletedTeams[t.idName];
    userStore.teams[t.idName] = t;
    saveUserStore();
    return t;
  }

  function deleteTeam(idName) {
    delete userStore.teams[idName];
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.teams) || [];
    var isBase = base.some(function (t) { return t.idName === idName; });
    var isMod = registeredMods.teams.some(function (t) { return t.idName === idName; });
    if (isBase || isMod) {
      userStore.deletedTeams[idName] = true;
    }
    saveUserStore();
  }

  function savePlayer(playerObj) {
    var p = deepClone(playerObj);
    if (!p.id) {
      p.id = "cp_" + slugify(p.name || "player") + "_" + Math.floor(Math.random() * 10000);
    }
    userStore.players[p.id] = p;
    saveUserStore();
    return p;
  }

  function deletePlayer(pid) {
    delete userStore.players[pid];
    saveUserStore();
  }

  function saveChampionship(champObj) {
    var c = deepClone(champObj);
    if (!c.id) {
      c.id = "champ_" + slugify(c.name || "custom") + "_" + Math.floor(Math.random() * 1000);
    }
    delete userStore.deletedChamps[c.id];
    userStore.championships[c.id] = c;
    saveUserStore();
    return c;
  }

  function deleteChampionship(cid) {
    delete userStore.championships[cid];
    var base = (global.FH_BASE_DATA && global.FH_BASE_DATA.championships) || [];
    var isBase = base.some(function (c) { return c.id === cid; });
    var isMod = registeredMods.championships.some(function (c) { return c.id === cid; });
    if (isBase || isMod) {
      userStore.deletedChamps[cid] = true;
    }
    if (userStore.activeChampId === cid) {
      userStore.activeChampId = "premier_league_1920";
    }
    saveUserStore();
  }

  function saveStadium(stObj) {
    var s = deepClone(stObj);
    if (!s.id) {
      s.id = "st_" + slugify(s.name || "estadio") + "_" + Math.floor(Math.random() * 1000);
    }
    delete userStore.deletedStadiums[s.id];
    userStore.stadiums[s.id] = s;
    saveUserStore();
    syncGraphicsAssets();
    return s;
  }

  function deleteStadium(sid) {
    delete userStore.stadiums[sid];
    var isMod = registeredMods.stadiums.some(function (s) { return s.id === sid; });
    if (isMod) userStore.deletedStadiums[sid] = true;
    saveUserStore();
  }

  function resetAllCustomMods() {
    userStore = {
      players: {},
      teams: {},
      championships: {},
      stadiums: {},
      deletedTeams: {},
      deletedChamps: {},
      deletedStadiums: {},
      activeChampId: "premier_league_1920",
      activeDivByChamp: {}
    };
    saveUserStore();
  }

  function exportChampionshipPack(champId) {
    var champs = getAllChampionshipsMap();
    var teams = getAllTeamsMap();
    var players = getAllPlayersMap();
    var champ = champs[champId || getActiveChampionshipId()];
    if (!champ) return null;

    var expTeams = [];
    var seenExpTeams = {};
    var expPlayersMap = {};
    var divs = normalizeChampionshipDivisions(champ, teams);
    var collectIds = (champ.teams || []).slice();
    for (var di = 0; di < divs.length; di++) {
      collectIds = collectIds.concat(divs[di].teams || []);
    }
    for (var i = 0; i < collectIds.length; i++) {
      var tid = collectIds[i];
      if (teams[tid] && !seenExpTeams[tid]) {
        seenExpTeams[tid] = true;
        var tCopy = deepClone(teams[tid]);
        delete tCopy._source;
        expTeams.push(tCopy);
        var sq = tCopy.players || [];
        for (var j = 0; j < sq.length; j++) {
          var pid = sq[j];
          if (players[pid]) {
            var pCopy = deepClone(players[pid]);
            delete pCopy._source;
            expPlayersMap[pid] = pCopy;
          }
        }
      }
    }
    var cCopy = deepClone(champ);
    delete cCopy._source;

    var stMap = getAllStadiumsMap();
    var expStadiums = Object.keys(stMap).map(function (k) {
      var sc = deepClone(stMap[k]);
      delete sc._source;
      return sc;
    });

    return {
      format: "football-heads-mod-v1",
      players: Object.keys(expPlayersMap).map(function (k) { return expPlayersMap[k]; }),
      teams: expTeams,
      championships: [cCopy],
      stadiums: expStadiums
    };
  }

  function exportAsJsMod(champId) {
    var pack = exportChampionshipPack(champId);
    if (!pack) return "";
    return "/* Football Heads Mod Pack - Generated by Editor */\n" +
      "(function () {\n" +
      "  if (!window.FHModLoader) return;\n" +
      "  window.FHModLoader.registerMod(" + JSON.stringify(pack, null, 2) + ");\n" +
      "})();\n";
  }

  function importModPack(data) {
    if (!data || typeof data !== "object") {
      throw new Error("Formato de mod inválido.");
    }
    var countP = 0, countT = 0, countC = 0, countS = 0;
    if (Array.isArray(data.players)) {
      data.players.forEach(function (p) {
        if (p && p.id) { savePlayer(p); countP++; }
      });
    }
    if (Array.isArray(data.teams)) {
      data.teams.forEach(function (t) {
        if (t && t.idName) { saveTeam(t); countT++; }
      });
    }
    if (Array.isArray(data.championships)) {
      data.championships.forEach(function (c) {
        if (c && c.id) { saveChampionship(c); countC++; }
      });
    }
    if (Array.isArray(data.stadiums)) {
      data.stadiums.forEach(function (s) {
        if (s && s.id) { saveStadium(s); countS++; }
      });
    }
    return { players: countP, teams: countT, championships: countC, stadiums: countS };
  }

  function registerMod(mod) {
    if (!mod || typeof mod !== "object") return;
    if (Array.isArray(mod.players)) {
      registeredMods.players = registeredMods.players.concat(mod.players);
    }
    if (Array.isArray(mod.teams)) {
      registeredMods.teams = registeredMods.teams.concat(mod.teams);
    }
    if (Array.isArray(mod.championships)) {
      registeredMods.championships = registeredMods.championships.concat(mod.championships);
    }
    if (Array.isArray(mod.stadiums)) {
      registeredMods.stadiums = registeredMods.stadiums.concat(mod.stadiums);
    }
  }

  /**
   * Apply and reload a championship inside the running Game instance.
   */
  function activateAndReloadInGame(champId, goToSelectTeam, optDivIdx) {
    if (champId) setActiveChampionship(champId);
    if (typeof optDivIdx === "number") setActiveDivisionIndex(champId || getActiveChampionshipId(), optDivIdx);
    var game = global.FH_GAME_INSTANCE;
    if (!game || !game.champ) return;
    var payload = buildChampionshipPayload(getActiveChampionshipId(), optDivIdx);
    syncGraphicsAssets(payload);

    var savedChamp = null;
    if (game.dataStorageManager && game.dataStorageManager.getChampSave) {
      savedChamp = game.dataStorageManager.getChampSave(payload.id);
    }
    game.champ.init(savedChamp, payload);

    if (game.windowManager) {
      if (game.windowManager.selectTeamWindow && game.windowManager.selectTeamWindow.selectTeamBlock) {
        game.windowManager.selectTeamWindow.selectTeamBlock.refreshTeams();
      }
      if (game.windowManager.selectTeamWindow2P) {
        var st2 = game.windowManager.selectTeamWindow2P;
        if (st2.selectTeamBlock1) st2.selectTeamBlock1.refreshTeams();
        if (st2.selectTeamBlock2) st2.selectTeamBlock2.refreshTeams();
      }
      if (game.windowManager.mainMenuWindow && game.windowManager.mainMenuWindow.refreshActiveChamp) {
        game.windowManager.mainMenuWindow.refreshActiveChamp();
      }
      if (goToSelectTeam) {
        game.champ.clearData();
        game.windowManager.interWindowScreen.show("change_window", "selectTeamWindow");
      }
    }
  }

  global.FHModLoader = {
    registerMod: registerMod,
    getAllPlayersMap: getAllPlayersMap,
    getAllTeamsMap: getAllTeamsMap,
    getAllChampionshipsMap: getAllChampionshipsMap,
    getAllStadiumsMap: getAllStadiumsMap,
    getObstacleEntries: getObstacleEntries,
    getStadiumEntries: getStadiumEntries,
    findStadiumForTeams: findStadiumForTeams,
    getTeamNameById: getTeamNameById,
    getPlayfieldEntries: getPlayfieldEntries,
    getDisplayName: getDisplayName,
    getActiveChampionshipId: getActiveChampionshipId,
    setActiveChampionship: setActiveChampionship,
    getActiveDivisionIndex: getActiveDivisionIndex,
    setActiveDivisionIndex: setActiveDivisionIndex,
    normalizeChampionshipDivisions: normalizeChampionshipDivisions,
    getActiveChampionshipPayload: function () { return buildChampionshipPayload(getActiveChampionshipId()); },
    buildChampionshipPayload: buildChampionshipPayload,
    generateTours: generateTours,
    importBadgeFile: importBadgeFile,
    importHeadFile: importHeadFile,
    loadStadiumImageFile: loadStadiumImageFile,
    renderStadiumCanvas: renderStadiumCanvas,
    processStadiumImage: processStadiumImage,
    syncGraphicsAssets: syncGraphicsAssets,
    saveTeam: saveTeam,
    deleteTeam: deleteTeam,
    savePlayer: savePlayer,
    deletePlayer: deletePlayer,
    saveChampionship: saveChampionship,
    deleteChampionship: deleteChampionship,
    saveStadium: saveStadium,
    deleteStadium: deleteStadium,
    resetAllCustomMods: resetAllCustomMods,
    exportChampionshipPack: exportChampionshipPack,
    exportAsJsMod: exportAsJsMod,
    importModPack: importModPack,
    activateAndReloadInGame: activateAndReloadInGame,
    slugify: slugify
  };
})(window);
