/* MONOPOLE — pokoje i synchronizacja wspólnej rozgrywki 1.3 */
(() => {
  "use strict";

  const SUPABASE_URL = "https://etlyeqyajbspmynxlwlz.supabase.co";
  const SUPABASE_KEY = "sb_publishable_FN4E8kMmywBjlk0qVhGCbA_EAeDzsgp";
  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const $ = id => document.getElementById(id);

  let room = null, user = null, seat = 0, host = false, channel = null;
  let onlinePlayers = [], applyingRemote = false, writing = false, lastAppliedAt = null;

  function message(value) {
    const el = $("onlineMessage");
    if (el) el.textContent = value;
  }

  function show(html) {
    $("extraContent").innerHTML = html;
    $("extraModal").classList.add("open");
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  async function ensureLogin() {
    const session = await db.auth.getSession();
    if (session.error) throw session.error;
    if (session.data.session) {
      user = session.data.session.user;
      return;
    }
    const result = await db.auth.signInAnonymously();
    if (result.error) throw result.error;
    user = result.data.user;
  }

  function snapshot() {
    return {
      players: JSON.parse(JSON.stringify(players)),
      turn, rolled, last: [...last], game,
      owner: { ...owner }, buildings: { ...buildings },
      pending: pending ?? null, bank,
      status: $("status")?.textContent || "",
      writer: user.id,
      saved_at: new Date().toISOString()
    };
  }

  function isMyTurn() {
    return !!room && !!game && turn === seat - 1;
  }

  function updateControls() {
    const canAct = isMyTurn();
    const rollButton = $("roll"), endButton = $("end");
    if (rollButton) rollButton.disabled = !game || rolled || !canAct;
    if (endButton) endButton.disabled = !game || !rolled || !canAct;
    const buyButton = $("buy"), buildButton = $("build");
    if (buyButton) buyButton.disabled = !canAct;
    if (buildButton) buildButton.disabled = !canAct;
  }

  async function publish(force = false) {
    if (!room || !user || applyingRemote || writing || !game || (!isMyTurn() && !force)) return;
    writing = true;
    try {
      const nextState = snapshot();
      const updatedAt = new Date().toISOString();

      // Najpierw aktualizujemy istniejący rekord. To ważne przy przekazaniu
      // kolejki: INSERT/UPSERT mógłby uruchomić dodatkową politykę INSERT.
      const { data: updated, error: updateError } = await db
        .from("game_states")
        .update({ state: nextState, updated_at: updatedAt })
        .eq("room_id", room.id)
        .select("room_id")
        .maybeSingle();

      if (updateError) throw updateError;

      // Rekord powstaje tylko przy pierwszym uruchomieniu gry przez gospodarza.
      if (!updated) {
        const { error: insertError } = await db.from("game_states").insert({
          room_id: room.id, state: nextState, updated_at: updatedAt
        });
        if (insertError) throw insertError;
      }
      message("Gra zsynchronizowana ✓");
    } catch (error) {
      console.error("MONOPOLE — zapis online:", error);
      message("Nie udało się zapisać ruchu: " + (error.message || "błąd połączenia"));
    } finally {
      writing = false;
    }
  }

  function restoreAction() {
    const area = $("action");
    if (!area) return;
    area.innerHTML = "";
    if (!room || !game || !rolled || !isMyTurn() || !players[turn]) return;

    const square = raw[players[turn].pos];
    if (!square) return;

    if (["property", "station", "utility"].includes(square[1])) {
      const price = square[3], ownerSeat = owner[players[turn].pos];

      if (ownerSeat === undefined) {
        area.innerHTML = '<p>Kupić ' + escapeHtml(square[0]) + ' za ' + price +
          ' zł?</p><button id="buy">Kup nieruchomość</button>';
        $("buy").onclick = () => buy(players[turn].pos);
      } else if (ownerSeat === turn && square[1] === "property") {
        const group = square[2];
        const groupProperties = raw.map((item, index) => ({ item, index }))
          .filter(entry => entry.item[1] === "property" && entry.item[2] === group);
        const ownsGroup = groupProperties.length > 0 &&
          groupProperties.every(entry => owner[entry.index] === turn);
        const level = buildings[players[turn].pos] || 0;
        const cost = Math.max(50, Math.round(price * .5 / 10) * 10);
        if (ownsGroup && level < 5) {
          const label = level === 4 ? "Zbuduj hotel" : "Zbuduj dom";
          area.innerHTML = '<p>Masz całą grupę kolorystyczną. ' + label.toLowerCase() +
            ' na ' + escapeHtml(square[0]) + ' za ' + money(cost) +
            '?</p><button id="build">' + label + ' 🏠</button>';
          $("build").onclick = () => buildOn(players[turn].pos, cost);
        }
      }
    }
  }

  function applyState(state) {
    if (!state || !Array.isArray(state.players) || !user) return;
    if (state.writer === user.id) return;
    if (state.saved_at && lastAppliedAt === state.saved_at) return;

    applyingRemote = true;
    try {
      players = state.players;
      turn = Number(state.turn) || 0;
      rolled = !!state.rolled;
      last = Array.isArray(state.last) ? state.last : [1, 1];
      game = !!state.game;
      owner = state.owner || {};
      buildings = state.buildings || {};
      pending = state.pending ?? null;
      bank = Number.isFinite(Number(state.bank)) ? Number(state.bank) : 100000;
      lastAppliedAt = state.saved_at || null;

      render();
      if ($("dice")) {
        const faces = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
        $("dice").textContent = faces[(last[0] || 1) - 1] + "  " +
          faces[(last[1] || 1) - 1] + "  (" + ((last[0] || 1) + (last[1] || 1)) + ")";
      }
      if ($("status")) {
        $("status").textContent = state.status ||
          ("Gra online — ruch: " + (players[turn]?.name || "Gracz"));
      }
      restoreAction();
      updateControls();
    } finally {
      applyingRemote = false;
    }
  }

  async function loadState() {
    const { data, error } = await db.from("game_states")
      .select("state").eq("room_id", room.id).maybeSingle();
    if (error) throw error;
    if (data?.state) applyState(data.state);
  }

  async function refreshPlayers() {
    if (!room) return;
    const { data, error } = await db.from("game_players")
      .select("player_name,seat,user_id").eq("room_id", room.id).order("seat");
    if (error) throw error;
    onlinePlayers = data || [];
    const list = $("onlinePlayers");
    if (list) {
      list.innerHTML = onlinePlayers.map(player =>
        '<div style="padding:7px;border-bottom:1px solid #455044">' +
        player.seat + '. ' + escapeHtml(player.player_name) +
        (player.seat === 1 ? " 👑" : "") + '</div>'
      ).join("") + '<p>' + onlinePlayers.length + '/4 graczy</p>';
    }
    const startButton = $("startShared");
    if (startButton) startButton.disabled = !host || onlinePlayers.length < 2;
  }

  async function startSharedGame() {
    if (!host) return;
    if (onlinePlayers.length < 2) {
      message("Do rozpoczęcia gry potrzebujecie co najmniej 2 osób.");
      return;
    }
    $("count").value = String(onlinePlayers.length);
    init();
    onlinePlayers.forEach((player, index) => {
      if (players[index]) players[index].name = player.player_name;
    });
    render();
    if ($("status")) $("status").textContent = "Gra rozpoczęta! Ruch: " + players[0].name + ".";
    await publish();
    $("extraModal").classList.remove("open");
    updateControls();
  }

  async function enterLobby(result) {
    room = { id: result.room_id, code: result.invite_code };
    await refreshPlayers();
    const me = onlinePlayers.find(player => player.user_id === user.id);
    if (!me) throw new Error("Nie znaleziono Cię na liście graczy tego pokoju.");
    seat = me.seat;
    host = seat === 1;

    show(
      '<h2>🎲 Pokój MONOPOLE</h2>' +
      '<p>Wyślij znajomym kod zaproszenia. W pokoju może grać maksymalnie 4 osoby.</p>' +
      '<div style="font-size:30px;letter-spacing:5px;color:#d9b45d;text-align:center;padding:12px">' +
      escapeHtml(room.code) + '</div>' +
      '<button id="copyRoomCode">Kopiuj kod zaproszenia</button>' +
      '<div id="onlinePlayers" class="status">Ładowanie graczy…</div>' +
      (host ? '<button id="startShared" disabled>Rozpocznij wspólną grę</button>' :
        '<p>Oczekiwanie na rozpoczęcie gry przez gospodarza…</p>') +
      '<p id="onlineMessage" class="muted"></p>' +
      '<p class="muted">Twoje miejsce przy stole: ' + seat + '.</p>'
    );

    await refreshPlayers();
    $("copyRoomCode").onclick = async () => {
      try {
        await navigator.clipboard.writeText(room.code);
        message("Kod zaproszenia skopiowany.");
      } catch (_) {
        message("Twój kod zaproszenia: " + room.code);
      }
    };
    if (host) $("startShared").onclick = startSharedGame;

    if (channel) await db.removeChannel(channel);
    channel = db.channel("monopole-room-" + room.id)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "game_players",
        filter: "room_id=eq." + room.id
      }, () => refreshPlayers().catch(error => message(error.message)))
      .on("postgres_changes", {
        event: "*", schema: "public", table: "game_states",
        filter: "room_id=eq." + room.id
      }, payload => {
        if (payload.new?.state) applyState(payload.new.state);
      })
      .subscribe(async status => {
        if (status === "SUBSCRIBED") {
          try { await loadState(); updateControls(); }
          catch (error) { message("Błąd pobierania stanu gry: " + error.message); }
        }
      });
    updateControls();
  }

  async function createRoom(name) {
    await ensureLogin();
    const { data, error } = await db.rpc("create_game_room", { p_player_name: name });
    if (error) throw error;
    await enterLobby(Array.isArray(data) ? data[0] : data);
  }

  async function joinRoom(code, name) {
    await ensureLogin();
    const { data, error } = await db.rpc("join_game_room", {
      p_invite_code: code, p_player_name: name
    });
    if (error) throw error;
    await enterLobby(Array.isArray(data) ? data[0] : data);
  }

  const originalRoll = roll;
  $("roll").onclick = async () => {
    if (!room) return originalRoll();
    if (!isMyTurn()) return;
    await originalRoll();
    await publish();
    updateControls();
  };

  const originalEndTurn = endTurn;
  $("end").onclick = async () => {
    if (room && !isMyTurn()) return;
    originalEndTurn();
    await publish(true);
    updateControls();
  };

  const originalBuy = buy;
  buy = function(index) {
    if (room && !isMyTurn()) return;
    originalBuy(index);
    if (room) { void publish(); updateControls(); }
  };

  const originalBuildOn = buildOn;
  buildOn = function(index, cost) {
    if (room && !isMyTurn()) return;
    originalBuildOn(index, cost);
    if (room) { void publish(); updateControls(); }
  };

  $("start").onclick = () => {
    if (room) {
      if (host) void startSharedGame();
      return;
    }
    init();
  };

  $("onlineBtn").onclick = () => {
    show(
      '<h2>Gra online 2–4 osoby</h2>' +
      '<label>Twoja nazwa<input id="onlineName" maxlength="18" value="Gracz"></label>' +
      '<button id="createRoom">Utwórz pokój</button>' +
      '<hr style="border-color:#51472f;margin:16px 0">' +
      '<label>Kod zaproszenia<input id="joinCode" maxlength="6" placeholder="6 znaków"></label>' +
      '<button id="joinRoom">Dołącz do pokoju</button>' +
      '<p id="onlineMessage" class="muted"></p>'
    );

    $("createRoom").onclick = async () => {
      const name = $("onlineName").value.trim();
      if (!name) { message("Wpisz swoją nazwę."); return; }
      message("Tworzę pokój…");
      try { await createRoom(name); }
      catch (error) { message(error.message || "Nie udało się utworzyć pokoju."); }
    };

    $("joinRoom").onclick = async () => {
      const name = $("onlineName").value.trim();
      const code = $("joinCode").value.trim().toUpperCase();
      if (!name || code.length !== 6) {
        message("Wpisz nazwę gracza i poprawny, 6-znakowy kod.");
        return;
      }
      message("Dołączam do pokoju…");
      try { await joinRoom(code, name); }
      catch (error) { message(error.message || "Nie udało się dołączyć do pokoju."); }
    };
  };

  updateControls();
})();
