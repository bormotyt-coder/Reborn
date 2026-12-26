// ═══════════════════════════════════════════════════════════════
// Bank text parser. Pure functions, no DOM.
//   parse(text)        → { kind, amount, currency, merchant, reason }
//   categorize(m, rules) → category id
// kind: 'expense' | 'income' | 'refund' | 'ignored' | 'review'
//
// The app stores the raw text and re-parses it on every load, so a fix
// here also corrects history.
// ═══════════════════════════════════════════════════════════════
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpendParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CODES = 'USD|EUR|GBP|AED|SAR|QAR|KWD|BHD|OMR|JOD|EGP|ILS|NIS|INR|PKR|LKR|BDT|' +
    'RUB|UAH|BYN|KZT|UZS|GEL|AMD|AZN|TRY|PLN|CZK|HUF|RON|BGN|RSD|CHF|SEK|NOK|DKK|' +
    'CAD|AUD|NZD|SGD|HKD|CNY|JPY|KRW|THB|MYR|IDR|PHP|VND|ZAR|NGN|KES|MAD|BRL|MXN';
  const WORDS = { 'rs.': 'INR', 'rs': 'INR', 'dhs': 'AED', 'dh': 'AED', 'руб.': 'RUB', 'руб': 'RUB' };
  const SYMBOLS = {
    '$': 'USD', '€': 'EUR', '£': 'GBP', '₹': 'INR', '₽': 'RUB', '₪': 'ILS', '₦': 'NGN',
    '₺': 'TRY', '฿': 'THB', '₱': 'PHP', '₩': 'KRW', '¥': 'JPY', '₸': 'KZT', '₾': 'GEL',
    '֏': 'AMD', '₴': 'UAH',
  };
  const THREE_DECIMALS = new Set(['KWD', 'BHD', 'OMR', 'JOD']);

  const CUR = `(?:\\b(?:${CODES})(?![A-Za-z])|(?<![A-Za-z])(?:rs\\.?|dhs?|руб\\.?)(?![A-Za-zА-Яа-я])|[$€£₹₽₪₦₺฿₱₩¥₸₾֏₴])`;
  const NUM = `\\d(?:[\\d,.\\u00a0\\u202f]|[ ](?=\\d{3}(?!\\d)))*`;
  const AMOUNT_RE = new RegExp(`(${CUR})\\s?(${NUM})|(?<![\\d.,])(${NUM})\\s?(${CUR})`, 'gi');

  // Text right before an amount that means "this is not what you spent".
  const NOT_SPENT_BEFORE = /(\bbal(ance)?\b\.?|\bavl\b|\bavailable\b|\blimit\b|\boutstanding\b|\bremaining\b|остаток|доступно|баланс)(\s+(is|now|of))?\s*[:=\-]?\s*$/i;

  const OTP_RE = /(\b\d{4,8}\b\s+is\s+(your|the)\b.{0,40}\b(otp|code|password|passcode)\b)|(\b(otp|code|password|passcode)\b\s*(is\b|:)\s*\d{4,8}\b)|(\buse\s+\d{4,8}\s+(as|to)\b)/i;
  const FAILED_RE = /\b(declined|unsuccessful|failed|insufficient|not\s+(been\s+)?(approved|completed|successful))\b|отклонен|отказ|недостаточно/i;
  const REFUND_RE = /\b(refund(ed)?|reversal|reversed|cash\s?back)\b|возврат|кэшбэк/i;
  const IN_RE = /\b(credited|received|deposit(ed)?|salary|incoming)\b|зачисл|поступл|пополнен/i;
  const OUT_RE = /\b(debited|purchase[d]?|spent|paid|payment|withdrawn?|withdrawal|charged|transaction|txn|sent|transferred|transfer\s+to|pos|used)\b|покупка|оплата|списан|снятие|перевод/i;
  // These win over IN_RE: "AED 50 debited ... and received by X" is money out.
  const STRONG_OUT_RE = /\b(debited|purchase[d]?|spent|withdrawn?|withdrawal|charged)\b|покупка|списан|снятие/i;

  // Paying the credit card bill is not new spending: each purchase already counted.
  // (?:[^.]|\.\d) = stay inside one sentence, but step over decimal points.
  const CARD_BILL = [
    /\bcredit\s*card\s+(bill\s+)?(re)?payment\b/i,
    /\b(payment|repayment|paid|transferred|transfer|debited)\b(?:[^.]|\.\d){0,60}?\b(towards?|to|for)\s+(your\s+|the\s+|my\s+)?([a-z]+\s+)?credit\s*card\b(?!\s+(purchase|transaction|fee))/i,
    /\bpayment\b(?:[^.]|\.\d){0,60}?\b(received|credited)\b(?:[^.]|\.\d){0,30}?\bcredit\s*card\b/i,
    /\breceived\b(?:[^.]|\.\d){0,20}?\bpayment\b(?:[^.]|\.\d){0,60}?\bcredit\s*card\b/i,
  ];

  function toNumber(raw, currency) {
    let s = raw.replace(/[\s\u00a0\u202f]/g, '').replace(/[.,]+$/, '');
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    let decimalAt = -1;
    if (lastDot >= 0 && lastComma >= 0) {
      decimalAt = Math.max(lastDot, lastComma);
    } else {
      const at = Math.max(lastDot, lastComma);
      if (at >= 0 && s.indexOf(s[at]) === at) {      // one separator only
        const tail = s.length - at - 1;
        if (tail === 1 || tail === 2) decimalAt = at;
        else if (tail === 3 && THREE_DECIMALS.has(currency)) decimalAt = at;
      }
    }
    const intPart = (decimalAt >= 0 ? s.slice(0, decimalAt) : s).replace(/[.,]/g, '');
    const frac = decimalAt >= 0 ? s.slice(decimalAt + 1) : '';
    const n = Number(frac ? `${intPart}.${frac}` : intPart);
    return Number.isFinite(n) ? n : null;
  }

  function currencyOf(token) {
    const t = token.toLowerCase();
    if (SYMBOLS[token]) return SYMBOLS[token];
    if (WORDS[t]) return WORDS[t];
    const up = token.toUpperCase();
    return up === 'NIS' ? 'ILS' : up;
  }

  function findAmount(text) {
    for (const m of text.matchAll(AMOUNT_RE)) {
      if (NOT_SPENT_BEFORE.test(text.slice(0, m.index))) continue;
      const currency = currencyOf(m[1] || m[4]);
      const amount = toNumber(m[2] || m[3], currency);
      if (amount === null || amount <= 0) continue;
      return { amount, currency };
    }
    return null;
  }

  // Candidates that follow "at"/"to" but are not a shop name.
  const NOT_MERCHANT = /^((your|you|a|an|the|my|this|account|a\/c|acct|card|debit|credit)(?![\p{L}\d])|\d{1,2}[:.h]\d{2}|\d{1,2}[\/\-]\d|\d+$|\*|x{2,})/iu;
  const MERCHANT_END = `(?=\\s+(?:on|using|with|via|from|ref|reference|dated|avl|avail|available|bal|balance|has|was|is)\\b|\\s+(?:at\\s+\\d)|[,;\\n]|\\.(?:\\s|$)|\\s*$)`;

  function findMerchant(text, kind) {
    const lead = kind === 'income' || kind === 'refund' ? '(?:from|at|by)' : '(?:at|to|@)';
    const patterns = [
      /\b(?:merchant|payee|beneficiary)\s*[:\-]\s*([^,;.\n]{2,60})/gi,
      new RegExp(`(?:^|\\s)${lead}\\s+([^\\s,;][^,;\\n]{0,59}?)${MERCHANT_END}`, 'gi'),
    ];
    for (const re of patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        const name = m[1].replace(/\s+/g, ' ').replace(/[\s\-*:]+$/, '').trim();
        // Retry from just after this lead word: "to your account at SHOP".
        re.lastIndex = m.index + 1;
        if (name.length < 2 || NOT_MERCHANT.test(name)) continue;
        return name;
      }
    }
    return '';
  }

  function parse(text) {
    const t = String(text || '').trim();
    const result = (kind, extra) => Object.assign(
      { kind, amount: null, currency: null, merchant: '', reason: '' }, extra);

    if (!t) return result('ignored', { reason: 'Empty message' });
    if (OTP_RE.test(t)) return result('ignored', { reason: 'One-time code' });
    if (FAILED_RE.test(t)) return result('ignored', { reason: 'Declined or failed' });

    const found = findAmount(t);
    if (!REFUND_RE.test(t) && CARD_BILL.some(re => re.test(t))) {
      return result('ignored', Object.assign({ reason: 'Card bill payment' }, found));
    }
    let kind = null;
    if (REFUND_RE.test(t)) kind = 'refund';
    else if (IN_RE.test(t) && !STRONG_OUT_RE.test(t)) kind = 'income';
    else if (OUT_RE.test(t)) kind = 'expense';

    if (!found) return result(kind ? 'review' : 'ignored', { reason: kind ? 'No amount found' : 'Not a transaction' });
    const merchant = findMerchant(t, kind || 'expense');
    if (!kind) return result('review', Object.assign({ merchant, reason: 'Money in or out is unclear' }, found));
    return result(kind, Object.assign({ merchant }, found));
  }

  const CATEGORIES = [
    ['delivery', 'Food delivery'], ['fun', 'Nights out & fun'], ['dining', 'Eating out'],
    ['groceries', 'Groceries'], ['transport', 'Transport'], ['shopping', 'Shopping'],
    ['travel', 'Travel'], ['health', 'Health'], ['home', 'Home & rent'],
    ['loans', 'Loans'], ['bills', 'Utilities & phone'], ['subs', 'Subscriptions & gym'],
    ['family', 'Money home'], ['cash', 'Cash'], ['transfer', 'Transfers'], ['other', 'Other'],
  ];

  // First match wins, so the narrower names come first ("Careem Food" before "Careem").
  const KEYWORDS = [
    ['cash', /\b(atm|cash\s+withdrawal)\b|снятие/i],
    ['delivery', /talabat|deliveroo|uber\s?\*?\s?eats|careem\s?\*?\s?food|noon\s?\*?\s?food|zomato|doordash|wolt|swiggy|eat\s?easy/i],
    ['loans', /\b(loan|emi|mortgage)\b/i],
    ['subs', /netflix|spotify|youtube|disney|anghami|shahid|\bosn|apple\.com|itunes|icloud|google\s?\*?\s?(play|one)|\bgym\b|fitness/i],
    ['family', /remittance|western\s?union|al\s?ansari|lulu\s?exchange|\bexchange\b|\bwise\b|remitly/i],
    ['dining', /restaurant|cafe|café|coffee|starbucks|costa|mcdonald|kfc|burger|pizza|shawarma|bakery|ресторан|кафе/i],
    ['groceries', /carrefour|lulu|spinneys|waitrose|choithram|union\s?coop|instashop|supermarket|hypermarket|grocer|market|tesco|aldi|lidl|walmart|costco|пят[её]рочка|перекр[её]сток|магнит/i],
    ['transport', /\b(uber|careem|bolt|lyft|taxi|metro|rta|salik|petrol|fuel|parking|shell|adnoc|enoc|emarat)\b|такси|метро/i],
    ['travel', /airline|airways|emirates|etihad|flydubai|air\s?arabia|ryanair|booking\.com|airbnb|hotel|agoda|expedia/i],
    ['health', /pharmacy|clinic|hospital|medical|dental|iherb|boots|аптека/i],
    ['bills', /\b(du|dewa|sewa|addc|etisalat|empower|vodafone|stc)\b|e&\s|electric|water|internet|insurance|utilit|telecom|mobile\s+bill/i],
    ['home', /\brent\b|ikea|home\s?centre|furniture|hardware/i],
    ['fun', /\b(bar|pub|lounge|club|nightclub|brewery)\b|cinema|vox|reel|platinumlist|ticket|steam|playstation|xbox/i],
    ['shopping', /amazon|noon\b|shein|temu|zara|h&m|nike|adidas|namshi|sharaf|mall|store|shop|ozon|wildberries/i],
    ['transfer', /\btransfer|перевод/i],
  ];

  const merchantKey = (m) => String(m || '').toLowerCase()
    .replace(/[0-9#*]+/g, ' ').replace(/[^\p{L} &.'-]+/gu, ' ').replace(/\s+/g, ' ').trim();

  function categorize(merchant, rules, text) {
    const key = merchantKey(merchant);
    if (key && rules && Object.prototype.hasOwnProperty.call(rules, key)) return rules[key];
    for (const [id, re] of KEYWORDS) if (re.test(merchant || '')) return id;
    if (!merchant && text) {
      // Utilities are often named without "at"/"to": "debited for DEWA".
      if (/\b(dewa|sewa|addc|etisalat|empower)\b/i.test(text)) return 'bills';
      for (const [id, re] of KEYWORDS) if ((id === 'cash' || id === 'loans' || id === 'transfer') && re.test(text)) return id;
    }
    return 'other';
  }

  return { parse, categorize, merchantKey, toNumber, CATEGORIES };
});
