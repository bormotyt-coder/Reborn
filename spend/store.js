// ═══════════════════════════════════════════════════════════════
// Storage. Signed out: this device only (localStorage).
// Signed in: Supabase, same project and login as reBorn.
// ═══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const URL_ = 'https://dudphzxmudnbqdkigwyt.supabase.co';
  const KEY_ = 'sb_publishable_zxzcP-635IxTb4riTdE7zw_Gk6nPxPH'; // public by design; RLS protects data

  const sb = window.supabase ? window.supabase.createClient(URL_, KEY_) : null;
  let user = null;

  const L_ENTRIES = 'spend_entries';
  const L_SETTINGS = 'spend_settings';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
      (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

  function check({ data, error }) {
    if (!error) return data;
    if (error.code === 'PGRST205' || error.code === '42P01') {
      throw new Error('The database is not set up yet. Run spend/setup.sql in the Supabase SQL Editor.');
    }
    throw new Error(error.message);
  }

  async function list() {
    if (!user) return read(L_ENTRIES, []);
    const all = [];
    for (let from = 0; ; from += 1000) {          // Supabase caps one reply at 1000 rows
      const page = check(await sb.from('spend_entries').select('*')
        .order('received_at', { ascending: false }).order('id').range(from, from + 999));
      all.push(...page);
      if (page.length < 1000) return all;
    }
  }

  async function add(entry) {
    const row = Object.assign({ id: uuid(), raw_text: null, edits: {}, received_at: new Date().toISOString() }, entry);
    if (!user) { write(L_ENTRIES, [row, ...read(L_ENTRIES, [])]); return; }
    check(await sb.from('spend_entries').insert(row));
  }

  async function update(id, patch) {
    if (!user) { write(L_ENTRIES, read(L_ENTRIES, []).map(e => e.id === id ? Object.assign(e, patch) : e)); return; }
    check(await sb.from('spend_entries').update(patch).eq('id', id));
  }

  async function remove(id) {
    if (!user) { write(L_ENTRIES, read(L_ENTRIES, []).filter(e => e.id !== id)); return; }
    check(await sb.from('spend_entries').delete().eq('id', id));
  }

  const DEFAULTS = { currency: 'AED', payday: 20, salary: null, savings: null, fixed: {}, rules: {} };

  async function saved() {
    if (!user) return read(L_SETTINGS, {});
    const row = check(await sb.from('spend_settings').select('data').maybeSingle());
    return row ? row.data : {};
  }
  async function getSettings() { return Object.assign({}, DEFAULTS, await saved()); }

  async function saveSettings(data) {
    if (!user) { write(L_SETTINGS, data); return; }
    check(await sb.from('spend_settings').upsert({ user_id: user.id, data }, { onConflict: 'user_id' }));
  }

  // Move anything entered while signed out into the account.
  async function uploadLocal() {
    if (!user) return 0;
    const rows = read(L_ENTRIES, []);
    if (rows.length) {
      check(await sb.from('spend_entries').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }));
      localStorage.removeItem(L_ENTRIES);
    }
    const local = read(L_SETTINGS, null);
    if (local) {
      const cloud = await saved();                 // the account's values win
      await saveSettings(Object.assign({}, local, cloud, { rules: Object.assign({}, local.rules, cloud.rules) }));
      localStorage.removeItem(L_SETTINGS);
    }
    return rows.length;
  }

  // New Shortcut key. Only its hash is stored, so it can be shown just once.
  async function newKey() {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const token_hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    check(await sb.from('spend_tokens').upsert(
      { user_id: user.id, token_hash, created_at: new Date().toISOString() }, { onConflict: 'user_id' }));
    return token;
  }

  // Sends an empty message: proves the key works without adding anything.
  async function testKey(token) {
    return check(await sb.rpc('ingest_sms', { p_token: token, p_body: '' }));
  }

  async function init(onAuthChange) {
    if (!sb) return;
    const { data } = await sb.auth.getSession();
    user = data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((_event, session) => {
      const next = session ? session.user : null;
      const changed = (next && next.id) !== (user && user.id);
      user = next;
      // Deferred: calling Supabase inside this callback can deadlock it.
      if (changed) setTimeout(onAuthChange, 0);
    });
  }

  window.SpendStore = {
    init, list, add, update, remove, getSettings, saveSettings, uploadLocal, newKey, testKey,
    signIn: async (email, password) => check(await sb.auth.signInWithPassword({ email, password })),
    signUp: async (email, password) => check(await sb.auth.signUp({ email, password })),
    signOut: async () => { await sb.auth.signOut({ scope: 'local' }); },
    get user() { return user; },
    get cloudAvailable() { return !!sb; },
    endpoint: `${URL_}/rest/v1/rpc/ingest_sms`,
    apiKey: KEY_,
  };
})();
