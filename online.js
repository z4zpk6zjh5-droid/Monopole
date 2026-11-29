/* MONOPOLE — synchronizacja wspólnej rozgrywki */
(() => {
  const URL = "https://etlyeqyajbspmynxlwlz.supabase.co";
  const KEY = "sb_publishable_FN4E8kMmywBjlk0qVhGCbA_EAeDzsgp";
  const db = window.supabase.createClient(URL, KEY);
  const $ = id => document.getElementById(id);

  let room = null;
  let user = null;
  let seat = 0;
  let host = false;
  let channel = null;
  let playersOnline = [];
  let applyingRemote = false;
  let writing = false;

  function show(html) {
    $("extraContent").innerHTML = html;
    $("extraModal").classList.add("open");
  }

  function msg(s) {
    const el = $("onlineMessage");
    if (el) el.textContent = s;
  }

  async function login() {
    const {data,error} = await db.auth.getSession();
    if (error) throw error;
    if (data.session) {
      user = data.session.user;
      return;
    }
    const r = await db.auth.signInAnonymously();
    if (r.error) throw r.error;
    user = r.data.user;
  }

  function snapshot() {
    return {
      players, turn, rolled, last, game,
      owner, buildings, bank,
      writer: user.id,
      saved_at: new Date().toISOString()
    };
  }

  function myTurn() {
    return room && game && turn === seat - 1;
  }

  function controls() {
    const rollBtn = $("roll");
    const endBtn = $("end");
    if (rollBtn) rollBtn.disabled = !game || rolled || !myTurn();
    if (endBtn) endBtn.disabled = !game || !rolled || !myTurn();
    const buyBtn = $("buy");
    const buildBtn = $("build");
    if (buyBtn) buyBtn.disabled = !myTurn();
    if (buildBtn) buildBtn.disabled = !myTurn();
  }

  async function publish() {
    if (!room || !user || applyingRemote || writing || !game) return;
    if (!myTurn() && seat !== 1) return;

    writing = true;
    try {
      const {error} = await db.from("game_states").upsert({
        room_id: room.id,
        state: snapshot(),
        updated_at: new Date().toISOString()
      }, {onConflict:"room_id"});
      if (error) throw error;
    } catch(e) {
      console.error("MONOPOLE sync:",e);
      msg("Błąd zapisu gry: " + e.message);
    } finally {
      writing = false;
    }
  }

  function applyState(s) {
    if (!s || !Array.isArray(s.players)) return;
    if (s.writer === user.id) return;

    applyingRemote = true;
    try {
      players = s.players;
      turn = Number(s.turn) || 0;
      rolled = !!s.rolled;
      last = s.last || [1,1];
      game = !!s.game;
      owner = s.owner || {};
      buildings = s.buildings || {};
      bank = Number(s.bank) || 100000;

      render();
      $("roll").disabled = !game || rolled || !myTurn();
      $("end").disabled = !game || !rolled || !myTurn();
      $("status").textContent =
        "Gra online — ruch: " + (players[turn]?.name || "Gracz");
      if ($("dice")) {
        const faces = ["⚀","⚁","⚂","⚃","⚄","⚅"];
        $("dice").textContent =
          faces[(last[0]||1)-1] + "  " +
          faces[(last[1]||1)-1];
      }
      controls();
    } finally {
      applyingRemote = false;
    }
  }

  async function loadState() {
    const {data,error} = await db.from("game_states")
      .select("state")
      .eq("room_id",room.id)
      .maybeSingle();
    if (error) throw error;
    if (data?.state) applyState(data.state);
  }

  async function refreshPlayers() {
    const {data,error} = await db.from("game_players")
      .select("player_name,seat,user_id")
      .eq("room_id",room.id)
      .order("seat");
    if (error) throw error;

    playersOnline = data || [];
    const list = $("onlinePlayers");
    if (list) {
      list.innerHTML = playersOnline.map(p =>
        `<div style="padding:7px;border-bottom:1px solid #455044">
          ${p.seat}. ${escapeHtml(p.player_name)}
          ${p.seat===1?"👑":""}
        </div>`
      ).join("") + `<p>${playersOnline.length}/4 graczy</p>`;
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g,c=>({
      "&":"&amp;","<":"&lt;",">":"&gt;",
      '"':"&quot;","'":"&#39;"
    }[c]));
  }

  async function startSharedGame() {
    if (!host) return;
    if (playersOnline.length < 2) {
      msg("Poczekaj na drugiego gracza.");
      return;
    }

    $("count").value = String(playersOnline.length);
    init();

    playersOnline.forEach((p,i) => {
      if (players[i]) players[i].name = p.player_name;
    });

    render();
    await publish();
    $("extraModal").classList.remove("open");
    controls();
  }

  async function enterLobby(result) {
    room = {id:result.room_id,code:result.invite_code};

    await refreshPlayers();
    const me = playersOnline.find(p => p.user_id === user.id);
    if (!me) throw new Error("Nie znaleziono Cię na liście pokoju.");

    seat = me.seat;
    host = seat === 1;

    show(`
      <h2>🎲 Pokój MONOPOLE</h2>
      <p>Podaj kod znajomym. Maksymalnie 4 graczy.</p>
      <div style="font-size:30px;letter-spacing:5px;color:#d9b45d;text-align:center;padding:12px">
        ${room.code}
      </div>
      <button id="copyRoomCode">Kopiuj kod zaproszenia</button>
      <div id="onlinePlayers" class="status">Ładowanie…</div>
      ${host ? '<button id="startShared">Rozpocznij wspólną grę</button>' : '<p>Oczekiwanie na rozpoczęcie gry przez gospodarza…</p>'}
      <p id="onlineMessage" class="muted"></p>
      <p class="muted">Gra online — synchronizacja planszy, pieniędzy i tur.</p>
    `);

    await refreshPlayers();

    $("copyRoomCode").onclick = async () => {
      try {
        await navigator.clipboard.writeText(room.code);
        msg("Kod skopiowany!");
      } catch(e) {
        msg("Kod pokoju: " + room.code);
      }
    };

    if (host) $("startShared").onclick = startSharedGame;

    await loadState();

    if (channel) await db.removeChannel(channel);
    channel = db.channel("monopole-" + room.id)
      .on("postgres_changes", {
        event:"*",
        schema:"public",
        table:"game_players",
        filter:"room_id=eq." + room.id
      }, refreshPlayers)
      .on("postgres_changes", {
        event:"*",
        schema:"public",
        table:"game_states",
        filter:"room_id=eq." + room.id
      }, payload => {
        if (payload.new?.state) applyState(payload.new.state);
      })
      .subscribe();

    controls();
  }

  async function createRoom(name) {
    await login();
    const {data,error} = await db.rpc(
      "create_game_room",{p_player_name:name}
    );
    if (error) throw error;
    await enterLobby(Array.isArray(data)?data[0]:data);
  }

  async function joinRoom(code,name) {
    await login();
    const {data,error} = await db.rpc(
      "join_game_room",
      {p_invite_code:code,p_player_name:name}
    );
    if (error) throw error;
    await enterLobby(Array.isArray(data)?data[0]:data);
  }

  // Podłączenie przycisków do wspólnej rozgrywki
  const oldRoll = roll;
  $("roll").onclick = async () => {
    if (!myTurn()) return;
    await oldRoll();
    await publish();
    controls();
  };

  const oldEnd = endTurn;
  $("end").onclick = async () => {
    if (!myTurn()) return;
    oldEnd();
    await publish();
    controls();
  };

  const oldBuy = buy;
  buy = function(i) {
    if (!myTurn()) return;
    oldBuy(i);
    publish();
    controls();
  };

  const oldBuild = buildOn;
  buildOn = function(i,c) {
    if (!myTurn()) return;
    oldBuild(i,c);
    publish();
    controls();
  };

  $("start").onclick = () => {
    if (room && !host) return;
    init();
    if (room) {
      playersOnline.forEach((p,i) => {
        if (players[i]) players[i].name = p.player_name;
      });
      render();
      publish();
    }
    controls();
  };

  $("onlineBtn").onclick = () => {
    show(`
      <h2>Gra online 2–4 osoby</h2>
      <label>Twoja nazwa
        <input id="onlineName" maxlength="18" value="Gracz">
      </label>
      <button id="createRoom">Utwórz pokój</button>
      <hr style="border-color:#51472f;margin:16px 0">
      <label>Kod zaproszenia
        <input id="joinCode" maxlength="6" placeholder="6 znaków">
      </label>
      <button id="joinRoom">Dołącz do pokoju</button>
      <p id="onlineMessage" class="muted"></p>
    `);

    $("createRoom").onclick = async () => {
      const n = $("onlineName").value.trim();
      if (!n) return msg("Wpisz nazwę gracza.");
      msg("Tworzę pokój…");
      try { await createRoom(n); }
      catch(e) { msg(e.message); }
    };

    $("joinRoom").onclick = async () => {
      const n = $("onlineName").value.trim();
      const c = $("joinCode").value.trim().toUpperCase();
      if (!n || c.length !== 6) return msg("Wpisz nazwę i kod.");
      msg("Dołączam…");
      try { await joinRoom(c,n); }
      catch(e) { msg(e.message); }
    };
  };
})();
