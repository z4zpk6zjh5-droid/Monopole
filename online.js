/* MONOPOLE online rooms — lobby + anonymous Supabase auth */
(() => {
  const SUPABASE_URL = "https://etlyeqyajbspmynxlwlz.supabase.co";
  const SUPABASE_KEY = "sb_publishable_FN4E8kMmywBjlk0qVhGCbA_EAeDzsgp";
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const $ = id => document.getElementById(id);
  let room = null, channel = null, refreshBusy = false;

  function show(html) {
    $("extraContent").innerHTML = html;
    $("extraModal").classList.add("open");
  }
  function message(text) {
    const node = $("onlineMessage");
    if (node) node.textContent = text;
  }
  async function ensureUser() {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (sessionData.session) return sessionData.session.user;
    const { data, error } = await client.auth.signInAnonymously();
    if (error) throw error;
    return data.user;
  }
  function lobbyMarkup(code) {
    return `<h2>🎲 Pokój MONOPOLE</h2>
      <p>Podaj kod znajomym. Do pokoju może wejść maksymalnie 4 graczy.</p>
      <div style="font-size:30px;letter-spacing:5px;color:#d9b45d;text-align:center;padding:12px" id="onlineCode">${code}</div>
      <button id="copyRoomCode" type="button">Kopiuj kod zaproszenia</button>
      <div id="onlinePlayers" class="status">Ładowanie graczy…</div>
      <p class="muted">Pokój działa online. To etap lobby — synchronizacja pełnych ruchów gry będzie kolejnym etapem.</p>
      <div id="onlineMessage" class="muted" aria-live="polite"></div>`;
  }
  async function refreshPlayers() {
    if (!room || refreshBusy) return;
    refreshBusy = true;
    try {
      const { data, error } = await client.from("game_players")
        .select("player_name,seat").eq("room_id", room.id).order("seat");
      if (error) throw error;
      const list = $("onlinePlayers");
      if (list) list.innerHTML = data.map(p => `<div style="padding:5px;border-bottom:1px solid #455044">${p.seat}. ${escapeHtml(p.player_name)} ${p.seat===1?"👑":""}</div>`).join("") +
        `<p>${data.length}/4 graczy</p>`;
    } catch (e) { message(e.message); }
    finally { refreshBusy = false; }
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  async function enterLobby(result) {
    room = { id: result.room_id, code: result.invite_code };
    show(lobbyMarkup(room.code));
    $("copyRoomCode").onclick = async () => {
      try { await navigator.clipboard.writeText(room.code); message("Kod skopiowany."); }
      catch (_) { message("Kod pokoju: " + room.code); }
    };
    await refreshPlayers();
    if (channel) await client.removeChannel(channel);
    channel = client.channel("room-" + room.id)
      .on("postgres_changes", {event:"*",schema:"public",table:"game_players",filter:"room_id=eq."+room.id}, refreshPlayers)
      .on("postgres_changes", {event:"*",schema:"public",table:"game_rooms",filter:"id=eq."+room.id}, refreshPlayers)
      .subscribe();
  }
  async function createRoom(name) {
    await ensureUser();
    const { data, error } = await client.rpc("create_game_room", {p_player_name:name});
    if (error) throw error;
    await enterLobby(Array.isArray(data) ? data[0] : data);
  }
  async function joinRoom(code, name) {
    await ensureUser();
    const { data, error } = await client.rpc("join_game_room", {p_invite_code:code,p_player_name:name});
    if (error) throw error;
    await enterLobby(Array.isArray(data) ? data[0] : data);
  }
  $("onlineBtn").onclick = () => {
    show(`<h2>Gra online 2–4 osoby</h2>
      <p>Wpisz nazwę gracza (1–18 znaków), aby utworzyć pokój lub dołączyć do znajomego.</p>
      <label>Twoja nazwa<input id="onlineName" maxlength="18" placeholder="Np. Warszawski Gracz" value="Gracz"></label>
      <div class="actions"><button id="createRoom" type="button">Utwórz pokój</button></div>
      <hr style="border-color:#51472f;margin:16px 0">
      <label>Kod zaproszenia<input id="joinCode" maxlength="6" placeholder="6 znaków" autocapitalize="characters"></label>
      <div class="actions"><button id="joinRoom" type="button">Dołącz do pokoju</button></div>
      <p id="onlineMessage" class="muted" aria-live="polite"></p>`);
    $("createRoom").onclick = async () => {
      const name = $("onlineName").value.trim();
      if (!name) return message("Wpisz swoją nazwę.");
      message("Tworzę pokój…");
      try { await createRoom(name); } catch(e) { message(e.message || "Nie udało się utworzyć pokoju."); }
    };
    $("joinRoom").onclick = async () => {
      const name = $("onlineName").value.trim(), code = $("joinCode").value.trim().toUpperCase();
      if (!name || code.length !== 6) return message("Wpisz nazwę i 6-znakowy kod.");
      message("Dołączam do pokoju…");
      try { await joinRoom(code,name); } catch(e) { message(e.message || "Nie udało się dołączyć."); }
    };
  };
})();
