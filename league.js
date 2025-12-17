async function loadTable() {
  const leagueUsername = localStorage.getItem("league");
  if (!leagueUsername) return alert("No league selected");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client is not ready:', sb);
    return alert('Supabase client is not initialized. Check the console.');
  }

  // Get league
  const { data: league, error: leagueError } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  if (leagueError) {
    console.error('Error loading league:', leagueError);
    return alert('Failed to load league. See console for details.');
  }

  // Get teams sorted by points
  const { data: teams, error: teamsError } = await sb.from('teams').select('*').eq('league_id', league.id).order('points', { ascending: false }).order('goals_for', { ascending: false });
  if (teamsError) {
    console.error('Error loading teams:', teamsError);
    return alert('Failed to load teams. See console for details.');
  }

  teams.sort((a, b) => {
  const gdA = a.goals_for - a.goals_against;
  const gdB = b.goals_for - b.goals_against;

  if (b.points !== a.points) return b.points - a.points;
  if (gdB !== gdA) return gdB - gdA;
  return b.goals_for - a.goals_for;
});

  // Determine local user's team (if set) so we can highlight it with .my-team styles
  const username = localStorage.getItem('username');
  let userTeamId = null;
  if (username) {
    const found = teams.find(t => t.username && t.username.trim().toLowerCase() === username.trim().toLowerCase());
    if (found) userTeamId = found.id;
  }

  // Debug: teams count and sample to help diagnose empty table issues
  console.debug('loadTable: teams count', teams ? teams.length : 0, 'sample', teams ? teams.slice(0,3) : null);

  const tbody = document.getElementById("tableBody");
  tbody.innerHTML = "";

  // If no teams, show a friendly placeholder and ensure owner controls are hidden
  if (!teams || teams.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#888;padding:20px">No teams yet. Share your league code so people can join.</td></tr>`;
    const teamCountEl = document.getElementById('teamCount');
    if (teamCountEl) teamCountEl.textContent = 'Teams: 0';
    const doneBtn = document.getElementById('doneBtn'); if (doneBtn) doneBtn.style.display = 'none';
    const ownerHint = document.getElementById('ownerHint'); if (ownerHint) ownerHint.style.display = '';
    return;
  }

  teams.forEach((team, index) => {
    const gd = team.goals_for - team.goals_against;

    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${index + 1}</td>
      <td class="team-col">
        <div class="team">
          ${team.logo_url ? `<img src="${team.logo_url}">` : `<div class="avatar-initial">${(((team.username||team.team_name)||'').charAt ? (team.username||team.team_name).charAt(0).toUpperCase() : '')}</div>`}
          <span>${team.team_name}</span>
        </div>
      </td>
      <td>${team.played}</td>
      <td>${team.wins}</td>
      <td>${team.draws}</td>
      <td>${team.losses}</td>
      <td>${gd}</td>
      <td><strong>${team.points}</strong></td>
    `;
    // Highlight this row if it belongs to the local user's team
    if (userTeamId && team.id === userTeamId) row.classList.add('my-team');
    tbody.appendChild(row);
  });

  // Update team count UI
  const teamCountEl = document.getElementById('teamCount');
  if (teamCountEl) teamCountEl.textContent = `Teams: ${teams.length}`;

  // Re-evaluate owner controls now that teams are loaded
  if (typeof checkOwnerControls === 'function') checkOwnerControls();
}

loadTable();
// Setup realtime subscription if the client supports it
const _sb = window.supabaseClient;
if (_sb && typeof _sb.channel === 'function') {
  _sb
    .channel('teams-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, () => loadTable())
    .subscribe();
} else {
  console.warn('Realtime channel API is not available on supabase client.');
  // Fallback: poll for updates periodically so owner controls and team counts update
  setInterval(() => {
    try { loadTable(); } catch (e) { /* ignore */ }
  }, 10000); // every 10s
}
function showTable() {
  document.getElementById("tableSection").style.display = "block";
  document.getElementById("fixturesSection").style.display = "none";
  // Restore main table container and its controls
  const mainTable = document.getElementById('mainTableContainer');
  if (mainTable) mainTable.style.display = 'block';
  const leagueTable = document.querySelector('.league-table');
  if (leagueTable) leagueTable.style.display = '';
  const doneBtn = document.getElementById('doneBtn'); if (doneBtn) doneBtn.style.display = 'inline-block';
  const ownerHint = document.getElementById('ownerHint'); if (ownerHint) ownerHint.style.display = '';
  const teamCount = document.getElementById('teamCount'); if (teamCount) teamCount.style.display = '';
  const localSignIn = document.getElementById('localSignIn'); if (localSignIn) localSignIn.style.display = '';
}

function showFixtures() {
  document.getElementById("tableSection").style.display = "none";
  document.getElementById("fixturesSection").style.display = "block";
  // Hide table container and related controls so only fixtures are shown
  const mainTable = document.getElementById('mainTableContainer');
  if (mainTable) mainTable.style.display = 'none';
  const leagueTable = document.querySelector('.league-table');
  if (leagueTable) leagueTable.style.display = 'none';
  const doneBtn = document.getElementById('doneBtn'); if (doneBtn) doneBtn.style.display = 'none';
  const ownerHint = document.getElementById('ownerHint'); if (ownerHint) ownerHint.style.display = 'none';
  const teamCount = document.getElementById('teamCount'); if (teamCount) teamCount.style.display = 'none';
  const localSignIn = document.getElementById('localSignIn'); if (localSignIn) localSignIn.style.display = 'none';
  loadFixtures();
}

async function checkOwnerControls() {
  const leagueUsername = localStorage.getItem("league");
  const username = localStorage.getItem("username");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') return;

  const { data: league } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();

  if (league.status === "finished" && league.owner_username === username) {
    document.getElementById("restartBtn").style.display = "inline-block";
    document.getElementById("continueBtn").style.display = "inline-block";
  }

  // Show 'Done' (generate fixtures) button to the owner only when league is waiting
  const doneBtn = document.getElementById('doneBtn');
  if (doneBtn) {
    // Count teams in the league (uses head:true + count:'exact' to avoid returning rows)
    let teamCount = 0;
    try {
      const cntRes = await sb.from('teams').select('id', { head: true, count: 'exact' }).eq('league_id', league.id);
      if (cntRes && typeof cntRes.count === 'number') teamCount = cntRes.count;
    } catch (err) {
      console.warn('Could not fetch team count for owner controls:', err);
    }

    // Show the Done button only to the owner, when league is waiting and at least 8 teams joined
      if (league.status === 'waiting' && league.owner_username === username && teamCount >= 10) {
        doneBtn.style.display = 'inline-block';
    } else {
      doneBtn.style.display = 'none';
    }
  }
}

checkOwnerControls();

// Wire the Done button and local sign-in controls
function wireDomActions() {
  const doneBtn = document.getElementById('doneBtn');
  if (doneBtn) {
    doneBtn.addEventListener('click', async () => {
      if (!confirm('Generate fixtures now? This will create all match fixtures for the league.')) return;
      doneBtn.disabled = true;
      const prevText = doneBtn.textContent;
      doneBtn.textContent = 'Generating…';

      try {
        if (typeof generateFixtures !== 'function') throw new Error('generateFixtures() not available');
        const created = await generateFixtures();
        if (created === false) {
          alert('Fixtures already exist for this league; nothing to do.');
        } else {
          alert('Fixtures generated.');
        }
        if (typeof loadTable === 'function') loadTable();
        if (typeof loadFixtures === 'function') loadFixtures();
        if (typeof checkOwnerControls === 'function') checkOwnerControls();
        doneBtn.style.display = 'none';
      } catch (err) {
        console.error('Error generating fixtures:', err);
        alert('Failed to generate fixtures. See console for details.');
      } finally {
        doneBtn.disabled = false;
        doneBtn.textContent = prevText;
      }
    });
  }

  // Local sign-in controls (allow setting localStorage.username from UI)
  const localInput = document.getElementById('localUsername');
  const setLocalBtn = document.getElementById('setLocalUsernameBtn');
  const clearLocalBtn = document.getElementById('clearLocalUsernameBtn');
  if (localInput) localInput.value = localStorage.getItem('username') || '';
  if (setLocalBtn) setLocalBtn.addEventListener('click', async () => {
    const v = (localInput && localInput.value) ? localInput.value.trim() : '';
    if (!v) return alert('Enter a username');
    localStorage.setItem('username', v);
    try { if (typeof checkOwnerControls === 'function') await checkOwnerControls(); } catch (e) { console.warn(e); }
    try { if (typeof loadTable === 'function') await loadTable(); } catch (e) { console.warn(e); }    try { if (typeof loadFixtures === 'function') await loadFixtures(); } catch (e) { /* ignore */ }    alert('Local user set to "' + v + '"');
  });
  if (clearLocalBtn) clearLocalBtn.addEventListener('click', async () => {
    localStorage.removeItem('username');
    if (localInput) localInput.value = '';
    try { if (typeof checkOwnerControls === 'function') await checkOwnerControls(); } catch (e) { console.warn(e); }
    try { if (typeof loadTable === 'function') await loadTable(); } catch (e) { console.warn(e); }
    try { if (typeof loadFixtures === 'function') await loadFixtures(); } catch (e) { /* ignore */ }
    alert('Local user cleared');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wireDomActions);
} else {
  wireDomActions();
}
let deferredPrompt;
const installBtn = document.getElementById("installBtn");

window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredPrompt = e;
  if (installBtn) installBtn.hidden = false;
});

if (installBtn) {
  installBtn.addEventListener("click", async () => {
    installBtn.hidden = true;
    if (deferredPrompt) await deferredPrompt.prompt();
    deferredPrompt = null;
  });
}
if (window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true) {
  document.body.classList.add("installed");
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js")
    .then(() => console.log("PWA ready"))
    .catch(err => console.error("SW failed", err));
}
