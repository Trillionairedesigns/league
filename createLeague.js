async function createLeague() {
  const league = (document.getElementById('leagueName').value || '').trim();
  const user = (document.getElementById('username').value || '').trim();
  const debugBanner = document.getElementById('debugBanner');

  if (!league || !user) {
    alert('Please enter both a league username and your username.');
    return;
  }

  const sb = window.supabaseClient;
  if (!sb || typeof sb.from !== 'function') {
    console.error('Supabase client is not ready:', sb);
    if (debugBanner) { debugBanner.textContent = 'Supabase client is not initialized. Check console.'; debugBanner.style.display = 'block'; }
    alert('Supabase client is not initialized. Check the console for details.');
    return;
  }

  if (sb.__mock) {
    if (debugBanner) { debugBanner.textContent = 'Supabase client failed to load (mock detected). Check that the CDN script is reachable.'; debugBanner.style.display = 'block'; }
    alert('Supabase client failed to load. Check the console for network errors.');
    window.checkSupabaseClient && window.checkSupabaseClient();
    return;
  }

  try {
    const { data, error } = await sb.from('leagues').insert([{ league_username: league, owner_username: user }]);
    if (error) {
      console.error('Create league error:', error);
      if (debugBanner) { debugBanner.textContent = 'Create error: ' + (error.message || JSON.stringify(error)); debugBanner.style.display = 'block'; }
      alert(error.message || 'Failed to create league.');
      return;
    }

    alert('League created!');
    localStorage.setItem('league', league);
    // Save username locally so owner-only controls can be shown
    localStorage.setItem('username', user);
    location.href = '/league.html';
  } catch (err) {
    console.error('Unexpected error creating league:', err);
    if (debugBanner) { debugBanner.textContent = 'Unexpected error: ' + String(err); debugBanner.style.display = 'block'; }
    alert('Unexpected error. See console for details.');
  }
}

// Wire Test DB button
(function() {
  function wireTest() {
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireTest); else wireTest();
})();
