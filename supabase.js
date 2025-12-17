// js/supabase.js

// 1. Replace these placeholders with your actual Supabase project URL and anon key.
// You can find these in your Supabase project settings under "API" or "Project Settings".
const SUPABASE_URL = 'https://svzldhzuagqsbnxbnjxr.supabase.co'; 
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN2emxkaHp1YWdxc2JueGJuanhyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4MjUzMjEsImV4cCI6MjA4MTQwMTMyMX0.mq3HOkyF6JLzZtgU2z7twbsVO2pjv9eICNTQFNe43_g';

// 2. Initialize the Supabase client (non-module, safe for classic <script> usage)
//    This file will look for the global `window.supabase` (UMD build). If it's not
//    available, it will fallback to a small mock so the app won't crash during dev.

let supabaseClient = null;

if (window.supabase && typeof window.supabase.createClient === 'function') {
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  console.log('Supabase client initialized (UMD).');
} else {
  // Fallback mock client to avoid runtime errors when the real client isn't loaded
  console.warn('Supabase UMD not found; using mock client. For real DB access, include the UMD CDN script before js/supabase.js in your HTML.');
  supabaseClient = {
    __mock: true,
    from: () => ({
      select: async () => ({ data: null, error: null }),
      insert: async () => ({ data: null, error: null }),
      update: async () => ({ data: null, error: null }),
      delete: async () => ({ data: null, error: null }),
    }),
    auth: {
      signIn: async () => ({ data: null, error: null })
    }
  };
}

// Expose to other scripts that expect a global
window.supabaseClient = supabaseClient;

// Helper: quick sanity check function you can call from console
window.checkSupabaseClient = () => {
  if (window.supabaseClient && window.supabaseClient.from) {
    console.log('supabaseClient is ready (mock or real).');
  } else {
    console.warn('supabaseClient is not available.');
  }
};

// Debug helper: make a raw REST request using the anon key and log the full response.
// Usage (in browser console): window.debugSupabaseAuth()
window.debugSupabaseAuth = async function() {
  try {
    console.log('Debugging Supabase REST auth via direct fetch...');
    const url = `${SUPABASE_URL}/rest/v1/fixtures?select=id&limit=1`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
      }
    });
    let bodyText = '';
    try { bodyText = await res.text(); } catch (e) { bodyText = '<no body>'; }
    console.log('debugSupabaseAuth response', { status: res.status, ok: res.ok, statusText: res.statusText, body: bodyText });
    return { status: res.status, ok: res.ok, statusText: res.statusText, body: bodyText };
  } catch (e) {
    console.error('debugSupabaseAuth failed', e);
    throw e;
  }
};

// --- Optional: Mock Client (if you still need a fallback for local testing) ---
// If your existing js/supabase.js contained mock data, you can keep a structure 
// that checks if the client is initialized, but for real communication, the above is essential.

// Example of how the client will be used in other files (e.g., js/createLeague.js):
/*
import { supabaseClient } from './supabase.js';

async function createLeague(leagueName, username) {
  const { data, error } = await supabaseClient
    .from('leagues')
    .insert([{ name: leagueName, creator_username: username }])
    // ... rest of the logic
}
*/