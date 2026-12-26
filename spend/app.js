// ═══════════════════════════════════════════════════════════════
// Spend: UI. All bank/user text is inserted as text nodes, never HTML:
// anyone can text your phone.
// ═══════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const P = window.SpendParser;
  const L = window.SpendPlan;
  const S = window.SpendStore;
  const $ = (id) => document.getElementById(id);
  const CATS = Object.fromEntries(P.CATEGORIES);
  const WATCH = ['delivery', 'fun'];
  const USD_TO_AED = 3.6725;                      // the dirham is pegged to the dollar
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let rows = [];
  let settings = { currency: 'AED', payday: 20, salary: null, savings: null, fixed: {}, rules: {} };
  let period = null;                              // start date of the period on screen
  let filter = null;
  let editing = null;

  // ── Dates (local time, not UTC) ────────────────────────────
  function localDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function today() { return localDate(new Date()); }
  const periodOf = (date) => L.periodStart(date, settings.payday);
  function shortDate(date) {
    const [, m, d] = date.split('-').map(Number);
    return `${d} ${MONTHS[m - 1]}`;
  }
  function periodName(start) {
    const [y, m, d] = L.shiftPeriod(start, 1).split('-').map(Number);
    return `${shortDate(start)} – ${shortDate(localDate(new Date(y, m - 1, d - 1)))}`;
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
  // Whole units, for the plan. Rounds what you have down, never up.
  function whole(n, currency = settings.currency) {
    const v = Math.floor(n + 1e-6);
    return `${currency} ${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  const sum = (list) => list.reduce((a, t) => a + Math.round(t.value * 1000), 0) / 1000;

  // The amount in your currency, or null if there is no reliable rate.
  function inHome(amount, currency) {
    if (amount === null) return null;
    if (currency === settings.currency) return amount;
    if (settings.currency === 'AED' && currency === 'USD') return Math.round(amount * USD_TO_AED * 100) / 100;
    return null;
  }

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
    if (t.amount === null && ['expense', 'income', 'refund'].includes(t.kind)) t.kind = 'review';
    t.currency = t.currency || settings.currency;
    t.value = inHome(t.amount, t.currency);
    t.category = e.category ?? P.categorize(t.merchant, settings.rules, row.raw_text);
    if (!CATS[t.category]) t.category = 'other';
    return t;
  }

  const transactions = () => rows.map(model);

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
      : t.kind === 'refund' ? 'Refund'
      : t.kind === 'expense' ? CATS[t.category]
        : t.row.raw_text || CATS[t.category];
    left.append(
      el('span', 'row-title', t.merchant || unnamed),
      el('span', 'muted', t.kind === 'review' ? (t.parsed.reason || 'Add the amount')
        : t.kind === 'ignored' ? (t.parsed.reason || 'Ignored')
          : [t.kind === 'income' ? '' : t.kind === 'refund' ? 'Refund' : CATS[t.category], t.note,
            t.value !== null && t.currency !== settings.currency ? `≈ ${money(t.value, settings.currency)}` : ''].filter(Boolean).join(' · ')));
    const plus = t.kind === 'income' || t.kind === 'refund';
    const right = el('span', 'row-amt' + (plus ? ' in' : ''),
      t.amount === null ? '?' : (plus ? '+' : '') + money(t.amount, t.currency));
    b.append(left, right);
    b.addEventListener('click', () => openEdit(t));
    li.append(b);
    return li;
  }

  // ── The daily number ───────────────────────────────────────
  function renderHero(inPeriod, current) {
    const home = settings.currency;
    const state = current ? L.today(inPeriod, settings, today()) : null;
    const pot = L.pot(settings);
    const charged = L.charge(inPeriod, settings).total;
    const spent = sum(inPeriod.filter(t => t.kind === 'expense' && t.value !== null));
    let label = 'Spent', big = money(spent, home), message = '', bad = false, detail = '';

    if (state && state.pot > 0) {
      label = 'Safe to spend today';
      big = whole(Math.max(0, state.leftToday));
      const payday = shortDate(L.shiftPeriod(period, 1));
      if (state.leftInPeriod < 0) {
        bad = true;
        big = whole(0);
        message = `You've blown this period by ${whole(Math.ceil(-state.leftInPeriod))}. Spend nothing until ${payday}.`;
      } else if (state.leftToday < -0.005) {
        bad = true;
        message = `Over by ${whole(Math.ceil(-state.leftToday))}.` + (state.tomorrow === null
          ? ' Payday is tomorrow.' : ` Tomorrow drops to ${whole(state.tomorrow)}.`);
      } else if (state.spentToday > 0) {
        message = `${money(state.spentToday, home)} spent of today's ${whole(state.daily)}.`;
      }
      detail = `${whole(Math.max(0, state.leftInPeriod))} of ${whole(state.pot)} left · ${state.daysLeft} day${state.daysLeft === 1 ? '' : 's'} to payday`;
    } else if (pot !== null && pot <= 0) {
      bad = true;
      message = 'Bills and savings eat your whole salary. Fix the plan under ⚙︎.';
    } else if (pot !== null) {
      message = charged > pot
        ? `Over the pot by ${whole(Math.ceil(charged - pot))}.`
        : `${whole(pot - charged)} of ${whole(pot)} unspent.`;
      bad = charged > pot;
    }

    $('hero-label').textContent = label;
    $('total').textContent = big;
    $('total').classList.toggle('bad', bad);
    $('message').textContent = message ? (bad ? `⚠ ${message}` : message) : '';
    $('message').classList.toggle('bad', bad);
    $('setup-plan').hidden = pot !== null;
    $('budget').hidden = !(pot > 0);
    if (pot > 0) {
      $('meter-fill').style.width = `${Math.max(0, Math.min(100, charged / pot * 100))}%`;
      $('meter-fill').classList.toggle('over', charged > pot);
      $('budget-text').textContent = detail;
    }

    const lines = L.charge(inPeriod, settings).overruns
      .map(o => `${o.label} ran ${money(o.amount, home)} over what you set aside. It comes out of your daily money.`);
    const uncounted = inPeriod.filter(t => t.kind === 'expense' && t.value === null);
    if (uncounted.length) {
      lines.push('Not counted: ' + uncounted.map(t => money(t.amount, t.currency)).join(', ') + `. Tap each and enter it in ${home}.`);
    }
    const income = inPeriod.filter(t => t.kind === 'income' && t.value !== null);
    if (income.length) lines.push(`Money in: ${money(sum(income), home)}`);
    $('subtotals').replaceChildren(...lines.map(text => el('div', '', text)));
  }

  // ── Watch list ─────────────────────────────────────────────
  function renderWatch(all, inPeriod, current) {
    const home = settings.currency;
    const last = L.shiftPeriod(period, -1);
    // Compare like with like: the same number of days into the last period.
    const cutoff = current ? L.shiftPeriod(today(), -1) : period;
    const before = all.filter(t => periodOf(t.date) === last && (!current || t.date <= cutoff));
    const anyBefore = before.some(t => t.kind === 'expense');

    $('watch').replaceChildren(...WATCH.map(id => {
      const mine = inPeriod.filter(t => t.kind === 'expense' && t.category === id && t.value !== null);
      const value = sum(mine);
      const was = sum(before.filter(t => t.kind === 'expense' && t.category === id && t.value !== null));
      const b = el('button', 'tile');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(filter === id));
      b.append(
        el('span', 'label', CATS[id]),
        el('span', 'tile-value', money(value, home)),
        el('span', 'muted', `${mine.length} time${mine.length === 1 ? '' : 's'} this period`));
      if (anyBefore) {
        const diff = value - was;
        const when = current ? 'this point last period' : 'the period before';
        b.append(el('span', diff > 0 ? 'trend-up' : 'muted',
          Math.abs(diff) < 0.5 ? `Same as ${when}` : `${diff > 0 ? '▲ Up' : '▼ Down'} ${whole(Math.abs(diff))} on ${when}`));
      }
      b.addEventListener('click', () => { filter = filter === id ? null : id; render(); });
      return b;
    }));
  }

  // ── Render ─────────────────────────────────────────────────
  function render() {
    const all = transactions();
    const home = settings.currency;
    const now = periodOf(today());
    // A new payday setting moves the period boundaries.
    period = period === null || period >= now ? now : periodOf(period.slice(0, 8) + String(settings.payday).padStart(2, '0'));
    const current = period === now;
    const inPeriod = all.filter(t => periodOf(t.date) === period);
    const mine = inPeriod.filter(t => t.kind === 'expense' && t.value !== null);
    const total = sum(mine);

    $('period-label').textContent = periodName(period);
    $('next').disabled = current;
    renderHero(inPeriod, current);
    renderWatch(all, inPeriod, current);

    // Needs a look: every month, so nothing gets lost.
    const review = all.filter(t => t.kind === 'review');
    $('review-card').hidden = !review.length;
    $('review').replaceChildren(...review.map(txRow));

    // Categories
    const byCat = P.CATEGORIES.map(([id, name]) => ({ id, name, value: sum(mine.filter(t => t.category === id)) }))
      .filter(c => c.value > 0).sort((a, b) => b.value - a.value);
    if (filter && !byCat.some(c => c.id === filter) && !WATCH.includes(filter)) filter = null;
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

    // Six-period trend
    const periods = [-5, -4, -3, -2, -1, 0].map(n => L.shiftPeriod(period, n));
    const values = periods.map(p => sum(all.filter(t => t.kind === 'expense' && t.value !== null && periodOf(t.date) === p)));
    const max = Math.max(...values);
    $('trend-card').hidden = values.filter(v => v > 0).length < 2;
    $('trend').replaceChildren(...periods.map((p, i) => {
      const b = el('button', 'col' + (p === period ? ' current' : ''));
      b.type = 'button';
      b.title = `${periodName(p)}: ${money(values[i], home)}`;
      b.setAttribute('aria-label', b.title);
      const track = el('span', 'col-track');
      const fill = el('span', 'col-fill');
      fill.style.height = max ? `${values[i] / max * 100}%` : '0';
      track.append(fill);
      b.append(el('span', 'col-value', p === period ? compact(values[i]) : '\u00a0'), track,
        el('span', 'col-label', MONTHS[Number(p.slice(5, 7)) - 1]));
      b.addEventListener('click', () => { period = p; render(); });
      return b;
    }));

    // Transactions by day
    $('clear-filter').hidden = !filter;
    $('clear-filter').textContent = filter ? `${CATS[filter]} ✕` : '';
    const shown = inPeriod.filter(t => ['expense', 'income', 'refund'].includes(t.kind)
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

    const ignored = inPeriod.filter(t => t.kind === 'ignored');
    $('ignored-card').hidden = !ignored.length;
    $('ignored-summary').textContent = `Ignored this period (${ignored.length})`;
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
    const home = settings.currency;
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
      period = periodOf(date);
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
    const what = { expense: 'Spending', income: 'Money in', refund: 'Refund', review: 'Needs a look', ignored: 'Ignored' }[r.kind];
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
      period = periodOf(paste.date.value);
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

  // Blank counts as zero; anything that isn't a number is an error (null).
  function optionalAmount(input, currency) {
    const raw = input.value.trim();
    if (!raw || /^0+([.,]0+)?$/.test(raw)) return 0;
    return amountFrom(raw, currency);
  }
  function readPlan() {
    const currency = prefs.currency.value.trim().toUpperCase() || 'AED';
    const payday = Number(prefs.payday.value);
    const salary = optionalAmount(prefs.salary, currency);
    const savings = optionalAmount(prefs.savings, currency);
    const fixed = Object.fromEntries(L.FIXED.map(([id]) => [id, optionalAmount(prefs[id], currency)]));
    if (!/^[A-Z]{3}$/.test(currency)) return { error: 'Currency is a 3-letter code, like AED.' };
    if (!Number.isInteger(payday) || payday < 1 || payday > 28) return { error: 'Payday is a day from 1 to 28.' };
    if ([salary, savings, ...Object.values(fixed)].includes(null)) return { error: 'Amounts must be numbers.' };
    return { currency, payday, salary: salary || null, savings, fixed };
  }
  function previewPlan() {
    const plan = readPlan();
    const pot = plan.error ? null : L.pot(plan);
    $('plan-preview').textContent = pot === null ? 'Enter your salary to get a daily number.'
      : pot > 0 ? `${whole(pot, plan.currency)} to spend each period, about ${whole(pot / 30, plan.currency)} a day.`
        : '⚠ Nothing left after bills and savings.';
  }
  prefs.addEventListener('input', previewPlan);

  function openSettings() {
    prefs.salary.value = settings.salary || '';
    prefs.savings.value = settings.savings || '';
    for (const [id] of L.FIXED) prefs[id].value = (settings.fixed || {})[id] || '';
    prefs.payday.value = settings.payday;
    prefs.currency.value = settings.currency;
    $('settings-err').textContent = '';
    previewPlan();
    showAccount();
    $('settings-dlg').showModal();
  }
  $('open-settings').addEventListener('click', openSettings);
  $('setup-plan').addEventListener('click', openSettings);

  prefs.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const plan = readPlan();
    if (plan.error) { $('settings-err').textContent = plan.error; return; }
    try {
      settings = Object.assign({}, settings, plan);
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
    const body = transactions()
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
  $('prev').addEventListener('click', () => { period = L.shiftPeriod(period, -1); render(); });
  $('next').addEventListener('click', () => { period = L.shiftPeriod(period, 1); render(); });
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
