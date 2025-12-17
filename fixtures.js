async function generateFixtures() {
  const leagueUsername = localStorage.getItem("league");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client is not ready:', sb);
    return alert('Supabase client is not initialized. Check the console.');
  }

  const { data: league, error: leagueError } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  if (leagueError) {
    console.error('Error loading league in generateFixtures:', leagueError);
    return;
  }

  const { data: teams, error: teamsError } = await sb.from('teams').select('*').eq('league_id', league.id);
  if (teamsError) {
    console.error('Error loading teams in generateFixtures:', teamsError);
    return;
  }
  console.debug('generateFixtures', { leagueId: league.id, teamsCount: teams.length, teamsSample: teams.slice(0,3) });
  setFixturesDebug(`Generating fixtures for league ${league.id} with ${teams.length} teams...`);

  // Determine which field contains the team id (common names: id, team_id)
  const idKey = teams[0] && (('id' in teams[0]) ? 'id' : (('team_id' in teams[0]) ? 'team_id' : null));
  if (!idKey) {
    console.error('Could not determine team id field on team objects:', teams[0]);
    setFixturesDebug('Cannot determine team id field; aborting generation.');
    return false;
  }

  if (!teams || teams.length < 2) {
    console.warn('Not enough teams to generate fixtures.');
    return false;
  }

  // Allow generation when there are at least 10 teams; schedule matches so each team ends with exactly 38 matches
  if (teams.length < 10) {
    const msg = `Fixture generation requires at least 10 teams. Current teams: ${teams.length}.`;
    console.warn(msg);
    setFixturesDebug(msg);
    return false;
  }

  // Avoid duplicate generation: quick check
  const { data: existing } = await sb.from('fixtures').select('id').eq('league_id', league.id);
  if (existing && existing.length > 0) {
    setFixturesDebug('Fixtures already exist for this league; nothing to do.');
    return false; // nothing to do
  }

  // Try to acquire generation lock by setting league.status to 'generating' only if currently 'waiting'
  const { data: lockRes, error: lockErr } = await sb.from('leagues').update({ status: 'generating' }).eq('id', league.id).eq('status', 'waiting').select('id,status');
  if (lockErr) {
    console.error('Could not set league generating status:', lockErr);
    setFixturesDebug('Could not lock league for generation. Aborting.');
    return false;
  }
  if (!lockRes || lockRes.length === 0) {
    setFixturesDebug('League is not in waiting state or generation is already in progress. Aborting.');
    return false;
  }

  // Round-robin logic
  // Build a repeating round-robin until we can select exactly 38 matches per team.
  const neededPerTeam = 38;
  const teamIds = teams.map(t => t[idKey]);

  // Create repeated rounds (each round includes one match per unordered pair with alternating home/away)
  let generated = [];
  let pass = 0;
  // number of matches per team in one single-round pass is (teams.length - 1)
  const perPass = teams.length - 1;
  // number of passes needed minimally
  const minPasses = Math.ceil(neededPerTeam / perPass);

  while (pass < minPasses) {
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        // alternate home/away between passes to balance
        const home = (pass % 2 === 0) ? teamIds[i] : teamIds[j];
        const away = (pass % 2 === 0) ? teamIds[j] : teamIds[i];
        // safety: skip any accidental self-match (shouldn't happen because j>i)
        if (home === away) continue;
        generated.push({ league_id: league.id, home_team: home, away_team: away, status: 'pending' });
      }
    }
    pass++;
  }

  // Deterministic pairing: repeatedly pair two teams with the largest remaining need until all teams reach neededPerTeam
  const selected = [];
  const counts = {};
  teamIds.forEach(id => counts[id] = 0);

  // A simple deterministic pairing strategy guarantees exact totals: pick two teams with highest deficits and add a match between them
  let needs = teamIds.map(id => ({ id, need: neededPerTeam }));
  let round = 0;
  const maxRounds = 100000;
  while (needs.some(n => n.need > 0) && round < maxRounds) {
    // sort descending by need
    needs.sort((a,b) => b.need - a.need);
    const a = needs.find(n => n.need > 0);
    const b = needs.find(n => n.need > 0 && n.id !== a.id);
    if (!a || !b) break; // nothing to pair
    // alternate home/away for variety
    const home = (round % 2 === 0) ? a.id : b.id;
    const away = (round % 2 === 0) ? b.id : a.id;
    selected.push({ league_id: league.id, home_team: home, away_team: away, status: 'pending' });
    counts[home]++;
    counts[away]++;
    a.need--; b.need--; round++;
  }

  // If we stopped early and some teams still need matches, try pair remaining with any other need>0 teams (fallback)
  if (needs.some(n => n.need > 0)) {
    const deficits = needs.filter(n => n.need > 0);
    let fallbackSafety = 0;
    while (deficits.some(n => n.need > 0) && fallbackSafety < 100000) {
      const x = deficits.find(n => n.need > 0);
      const y = deficits.find(n => n.need > 0 && n.id !== x.id);
      if (!x || !y) break;
      const home = (fallbackSafety % 2 === 0) ? x.id : y.id;
      const away = (fallbackSafety % 2 === 0) ? y.id : x.id;
      selected.push({ league_id: league.id, home_team: home, away_team: away, status: 'pending' });
      counts[home]++; counts[away]++;
      x.need--; y.need--; fallbackSafety++;
    }
  }

  // final sanity: ensure we created the expected number of matches
  const expectedMatches = (teamIds.length * neededPerTeam) / 2;
  console.debug('Planned selected matches', { selectedCount: selected.length, expectedMatches });
  if (selected.length !== expectedMatches) {
    console.warn('Selected match count differs from expected; continuing but will verify after insert', selected.length, expectedMatches);
  }

  // For debugging: show counts distribution before attempting DB insert
  console.debug('Planned match counts sample', { countsSample: Object.entries(counts).slice(0,6) });

  // Re-check to ensure no fixtures were created during planning
  const { data: preExisting, error: preExistingErr } = await sb.from('fixtures').select('id').eq('league_id', league.id).limit(1);
  if (preExistingErr) {
    console.error('Could not verify fixtures state before insert', preExistingErr);
    // revert lock to waiting
    await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
    setFixturesDebug('Could not verify fixtures state before insert. Aborting and reverting league status.');
    return false;
  }
  if (preExisting && preExisting.length > 0) {
    // Somebody created fixtures concurrently; make league active and abort
    await sb.from('leagues').update({ status: 'active' }).eq('id', league.id);
    setFixturesDebug('Fixtures were created by another process; aborting.');
    return false;
  }

  // Batch insert selected fixtures within a try/catch so we can revert the league status on failure
  try {
    const { data: insData, error: insErr } = await sb.from('fixtures').insert(selected);
    if (insErr) {
      console.error('Error inserting fixtures batch', insErr, selected.length);
      const errInfo = {
        message: insErr.message || null,
        status: insErr.status || insErr.statusCode || null,
        code: insErr.code || null,
        details: insErr.details || insErr.hint || null,
        raw: insErr
      };
      // revert lock to waiting
      await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
      setFixturesDebug(`Error inserting fixtures batch: ${JSON.stringify(errInfo)}\nCount: ${selected.length}`);
      return false;
    }
    console.debug('Inserted fixtures count', insData && insData.length);

    // Verify inserted fixtures: no self-matches and each team has exactly 38 matches
    const { data: allFixtures, error: allErr } = await sb.from('fixtures').select('home_team,away_team').eq('league_id', league.id);
    if (allErr || !allFixtures) {
      console.error('Could not fetch fixtures for verification', allErr);
      // revert: delete inserted and reset league status
      await sb.from('fixtures').delete().eq('league_id', league.id);
      await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
      setFixturesDebug('Inserted fixtures, but verification failed (could not fetch fixtures). Fixtures removed and league reset.');
      return false;
    }

    // check for self-matches
    const selfMatches = allFixtures.filter(f => f.home_team === f.away_team);
    if (selfMatches.length > 0) {
      console.error('Self-match detected', selfMatches.length);
      // roll back inserts and reset league status
      await sb.from('fixtures').delete().eq('league_id', league.id);
      await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
      setFixturesDebug(`Verification failed: ${selfMatches.length} self-matches detected. Fixtures removed and league reset.`);
      return false;
    }

    // count matches per team
    const counts = {};
    teamIds.forEach(id => counts[id] = 0);
    allFixtures.forEach(f => {
      if (typeof f.home_team !== 'undefined') counts[f.home_team] = (counts[f.home_team] || 0) + 1;
      if (typeof f.away_team !== 'undefined') counts[f.away_team] = (counts[f.away_team] || 0) + 1;
    });

    const mismatches = teamIds.filter(id => counts[id] !== 38).map(id => ({ id, count: counts[id] || 0 }));
    if (mismatches.length > 0) {
      // Map IDs to names for debugging
      const idToName = {};
      teams.forEach(t => { idToName[t[idKey]] = t.team_name || t.username || t.id; });
      const detailed = mismatches.map(m => ({ id: m.id, team: idToName[m.id] || m.id, count: m.count }));
      console.error('Match counts mismatch', detailed);
      setFixturesDebug(`Verification found mismatches: ${JSON.stringify(detailed)}. Attempting automated repair...`);

      // Attempt automated repair by inserting filler matches between teams with deficits
      const deficits = teamIds.map(id => ({ id, need: 38 - (counts[id] || 0) })).filter(d => d.need > 0);
      deficits.sort((a,b) => b.need - a.need);

      const filler = [];
      let repairSafety = 0;
      while (deficits.some(d => d.need > 0) && repairSafety < 500) {
        // pick two teams with need > 0
        const aIdx = deficits.findIndex(d => d.need > 0);
        const bIdx = deficits.findIndex((d, i) => d.need > 0 && i !== aIdx);
        if (aIdx === -1 || bIdx === -1) break;
        const a = deficits[aIdx];
        const b = deficits[bIdx];
        // avoid self-match
        if (a.id === b.id) break;
        // alternate home/away for variety
        const home = (repairSafety % 2 === 0) ? a.id : b.id;
        const away = (repairSafety % 2 === 0) ? b.id : a.id;
        filler.push({ league_id: league.id, home_team: home, away_team: away, status: 'pending' });
        a.need--; b.need--;
        deficits.sort((x,y) => y.need - x.need);
        repairSafety++;
      }

      if (filler.length > 0) {
        try {
          const { data: addData, error: addErr } = await sb.from('fixtures').insert(filler);
          if (addErr) {
            console.error('Repair insert failed', addErr);
          } else {
            console.debug('Inserted repair filler matches', addData && addData.length);
          }
        } catch (e) { console.warn('Repair insert error', e); }

        // Re-fetch fixtures and recompute counts
        const { data: newAll, error: newErr } = await sb.from('fixtures').select('home_team,away_team').eq('league_id', league.id);
        if (!newErr && newAll) {
          const newCounts = {};
          teamIds.forEach(id => newCounts[id] = 0);
          newAll.forEach(f => { if (typeof f.home_team !== 'undefined') newCounts[f.home_team] = (newCounts[f.home_team] || 0) + 1; if (typeof f.away_team !== 'undefined') newCounts[f.away_team] = (newCounts[f.away_team] || 0) + 1; });
          const newMism = teamIds.filter(id => newCounts[id] !== 38).map(id => ({ id, count: newCounts[id] || 0 }));
          if (newMism.length === 0) {
            // success: mark league active
            await sb.from('leagues').update({ status: 'active' }).eq('id', league.id);
            setFixturesDebug('Automated repair succeeded; fixtures fixed and league set active.');
            return true;
          } else {
            const newDetailed = newMism.map(m => ({ id: m.id, team: idToName[m.id] || m.id, count: m.count }));
            console.warn('Repair did not fully fix mismatches', newDetailed);
          }
        }
      }

      // If repair didn't fix it, roll back as before
      await sb.from('fixtures').delete().eq('league_id', league.id);
      await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
      setFixturesDebug(`Verification failed: not all teams reached 38 matches. Details: ${JSON.stringify(detailed)}. Fixtures removed and league reset.`);
      return false;
    }

    // Passed verification: mark league active
    await sb.from('leagues').update({ status: 'active' }).eq('id', league.id);
  } catch (e) {
    console.error('Generation failed', e);
    // attempt best-effort rollback
    try { await sb.from('fixtures').delete().eq('league_id', league.id); } catch (e2) { console.warn('Rollback delete failed', e2); }
    try { await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id); } catch (e2) { console.warn('Rollback status reset failed', e2); }
    setFixturesDebug('Generation failed; attempted rollback and reset of league status. See console.');
    return false;
  }
  // Refresh fixtures view immediately
  try {
    if (typeof loadFixtures === 'function') await loadFixtures();
    setFixturesDebug(`Generated fixtures: ${new Date().toLocaleTimeString()}`);
  } catch (e) {
    console.warn('loadFixtures failed after generation', e);
    setFixturesDebug(`Generated fixtures, but load failed: ${e.message || e}`);
  }
  return true;
}
// Helper to safely write to the fixtures debug panel without declaring globals
function setFixturesDebug(msg) {
  try {
    const el = document.getElementById('fixturesDebug');
    if (el) el.textContent = msg;
  } catch (e) {
    console.warn('setFixturesDebug error', e);
  }
}

// Dry-run preview: compute planned matches and counts for a league without inserting. Useful for debugging.
window.generateFixturesPreview = async function() {
  const leagueUsername = localStorage.getItem('league');
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') throw new Error('Supabase client not ready');
  const { data: league } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  const { data: teams } = await sb.from('teams').select('*').eq('league_id', league.id);
  if (!teams || teams.length === 0) return { ok: false, reason: 'no teams' };
  const idKey = teams[0] && (('id' in teams[0]) ? 'id' : (('team_id' in teams[0]) ? 'team_id' : null));
  if (!idKey) return { ok: false, reason: 'no id key' };

  const neededPerTeam = 38;
  const teamIds = teams.map(t => t[idKey]);
  const counts = {};
  teamIds.forEach(id => counts[id] = 0);
  const selected = [];

  let needs = teamIds.map(id => ({ id, need: neededPerTeam }));
  let round = 0;
  while (needs.some(n => n.need > 0) && round < 100000) {
    needs.sort((a,b) => b.need - a.need);
    const a = needs.find(n => n.need > 0);
    const b = needs.find(n => n.need > 0 && n.id !== a.id);
    if (!a || !b) break;
    const home = (round % 2 === 0) ? a.id : b.id;
    const away = (round % 2 === 0) ? b.id : a.id;
    selected.push({ home, away });
    counts[home]++;
    counts[away]++;
    a.need--; b.need--; round++;
  }

  const expectedMatches = (teamIds.length * neededPerTeam) / 2;
  const mismatches = teamIds.filter(id => counts[id] !== neededPerTeam).map(id => ({ id, count: counts[id] }));
  return { ok: mismatches.length === 0, selectedCount: selected.length, expectedMatches, mismatches, counts, sampleTeams: teams.slice(0,6) };
};
async function loadFixtures() {
  const leagueUsername = localStorage.getItem("league");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client not ready in loadFixtures:', sb);
    return;
  }

  const { data: league, error: leagueError } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  if (leagueError) {
    console.error('Error loading league in loadFixtures:', leagueError);
    return;
  }

  console.debug('loadFixtures: league id', league.id);
  // Write a shallow status to debug panel (if present)
  setFixturesDebug(`Loading fixtures for league ${league.id}...`);

  const { data: fixtures, error: fixturesError } = await sb.from('fixtures').select(`
      id,
      status,
      home_team:teams!fixtures_home_team_fkey(id,team_name),
      away_team:teams!fixtures_away_team_fkey(id,team_name)
    `).eq('league_id', league.id);
  if (fixturesError) {
    console.error('Error loading fixtures:', fixturesError);
    return;
  }
  // Ensure deterministic order
  fixtures.sort((a, b) => (a.id || 0) - (b.id || 0));
  if (fixturesError) {
    console.error('Error loading fixtures:', fixturesError);
    return;
  }

  // If a non-owner local user is set, only show fixtures involving their team
  const username = localStorage.getItem('username');
  let userTeamId = null;
  let userTeamFound = false;
  if (username && league && league.owner_username && username.trim().toLowerCase() !== league.owner_username.trim().toLowerCase()) {
    try {
      const { data: team } = await sb.from('teams').select('*').eq('league_id', league.id).eq('username', username).single();
      if (team && team.id) { userTeamId = team.id; userTeamFound = true; }
    } catch (e) { console.warn('Could not fetch user team for filtering fixtures', e); }
    if (!userTeamFound) {
      setFixturesDebug('No team found for local user. You will not see fixtures until you join a team.');
    }
  }

  const list = document.getElementById("fixturesList");
  list.innerHTML = "";
  if (!fixtures || fixtures.length === 0) {
    const msg = document.createElement('div');
    msg.textContent = 'No fixtures yet.';
    msg.style.color = '#666';
    list.appendChild(msg);
    setFixturesDebug('No fixtures found.');
    return;
  }

  // Assign leg numbers per unordered pair so repeated meetings are labeled
  const pairCounts = {};
  const fixturesWithLeg = fixtures.map(f => {
    const homeId = (f.home_team && f.home_team.id) ? f.home_team.id : f.home_team;
    const awayId = (f.away_team && f.away_team.id) ? f.away_team.id : f.away_team;
    const minId = Math.min(homeId, awayId);
    const maxId = Math.max(homeId, awayId);
    const key = `${minId}-${maxId}`;
    pairCounts[key] = (pairCounts[key] || 0) + 1;
    return Object.assign({}, f, { leg: pairCounts[key], homeId, awayId });
  });

  // Apply filtering for non-owner users if userTeamId is set
  let toRender = fixturesWithLeg;
  if (username && league && league.owner_username && username.trim().toLowerCase() !== league.owner_username.trim().toLowerCase()) {
    if (!userTeamFound) {
      toRender = [];
    } else {
      toRender = fixturesWithLeg.filter(f => (f.homeId === userTeamId) || (f.awayId === userTeamId));
      setFixturesDebug(`Showing ${toRender.length} fixtures for your team.`);
    }
  }

  // Render with DOM APIs and include leg in display and openResultModal
  toRender.forEach(f => {
    const div = document.createElement('div');
    div.className = 'fixture';
    const dateText = f.date ? f.date : 'TBD';
    const disabled = f.status !== 'pending';
    const homeName = (f.home_team && f.home_team.team_name) ? f.home_team.team_name : (f.home_team || 'Team');
    const awayName = (f.away_team && f.away_team.team_name) ? f.away_team.team_name : (f.away_team || 'Team');

    // Highlight fixture if it involves the local user's team
    if (userTeamId && (f.homeId === userTeamId || f.awayId === userTeamId)) {
      div.classList.add('my-team');
    }

    const wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.justifyContent = 'space-between';
    wrapper.style.alignItems = 'center';
    wrapper.style.gap = '1rem';

    const left = document.createElement('span');
    left.textContent = `${dateText} — ${homeName} vs ${awayName} (Leg ${f.leg})`;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    if (disabled) checkbox.disabled = true;
    checkbox.addEventListener('click', () => openResultModal(f.id, homeName, awayName, f.leg));

    wrapper.appendChild(left);
    wrapper.appendChild(checkbox);
    div.appendChild(wrapper);
    list.appendChild(div);
  });
  setFixturesDebug(`Loaded ${fixtures.length} fixtures.`);

  // Filter fixtures shown to non-owner local users: only show fixtures involving their team
  try {
    const username = localStorage.getItem('username');
    if (username && league && league.owner_username && username.trim().toLowerCase() !== league.owner_username.trim().toLowerCase()) {
      // not the owner: find user's team
      const { data: team } = await window.supabaseClient.from('teams').select('*').eq('league_id', league.id).eq('username', username).single();
      if (team && team.id) {
        // filter DOM to only show matches involving this team
        const items = Array.from(document.querySelectorAll('#fixturesList .fixture'));
        items.forEach(div => {
          const text = div.innerText || '';
          if (!text.includes(team.team_name)) div.style.display = 'none';
        });
      }
    }
  } catch (e) { console.warn('Filtering fixtures for local user failed', e); }
}

// Setup realtime subscription if the client supports it
if (window.supabaseClient && typeof window.supabaseClient.channel === 'function') {
  window.supabaseClient
    .channel('fixtures-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'fixtures' }, loadFixtures)
    .subscribe();
} else {
  console.warn('Realtime channel API not available on supabase client.');
}

  let currentFixtureId = null;

function openResultModal(id, home, away, leg) {
  currentFixtureId = id;

  document.getElementById("homeTeam").innerText = home;
  document.getElementById("awayTeam").innerText = away;
  document.getElementById("fixtureTitle").innerText = leg ? `${home} vs ${away} (Leg ${leg})` : `${home} vs ${away}`;

  document.getElementById("homeScore").value = "";
  document.getElementById("awayScore").value = "";

  document.getElementById("resultModal").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("resultModal").classList.add("hidden");
}

async function submitResult() {
  const homeScore = parseInt(document.getElementById("homeScore").value);
  const awayScore = parseInt(document.getElementById("awayScore").value);

  if (isNaN(homeScore) || isNaN(awayScore)) {
    alert("Enter valid scores");
    return;
  }

  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client not ready in submitResult:', sb);
    return alert('Supabase client not initialized.');
  }

  // Save confirmation
  await sb.from('result_confirmations').insert([
    { fixture_id: currentFixtureId, home_score: homeScore, away_score: awayScore }
  ]);

  // Check confirmations
  const { data: confirmations } = await sb.from('result_confirmations').select('*').eq('fixture_id', currentFixtureId);

  if (confirmations.length < 2) {
    alert("Waiting for the other team to confirm");
    closeModal();
    return;
  }

  const [a, b] = confirmations;

  if (a.home_score === b.home_score && a.away_score === b.away_score) {
    await confirmResult(a.home_score, a.away_score);
  } else {
    await sb.from('result_confirmations').delete().eq('fixture_id', currentFixtureId);

    alert("Results did not match. Rejected.");
  }

  closeModal();
}

async function confirmResult(homeScore, awayScore) {
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client not ready in confirmResult:', sb);
    return alert('Supabase client not initialized.');
  }

  const { data: fixture } = await sb.from('fixtures').select('*').eq('id', currentFixtureId).single();

  // Update fixture
  await sb.from('fixtures').update({
    home_score: homeScore,
    away_score: awayScore,
    status: "confirmed"
  }).eq("id", currentFixtureId);

  // Fetch teams
  const { data: home } = await sb.from('teams').select('*').eq('id', fixture.home_team).single();
  const { data: away } = await sb.from('teams').select('*').eq('id', fixture.away_team).single();

  // Calculate stats
  let homePoints = 0, awayPoints = 0;
  if (homeScore > awayScore) homePoints = 3;
  else if (homeScore < awayScore) awayPoints = 3;
  else homePoints = awayPoints = 1;

  // Update teams
  await sb.from('teams').update({
    played: home.played + 1,
    wins: home.wins + (homePoints === 3 ? 1 : 0),
    draws: home.draws + (homePoints === 1 ? 1 : 0),
    losses: home.losses + (homePoints === 0 ? 1 : 0),
    goals_for: home.goals_for + homeScore,
    goals_against: home.goals_against + awayScore,
    points: home.points + homePoints
  }).eq("id", home.id);
  await sb.from('teams').update({
    played: away.played + 1,
    wins: away.wins + (awayPoints === 3 ? 1 : 0),
    draws: away.draws + (awayPoints === 1 ? 1 : 0),
    losses: away.losses + (awayPoints === 0 ? 1 : 0),
    goals_for: away.goals_for + awayScore,
    goals_against: away.goals_against + homeScore,
    points: away.points + awayPoints
  }).eq("id", away.id);

  alert("Result confirmed!");
  try {
    // After confirming a result, check whether the league is finished
    if (fixture && fixture.league_id) await checkLeagueFinished(fixture.league_id);
  } catch (e) {
    console.warn('checkLeagueFinished failed', e);
  }
}

// Owner generate button is handled under `league.html` as `#doneBtn` so it is only shown below the table for the owner.

async function checkLeagueFinished(leagueId) {
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') return;

  try {
    // If no leagueId provided, try to resolve from localStorage -> leagues table
    if (!leagueId) {
      const leagueUsername = localStorage.getItem('league');
      if (!leagueUsername) {
        console.warn('checkLeagueFinished: no league id or league username available');
        return;
      }
      const { data: league, error: leagueErr } = await sb.from('leagues').select('id').eq('league_username', leagueUsername).single();
      if (leagueErr || !league) {
        console.warn('checkLeagueFinished: could not resolve league id', leagueErr);
        return;
      }
      leagueId = league.id;
    }

    const { data: fixtures, error: fixturesErr } = await sb.from('fixtures').select('status').eq('league_id', leagueId);
    if (fixturesErr) {
      console.error('checkLeagueFinished: error fetching fixtures', fixturesErr);
      return;
    }
    if (!fixtures || !Array.isArray(fixtures)) {
      console.warn('checkLeagueFinished: no fixtures returned or invalid data', fixtures);
      return;
    }

    const allDone = fixtures.every(f => f && f.status === "confirmed");
    if (allDone) {
      await sb.from('leagues').update({ status: 'finished' }).eq('id', leagueId);
      alert("League completed!");
    }
  } catch (e) {
    console.error('checkLeagueFinished failed', e);
  }
}
async function restartLeague() {
  if (!confirm("Are you sure you want to restart the league?")) return;

  const leagueUsername = localStorage.getItem("league");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client not ready in restartLeague:', sb);
    return alert('Supabase client not initialized.');
  }

  const { data: league, error: leagueError } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  if (leagueError) {
    console.error('Error fetching league in restartLeague:', leagueError);
    return alert('Failed to fetch league.');
  }

  // Reset teams
  await sb.from('teams').update({ played: 0, wins: 0, draws: 0, losses: 0, goals_for: 0, goals_against: 0, points: 0 }).eq('league_id', league.id);

  // Delete fixtures & confirmations
  await sb.from('fixtures').delete().eq('league_id', league.id);
  await sb.from('result_confirmations').delete();

  // Reset league
  await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);

  alert("League restarted");
  location.reload();
}
async function continueLeague() {
  const leagueUsername = localStorage.getItem("league");
  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') return alert('Supabase client not initialized.');

  const { data: league, error: leagueError } = await sb.from('leagues').select('*').eq('league_username', leagueUsername).single();
  if (leagueError) {
    console.error('Error fetching league in continueLeague:', leagueError);
    return alert('Failed to fetch league.');
  }

  await sb.from('leagues').update({ status: 'waiting' }).eq('id', league.id);
  await sb.from('fixtures').delete().eq('league_id', league.id);
  await sb.from('result_confirmations').delete();

  alert("New season ready. Generate fixtures to start.");
  location.reload();
}
// Note: username is managed by login/join flows; avoid setting undefined variables here.

