// ═══════════════════════════════════════════════════════════════
// Spend: UI. All bank/user text is inserted as text nodes, never HTML:
// anyone can text your phone.
// ═══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const P = window.SpendParser;
  const S = window.SpendStore;
  const $ = (id) => document.getElementById(id);
  const CATS = Object.fromEntries(P.CATEGORIES);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  let rows = [];
  let settings = { budget: null, currency: '', rules: {} };
  let month = monthOf(today());
  let filter = null;
  let editing = null;

  // ── Dates (local time, not UTC) ────────────────────────────
  function localDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function today() { return localDate(new Date()); }
  function monthOf(date) { return date.slice(0, 7); }
  function shiftMonth(m, n) {
    const [y, mo] = m.split('-').map(Number);
    return localDate(new Date(y, mo - 1 + n, 1)).slice(0, 7);
  }
  function monthName(m) {
    const [y, mo] = m.split('-').map(Number);
    return `${MONTHS[mo - 1]} ${y}`;
  }
  function dayName(date) {
    if (date === today()) return 'Today';
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  // Noon keeps the chosen day stable across time zones.
  const atNoon = (date) => date === today() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString();

  // ── Money ──────────────────────────────────────────────────
  const compact = (n) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  function money(n, currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'code' }).format(n);
    } catch {
      return `${currency} ${n.toFixed(2)}`;
    }
  }
  const sum = (list) => list.reduce((a, t) => a + Math.round(t.amount * 1000), 0) / 1000;

  // ── Model: stored row → transaction ────────────────────────
  function model(row) {
    const p = row.raw_text ? P.parse(row.raw_text) : {};
    const e = row.edits || {};
    const t = {
      row, parsed: p,
      amount: e.amount ?? p.amount ?? null,
      currency: e.currency ?? p.currency ?? null,
      merchant: e.merchant ?? p.merchant ?? '',
      kind: e.kind ?? p.kind ?? 'expense',
      date: e.date ?? localDate(new Date(row.received_at)),
      note: e.note ?? '',
    };
    if (t.amount === null && (t.kind === 'expense' || t.kind === 'income')) t.kind = 'review';
    t.category = e.category ?? P.categorize(t.merchant, settings.rules, row.raw_text);
    if (!CATS[t.category]) t.category = 'other';
    return t;
  }

  function homeCurrency(all) {
    if (settings.currency) return settings.currency;
    const count = {};
    for (const t of all) if (t.currency && t.kind === 'expense') count[t.currency] = (count[t.currency] || 0) + 1;
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0] || 'USD';
  }

  function transactions() {
    const all = rows.map(model);
    const home = homeCurrency(all);
    for (const t of all) t.currency = t.currency || home;
    return { all, home };
  }

  // ── DOM helpers ────────────────────────────────────────────
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function txRow(t) {
    const li = el('li');
    const b = el('button', 'row');
    b.type = 'button';
    const left = el('span', 'row-main');
    const unnamed = t.kind === 'income' ? 'Money in'
      : t.kind === 'expense' ? CATS[t.category]
        : t.row.raw_text || CATS[t.category];
    left.append(
      el('span', 'row-title', t.merchant || unnamed),
      el('span', 'muted', t.kind === 'review' ? (t.parsed.reason || 'Add the amount')
        : t.kind === 'ignored' ? (t.parsed.reason || 'Ignored')
          : [t.kind === 'income' ? '' : CATS[t.category], t.note].filter(Boolean).join(' · ')));
    const right = el('span', 'row-amt' + (t.kind === 'income' ? ' in' : ''),
      t.amount === null ? '?' : (t.kind === 'income' ? '+' : '') + money(t.amount, t.currency));
    b.append(left, right);
    b.addEventListener('click', () => openEdit(t));
    li.append(b);
    return li;
  }

  // ── Render ─────────────────────────────────────────────────
  function render() {
    const { all, home } = transactions();
    const inMonth = all.filter(t => monthOf(t.date) === month);
    const spent = inMonth.filter(t => t.kind === 'expense');
    const mine = spent.filter(t => t.currency === home);
    const total = sum(mine);

    $('month-label').textContent = monthName(month);
    $('next').disabled = month >= monthOf(today());
    $('total').textContent = money(total, home);

    const budget = settings.budget;
    $('budget').hidden = !budget;
    if (budget) {
      const over = total > budget;
      $('meter-fill').style.width = `${Math.min(100, total / budget * 100)}%`;
      $('meter-fill').classList.toggle('over', over);
      $('budget-text').textContent = over
        ? `⚠ ${money(total - budget, home)} over your ${money(budget, home)} budget`
        : `${money(budget - total, home)} left of ${money(budget, home)}`;
    }

    const lines = [];
    const others = [...new Set(spent.filter(t => t.currency !== home).map(t => t.currency))];
    if (others.length) {
      lines.push('Also spent: ' + others.map(c => money(sum(spent.filter(t => t.currency === c)), c)).join(', '));
    }
    const income = inMonth.filter(t => t.kind === 'income' && t.currency === home);
    if (income.length) lines.push(`Money in: ${money(sum(income), home)}`);
    $('subtotals').textContent = lines.join(' · ');

    // Needs a look: every month, so nothing gets lost.
    const review = all.filter(t => t.kind === 'review');
    $('review-card').hidden = !review.length;
    $('review').replaceChildren(...review.map(txRow));

    // Categories (home currency)
    const byCat = P.CATEGORIES.map(([id, name]) => ({ id, name, value: sum(mine.filter(t => t.category === id)) }))
      .filter(c => c.value > 0).sort((a, b) => b.value - a.value);
    if (filter && !byCat.some(c => c.id === filter)) filter = null;
    $('cats-card').hidden = !byCat.length;
    $('cats').replaceChildren(...byCat.map(c => {
      const li = el('li');
      const b = el('button', 'bar');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(filter === c.id));
      const head = el('span', 'bar-head');
      head.append(el('span', '', c.name), el('span', '', money(c.value, home)));
      const fill = el('span', 'bar-fill');
      fill.style.width = `${c.value / byCat[0].value * 100}%`;
      b.title = `${c.name}: ${Math.round(c.value / total * 100)}% of spending`;
      b.append(head, fill);
      b.addEventListener('click', () => { filter = filter === c.id ? null : c.id; render(); });
      li.append(b);
      return li;
    }));

    // Six-month trend
    const months = [-5, -4, -3, -2, -1, 0].map(n => shiftMonth(month, n));
    const values = months.map(m => sum(all.filter(t => t.kind === 'expense' && t.currency === home && monthOf(t.date) === m)));
    const max = Math.max(...values);
    $('trend-card').hidden = values.filter(v => v > 0).length < 2;
    $('trend').replaceChildren(...months.map((m, i) => {
      const b = el('button', 'col' + (m === month ? ' current' : ''));
      b.type = 'button';
      b.title = `${monthName(m)}: ${money(values[i], home)}`;
      b.setAttribute('aria-label', b.title);
      const track = el('span', 'col-track');
      const fill = el('span', 'col-fill');
      fill.style.height = max ? `${values[i] / max * 100}%` : '0';
      track.append(fill);
      b.append(el('span', 'col-value', m === month ? compact(values[i]) : '\u00a0'), track,
        el('span', 'col-label', MONTHS[Number(m.slice(5)) - 1].slice(0, 3)));
      b.addEventListener('click', () => { month = m; render(); });
      return b;
    }));

    // Transactions by day
    $('clear-filter').hidden = !filter;
    $('clear-filter').textContent = filter ? `${CATS[filter]} ✕` : '';
    const shown = inMonth.filter(t => (t.kind === 'expense' || t.kind === 'income')
      && (!filter || (t.category === filter && t.kind === 'expense')));
    shown.sort((a, b) => b.date.localeCompare(a.date) || b.row.received_at.localeCompare(a.row.received_at));
    const days = new Map();
    for (const t of shown) days.set(t.date, [...(days.get(t.date) || []), t]);
    $('days').replaceChildren(...[...days].map(([date, list]) => {
      const box = el('div');
      const ul = el('ul', 'rows');
      ul.append(...list.map(txRow));
      box.append(el('h3', '', dayName(date)), ul);
      return box;
    }));
    if (!shown.length) {
      $('days').append(el('p', 'muted empty', 'Nothing here yet. Paste a bank text or add an expense.'));
    }

    const ignored = inMonth.filter(t => t.kind === 'ignored');
    $('ignored-card').hidden = !ignored.length;
    $('ignored-summary').textContent = `Ignored this month (${ignored.length})`;
    $('ignored').replaceChildren(...ignored.map(txRow));
  }

  // ── Loading and errors ─────────────────────────────────────
  let loading = 0;
  async function refresh() {
    const mine = ++loading;
    try {
      const [nextRows, nextSettings] = await Promise.all([S.list(), S.getSettings()]);
      if (mine !== loading) return;              // a newer refresh won
      rows = nextRows; settings = nextSettings;
      banner(S.user ? '' : 'Saved on this device only. Sign in under ⚙︎ to sync and get bank texts automatically.');
    } catch (e) {
      banner(`Could not load: ${e.message}`);
    }
    render();
  }
  function banner(text) { $('banner').textContent = text; $('banner').hidden = !text; }
  let toastTimer;
  function toast(text) {
    // Inside an open dialog, or the dialog would cover it.
    (document.querySelector('dialog[open]') || document.body).append($('toast'));
    $('toast').textContent = text;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2500);
  }

  function amountFrom(text, currency) {
    const clean = String(text).trim().replace(/\s/g, '');
    if (!/^\d[\d.,]*$/.test(clean)) return null;
    const n = P.toNumber(clean, currency);
    return n > 0 ? n : null;
  }

  // ── Add / edit ─────────────────────────────────────────────
  const form = $('edit-form');

  function openEdit(t) {
    editing = t;
    delete form.category.dataset.picked;
    const home = transactions().home;
    $('edit-title').textContent = t ? 'Edit' : 'Add expense';
    $('edit-raw').hidden = !(t && t.row.raw_text);
    $('edit-raw').textContent = t && t.row.raw_text ? t.row.raw_text : '';
    form.amount.value = t && t.amount !== null ? String(t.amount) : '';
    form.currency.value = t ? t.currency : home;
    form.merchant.value = t ? t.merchant : '';
    form.kind.value = t && t.kind !== 'review' ? t.kind : 'expense';
    form.date.value = t ? t.date : today();
    form.category.value = t ? t.category : 'other';
    form.note.value = t ? t.note : '';
    form.remember.checked = true;
    form.amount.required = form.kind.value !== 'ignored';
    $('edit-delete').hidden = !t;
    $('edit-err').textContent = '';
    updateRemember();
    $('edit-dlg').showModal();
  }

  // Only a category you picked yourself can become a rule.
  function categoryChanged() {
    const before = editing ? editing.category : P.categorize(form.merchant.value.trim(), settings.rules);
    return !!form.category.dataset.picked && form.category.value !== before;
  }

  function updateRemember() {
    const key = P.merchantKey(form.merchant.value);
    $('remember-row').hidden = !(key && categoryChanged());
    $('remember-text').textContent = `Always use this category for ${form.merchant.value.trim()}`;
  }

  form.merchant.addEventListener('input', () => {
    // Follow the merchant's usual category until you pick one.
    const pinned = form.category.dataset.picked || (editing && editing.row.edits && editing.row.edits.category);
    if (!pinned) form.category.value = P.categorize(form.merchant.value, settings.rules, editing && editing.row.raw_text);
    updateRemember();
  });
  form.category.addEventListener('change', () => { form.category.dataset.picked = '1'; updateRemember(); });
  form.kind.addEventListener('change', () => { form.amount.required = form.kind.value !== 'ignored'; });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const kind = form.kind.value;
    const currency = form.currency.value.trim().toUpperCase();
    const amount = amountFrom(form.amount.value, currency);
    if (amount === null && kind !== 'ignored') { $('edit-err').textContent = 'Enter an amount above zero.'; return; }
    if (!/^[A-Z]{3}$/.test(currency)) { $('edit-err').textContent = 'Currency is a 3-letter code, like USD.'; return; }

    const merchant = form.merchant.value.trim();
    const category = form.category.value;
    const date = form.date.value;
    const key = P.merchantKey(merchant);
    const changed = categoryChanged();
    const remember = key && changed && form.remember.checked;
    const rules = remember ? Object.assign({}, settings.rules, { [key]: category }) : settings.rules;

    // For bank texts keep only what differs from the parser, so parser
    // improvements still reach the untouched fields.
    const parsed = editing ? editing.parsed : {};
    const edits = Object.assign({}, editing ? editing.row.edits : {});
    const keep = (name, value, fallback) => { if (value === fallback || value === null) delete edits[name]; else edits[name] = value; };
    keep('amount', amount, parsed.amount);
    keep('currency', currency, parsed.currency);
    keep('merchant', merchant, parsed.merchant ?? '');
    keep('kind', kind, parsed.kind ?? 'expense');
    keep('note', form.note.value.trim(), '');
    if (editing && editing.row.raw_text) keep('date', date, localDate(new Date(editing.row.received_at)));
    else delete edits.date;
    if (remember) delete edits.category;
    else if (changed) keep('category', category, P.categorize(merchant, rules, editing && editing.row.raw_text));

    try {
      if (remember) { settings.rules = rules; await S.saveSettings(settings); }
      if (!editing) {
        await S.add({ source: 'manual', edits, received_at: atNoon(date) });
      } else {
        const patch = { edits };
        if (!editing.row.raw_text && date !== editing.date) patch.received_at = atNoon(date);
        await S.update(editing.row.id, patch);
      }
      $('edit-dlg').close();
      month = monthOf(date);
      await refresh();
    } catch (e) {
      $('edit-err').textContent = e.message;
    }
  });

  $('edit-delete').addEventListener('click', async () => {
    if (!confirm('Delete this transaction?')) return;
    try {
      await S.remove(editing.row.id);
      $('edit-dlg').close();
      await refresh();
    } catch (e) {
      $('edit-err').textContent = e.message;
    }
  });

  $('open-add').addEventListener('click', () => openEdit(null));

  // ── Paste ──────────────────────────────────────────────────
  const paste = $('paste-form');
  $('open-paste').addEventListener('click', () => {
    paste.reset();
    paste.date.value = today();
    $('paste-preview').textContent = '';
    $('paste-err').textContent = '';
    $('paste-dlg').showModal();
  });
  paste.text.addEventListener('input', () => {
    const r = P.parse(paste.text.value);
    const what = { expense: 'Spending', income: 'Money in', review: 'Needs a look', ignored: 'Ignored' }[r.kind];
    $('paste-preview').textContent = paste.text.value.trim()
      ? [what, r.amount !== null ? money(r.amount, r.currency) : '', r.merchant, r.reason].filter(Boolean).join(' · ')
      : '';
  });
  paste.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = paste.text.value.trim();
    if (!text) return;
    if (P.parse(text).reason === 'One-time code') { $('paste-err').textContent = 'That is a one-time code. Not saved.'; return; }
    try {
      await S.add({ source: 'paste', raw_text: text, received_at: atNoon(paste.date.value) });
      $('paste-dlg').close();
      month = monthOf(paste.date.value);
      await refresh();
      toast('Added');
    } catch (e) {
      $('paste-err').textContent = e.message;
    }
  });

  // ── Settings ───────────────────────────────────────────────
  const prefs = $('prefs-form');
  const auth = $('auth-form');

  function showAccount() {
    auth.hidden = !!S.user || !S.cloudAvailable;
    $('account').hidden = !S.user;
    $('account-email').textContent = S.user ? `Signed in as ${S.user.email}` : '';
    if (!S.user) { $('key-box').hidden = true; $('k-token').textContent = ''; }
    if (!S.cloudAvailable) $('settings-err').textContent = 'Sync is unavailable: the sign-in library did not load.';
  }

  $('open-settings').addEventListener('click', () => {
    prefs.budget.value = settings.budget ?? '';
    prefs.currency.value = settings.currency;
    $('settings-err').textContent = '';
    showAccount();
    $('settings-dlg').showModal();
  });

  prefs.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const raw = prefs.budget.value.trim();
    const currency = prefs.currency.value.trim().toUpperCase();
    const budget = raw ? amountFrom(raw, currency) : null;
    if (raw && budget === null) { $('settings-err').textContent = 'Budget must be a number above zero.'; return; }
    if (currency && !/^[A-Z]{3}$/.test(currency)) { $('settings-err').textContent = 'Currency is a 3-letter code, like USD.'; return; }
    try {
      settings = Object.assign({}, settings, { budget, currency });
      await S.saveSettings(settings);
      $('settings-err').textContent = '';
      render();
      toast('Saved');
    } catch (e) {
      $('settings-err').textContent = e.message;
    }
  });

  async function authenticate(signUp) {
    if (!auth.reportValidity()) return;
    $('settings-err').textContent = '';
    try {
      if (signUp) {
        const data = await S.signUp(auth.email.value.trim(), auth.password.value);
        if (!data.session) $('settings-err').textContent = 'Check your email to confirm, then sign in.';
      } else {
        await S.signIn(auth.email.value.trim(), auth.password.value);
      }
      auth.password.value = '';
    } catch (e) {
      $('settings-err').textContent = e.message;
    }
  }
  auth.addEventListener('submit', (ev) => { ev.preventDefault(); authenticate(false); });
  $('sign-up').addEventListener('click', () => authenticate(true));
  $('sign-out').addEventListener('click', () => S.signOut());

  $('new-key').addEventListener('click', async () => {
    if (!confirm('Create a new key? A Shortcut using an older key stops working.')) return;
    try {
      const token = await S.newKey();
      $('k-url').textContent = S.endpoint;
      $('k-api').textContent = S.apiKey;
      $('k-token').textContent = token;
      $('key-box').hidden = false;
      $('settings-err').textContent = '';
    } catch (e) {
      $('settings-err').textContent = e.message;
    }
  });
  $('test-key').addEventListener('click', async () => {
    try {
      await S.testKey($('k-token').textContent);
      $('settings-err').textContent = '';
      toast('Connection works');
    } catch (e) {
      $('settings-err').textContent = e.message;
    }
  });
  for (const b of document.querySelectorAll('[data-copy]')) {
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); toast('Copied'); }
      catch { toast('Copy failed. Press and hold the text.'); }
    });
  }

  // ── Export ─────────────────────────────────────────────────
  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;           // no spreadsheet formulas from SMS text
    return `"${s.replace(/"/g, '""')}"`;
  }
  $('export').addEventListener('click', () => {
    const head = ['date', 'type', 'amount', 'currency', 'merchant', 'category', 'note', 'message'];
    const body = transactions().all
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(t => [t.date, t.kind, t.amount, t.currency, t.merchant, CATS[t.category], t.note, t.row.raw_text].map(csvCell).join(','));
    const url = URL.createObjectURL(new Blob(['\ufeff' + [head.join(','), ...body].join('\r\n')], { type: 'text/csv' }));
    const a = el('a');
    a.href = url;
    a.download = `spend-${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ── Boot ───────────────────────────────────────────────────
  form.category.append(...P.CATEGORIES.map(([id, name]) => new Option(name, id)));
  for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => b.closest('dialog').close());
  $('prev').addEventListener('click', () => { month = shiftMonth(month, -1); render(); });
  $('next').addEventListener('click', () => { month = shiftMonth(month, 1); render(); });
  $('clear-filter').addEventListener('click', () => { filter = null; render(); });
  // Texts arrive while the app is in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  async function onAuth() {
    showAccount();
    if (S.user) {
      try {
        const n = await S.uploadLocal();
        if (n) toast(`Uploaded ${n} from this device`);
      } catch (e) {
        $('settings-err').textContent = e.message;
      }
    }
    await refresh();
  }

  render();
  S.init(onAuth).then(onAuth, onAuth);
})();
