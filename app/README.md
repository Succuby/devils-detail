# Devil's Detail (app)

All five build phases of `../prd.md`. Electron 33, SQLite op-log, Hyperswarm P2P sync, MapLibre + OpenFreeMap.

```
npm install          # vendors MapLibre + the emoji list, rebuilds better-sqlite3 for Electron
npm start
npm run package      # → release\Devils Detail-win32-x64\Devils Detail.exe (folder build; the shortcut points here)
npm run dist         # → dist\Devils-Detail-Setup-<v>.exe (per-user installer, no admin) and dist\Devils-Detail-Portable-<v>.exe
```

The installer is one-click, per user: it installs to `%LOCALAPPDATA%\Programs\`, puts shortcuts in the user's Start menu and desktop, and never asks for admin. The portable .exe runs without installing. Neither is code-signed, so SmartScreen may warn the first time ("More info → Run anyway").

## What's where

| Area | Where in the app |
|---|---|
| Map, layers, live search (continent → sub-region → country → county → city → address, business type, contacted by, status) | Main view and left panel |
| Left toolbar | 🌐 Browser · 📻 Radio · 📰 News reel · ▣ Focus area · 🔍 Magnifier · 💬 Team chat, then ✉ Emails · ✈ Reply tour · ▦ Table · 🏆 Leaderboard · 📨 Outreach · ⤓ Export · 🎨 Colours · 👥 Team |
| Company card (edit, status, outreach actions, do-not-contact, notes) | Right-click a pin, or *Open card* in its quick view |
| Table (inline edit by double-click, add, delete with undo, multi-select with Shift/Ctrl, sort, column filters, bulk status, send selection to the queue) | ▦ |
| Exports: Excel (combined or one sheet per category), CSV, SQL, MySQL, PostgreSQL script (CREATE TABLE + COPY) or direct push, SQLite .db, JSON, PDF (map picture + table); filters, categories and outreach columns optional | ⤓ |
| Colour schemes (map, six pin statuses, UI, news reel): World map green / true black, Avacone dark / light; duplicate, edit, import/export JSON | 🎨 |
| Outreach: mail account, shared templates with `{Company}` `{Name\|there}` `{City}` … and a required unsubscribe line, sending queue (one at a time, random 30–90 s gap, daily cap, review each email, optional AI drafts) | 📨 or the ✉ pill in the top bar |
| Email panel: conversations by company, filters, read receipts ("Read by Anna · 14:32"), reply in thread, potential sale / not interested / schedule another outreach | ✉ |
| Right-click empty map: shared Note / Office / Client / Project, Website, API value, Browser, WhatsApp, Messenger, Teams, Focus area | Card windows move, resize, snap (◰), maximise (□), minimise (▁) to their pin or to the strip at the bottom |
| Team chat: emoji picker (search, recent, skin tones, `:shortcodes:`), reactions, reply, `@mentions` (Windows notification), `#Company` links, edit/delete own, images and files up to 25 MB (paste, drop, 📎), typing, seen-by, search, export HTML/PDF/TXT/CSV/JSON | 💬 |

## Mail accounts

| Account | How |
|---|---|
| **Microsoft 365 / Outlook.com** (works with the new Outlook) | Microsoft Graph sign-in in the browser. Needs a free Azure app registration once per team: the step-by-step guide is in 📨 → Mail account. Work/school tenants may need an admin to approve the app once. |
| Classic Outlook (desktop) | COM through PowerShell. Only where the classic Outlook app is installed with an account; the new Outlook has no automation. |
| Test mailbox | A folder that stands in for a mailbox: nothing is sent. *Simulate a reply* in a conversation and *2-minute meeting* in Mail account let you try the whole flow. |

Once a mailbox is connected, your team name is the mail account's display name. Replies are checked every 3 minutes and matched by thread, then sender address, then the domain of a company you wrote to; anything else in your inbox stays private. A reply that says "unsubscribe" marks the company do-not-contact. Opening a reply marks it read for everyone. Calendar meetings show as "In a meeting until 15:00" for the team and pause the radio and any playing video/audio in browser cards, resuming afterwards.

Locks: before each send the PC marks the company "being contacted by {user}" and waits 1.5 s for a competing lock; teammates skip it. Two PCs that were not connected can still both email a company; the second one gets a warning when they sync.

AI drafts (optional): your own Anthropic API key (📨 → AI drafts), Claude Haiku 5.5. Each AI draft is always shown for review; the unsubscribe line is never dropped.

## Files

| Path | What |
|---|---|
| `main.js` | Main process: store, sync, import, geocoder, exports, outreach, chat, cards, radio, IPC |
| `lib/store.js` | SQLite replica: append-only `ops` + last-writer-wins `fields` (HLC timestamps) |
| `lib/sync.js` | Hyperswarm team sync: key handshake (HMAC), catch-up by per-author seq, live relay, files by hash, presence (name, mailbox, meeting), typing signals |
| `lib/importer.js` | Excel/CSV → records; file name = category; column auto-detect; merge by name+city / email |
| `lib/exporter.js` | All export formats and the PDF report HTML |
| `lib/mail.js` | Mail back ends: Graph (MSAL), classic Outlook (PowerShell COM), test mailbox |
| `lib/outreach.js` | Templates, queue, locks, reply matching, read receipts, outcomes, schedules, meeting status, double-contact warning |
| `lib/ai.js` | AI personalisation (Anthropic SDK) |
| `lib/geocoder.js`, `lib/gazetteer.js`, `lib/countries.js` | Finding places (offline GeoNames first, Nominatim for the rest), country → sub-region → continent |
| `renderer/app.js` | Core: data, search, filters, map feed, company card, import, team, right panel, menus |
| `renderer/map.js` | MapLibre maps (main + Focus area), themed by the colour scheme, pins, clusters, clock badges, radio towers |
| `renderer/schemes.js`, `table.js`, `exportui.js`, `mail.js`, `reel.js`, `chat.js`, `wins.js`, `radio.js`, `focus.js`, `start.js` | One module per feature; `start.js` wires them together |

Synced entities: `company`, `category`, `place`, `msg` (emails), `template`, `chat`, `seen`, `card` (shared notes/offices/clients/projects). Personal (settings.json, never synced): colour schemes, window positions, personal cards and browser tabs, Focus areas, radio, reel and tour toggles, mail account and keys (encrypted with Windows DPAPI).

Data: `%APPDATA%\devils-detail\` (`DD_DATA_DIR` overrides, used to run two instances on one PC).

## Tests

```
set ELECTRON_RUN_AS_NODE=1
node_modules\.bin\electron scripts\test-core.js <file.xlsx>       # import, 2-replica sync, LWW, offline catch-up
node_modules\.bin\electron scripts\test-outreach.js <file.xlsx>   # 31 checks: queue + locks across 2 PCs, replies, read receipts, schedules, meeting, cap, every export
node scripts\smoke2.js <file.xlsx> <work dir>                      # two real app windows on one team: UI checks + screenshots in <work dir>\A and \B
```

Test-only environment variables: `DD_SMOKE`, `DD_SMOKE_JS`, `DD_SMOKE_SHARED`, `DD_NO_GEOCODE` (never call Nominatim), `DD_GAP_MS`, `DD_POLL_MS`, `DD_MEET_MS`, `DD_LOCK_WAIT`.

Rebuild the gazetteer from fresh GeoNames dumps (`cities500.zip` unzipped + `admin1CodesASCII.txt` from https://download.geonames.org/export/dump/): `node scripts\build-gazetteer.js <folder>`.

Attribution: place data © GeoNames (CC BY 4.0); map © OpenFreeMap / OpenMapTiles / OpenStreetMap; radio stations from radio-browser.info; emoji data from emojibase (MIT).
