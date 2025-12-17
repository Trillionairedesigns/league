async function joinLeague() {
  const leagueName = (document.getElementById('leagueName').value || '').trim();
  const username = (document.getElementById('username').value || '').trim();
  const teamName = (document.getElementById('teamName').value || '').trim();
  const debugBanner = document.getElementById('debugBanner');

  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client is not ready:', sb);
    alert('Supabase client is not initialized. Check the console for details.');
    return;
  }

  try {
    const { data: league, error: leagueError } = await sb
      .from('leagues')
      .select('*')
      .eq('league_username', leagueName)
      .single();

    if (leagueError) {
      console.error('Error fetching league:', leagueError);
      return alert('Error fetching league. See console for details.');
    }

    if (!league) return alert('League not found');
    if (league.status !== 'waiting') return alert('League has already started. You cannot join.');

    // If a team with this username already exists in the league, offer to sign the user into that existing team
    try {
      const { data: existing, error: existingErr } = await sb.from('teams').select('*').eq('league_id', league.id).ilike('username', username);
      if (existingErr) {
        console.warn('Could not check for existing team username:', existingErr);
      } else if (existing && existing.length > 0) {
        const existingTeam = existing[0];
        const useExisting = confirm(`A team named "${existingTeam.team_name}" already uses the username "${username}" in this league. Use this team and sign in? Press OK to sign in, or Cancel to create a new team with a different username.`);
        if (useExisting) {
          localStorage.setItem('league', leagueName);
          localStorage.setItem('username', username);
          location.href = '/league.html';
          return;
        }
        // else continue with creating a new team (user will need a different username)
      }
    } catch (e) {
      console.warn('Error while checking for existing team:', e);
    }

    // No upload: team avatar will be generated from the first letter of the team name
    let logoUrl = null;

    console.debug('Inserting team', { league_id: league.id, team_name: teamName, username, logo_url: logoUrl });
    const { data: insertedTeam, error: insertError } = await sb.from('teams').insert([{
      league_id: league.id,
      team_name: teamName,
      username,
      logo_url: logoUrl
    }]).select('*').single();

    if (insertError) {
      console.error('Error inserting team:', insertError);
      alert('Failed to join league. See console for details.');
      return;
    }
    console.debug('Team inserted', insertedTeam);

    localStorage.setItem('league', leagueName);
    // Remember the current user so owner checks and UI work
    localStorage.setItem('username', username);
    location.href = '/league.html';
  } catch (err) {
    console.error('Unexpected error in joinLeague:', err);
    alert('Unexpected error. See console for details.');
  }

}

// UI: preview avatar initial preferring username and falling back to team name
function wireJoinPreview() {
  const teamNameInput = document.getElementById('teamName');
  const usernameInput = document.getElementById('username');
  const preview = document.getElementById('logoPreview');
  const previewText = document.getElementById('logoPreviewText');
  const update = () => {
    const usernameVal = usernameInput ? (usernameInput.value || '') : '';
    const teamNameVal = teamNameInput ? (teamNameInput.value || '') : '';
    const source = usernameVal.trim() ? usernameVal.trim() : teamNameVal.trim();
    const initial = source ? source.charAt(0).toUpperCase() : '';
    if (preview) {
      preview.textContent = initial || '\u00A0';
      preview.style.display = initial ? 'flex' : 'none';
    }
    if (previewText) {
      previewText.style.display = initial ? 'inline' : 'none';
    }
  };
  if (teamNameInput) teamNameInput.addEventListener('input', update);
  if (usernameInput) usernameInput.addEventListener('input', update);
  update();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { wireJoinPreview(); wireJoinTest(); });
} else {
  wireJoinPreview(); wireJoinTest();
}

// Wire Test DB button for join page
function wireJoinTest() {
  const btn = document.getElementById('testDbBtn');
  const debugBanner = document.getElementById('debugBanner');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      if (typeof window.debugSupabaseAuth !== 'function') {
        if (debugBanner) { debugBanner.textContent = 'No debug helper available. Ensure js/supabase.js is loaded.'; debugBanner.style.display = 'block'; }
        alert('No debug helper available. Check console.');
        return;
      }
      const res = await window.debugSupabaseAuth();
      if (debugBanner) { debugBanner.textContent = JSON.stringify(res); debugBanner.style.display = 'block'; }
      alert('Tested DB. Check debug banner for result.');
    } catch (e) {
      console.error('Test DB failed', e);
      if (debugBanner) { debugBanner.textContent = 'Test failed: ' + String(e); debugBanner.style.display = 'block'; }
      alert('Test failed. See console.');
    }
  });
}
