# Spend

A spending tracker for iPhone, fed by bank text messages. A separate app from
reBorn that shares its Supabase project and login.

## Setup (once)

1. **Database:** Supabase dashboard → SQL Editor → paste all of `setup.sql` → Run.
2. **Publish:** merge to `main`. GitHub Pages serves it at
   `https://bormotyt-coder.github.io/Reborn/spend/`.
3. **Install:** open that address in Safari → Share → Add to Home Screen.
4. **Sign in** inside the installed app (⚙︎), with your reBorn account.
5. **Automate:** ⚙︎ → Create Shortcut key, then follow the steps shown there.

Without signing in, the app still works, but data stays on that device and
texts can't arrive automatically.

## How it works

An iPhone Shortcuts automation POSTs each matching text to the `ingest_sms`
database function. The app stores the raw text and parses it when it loads
(`parser.js`), so improving the parser also fixes old entries. Your manual
corrections are stored separately and always win.

The Shortcut key can only add messages, never read them. Texts containing a
one-time passcode are dropped, not stored. Create a new key to revoke the old one.

## Tests

`node tests/spend-parser.test.js`

This repository is public: never commit a real bank message.
