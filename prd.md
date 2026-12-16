# Devil's Detail: Product Requirements (PRD)

_Version 1.0 · 2026-11-25 · Status: approved for build; phase 1 starts 2026-11-26 (evening)._

Devil's Detail is a Windows desktop app for teams doing B2B outreach. It is a branch of **Live Dashboard** (`D:\claude app\dashboard\app`). It keeps only the world-map experience and is a separate app with its own folder, launcher and `.exe`. Live Dashboard is not changed.

---

## 1. Goals

1. **Map the businesses.** Import Excel databases of businesses. Each file is a category, named after the file. Every company is placed on a real, zoomable world map.
2. **Reach out one by one.** Send emails automatically, one company at a time, from each user's Outlook account, and track replies.
3. **Work as a team without a server.** Several PCs share everything live. Every PC holds the full database and is a backup of the whole system.
4. **Keep data editable and portable.** Edit the databases in the app and export them as Excel, CSV, SQL, PostgreSQL, SQLite, JSON or PDF.

## 2. Non-goals

- Dashboard cards from APIs, website scanning and the inventory drawer, except the card functions listed in §9.
- A hosted backend or cloud database of any kind.
- Private one-to-one chat.

---

## 3. Users and identity

- **Username = the Outlook account's display name** on that PC: the Graph `/me` name, or the classic Outlook `Session.CurrentUser` name. There are no separate app accounts.
- If a user has several mailboxes, the app shows their main name, and each email shows which address it was sent from.
- Every shared action is stamped with the user and time: emails, reads, statuses, notes, chat, imports and edits.

## 4. Team sync (peer-to-peer, no hosting)

| Requirement | Design |
|---|---|
| No server | Peer-to-peer over **Hyperswarm** (DHT discovery plus NAT hole-punching, works on a LAN and over the internet, encrypted). |
| Join a team | A **team key** is created once and pasted on each PC. The key is the topic and the shared secret. |
| Every PC is a full backup | Each PC keeps the complete data in local **SQLite** (`better-sqlite3`). |
| Live updates | Every change is an **operation** in an append-only log: id, author, hybrid-logical-clock timestamp, entity, field and value. Peers exchange the ops they are missing on connect and stream new ones live. |
| Conflicts | Each field is **last-writer-wins** by HLC timestamp. History keeps the overwritten value. Deletes are tombstones. |
| Offline | Ops queue locally. A reconnecting PC catches up both ways, in causal order. |
| Files (Excel sources, chat attachments) | Stored by content hash and sent to peers on demand, up to 25 MB each. |
| Fallback | If a firewall blocks P2P connections, document **Tailscale** (free mesh VPN, no own server) as the fix. |
| Limits (documented) | PCs that are never online at the same time cannot sync. Locks made during a network split can collide (see §7.4). |

**What syncs:** companies, categories, imported databases, location-lookup cache, email messages and statuses, read receipts, reply actions, schedules, notes, chat, presence and leaderboard data.

**What stays on one PC:** Focus areas, browser tabs, radio and YouTube state, window positions and sizes, colour scheme, and the reply-tour toggle.

## 5. Map

- **Engine:** MapLibre GL JS with **OpenFreeMap** vector tiles (free, no API key, attribution shown). The tiles are vector, so every map colour can be themed.
- **Look:** carries over Live Dashboard's world-map style: glow, graticule option, HUD with UTC clock and cursor coordinates, scanlines option. It has a world view and smooth `flyTo`.
- **Pins:** clustered (counts in bubbles, split on zoom). Companies in the same city are fanned out slightly so they don't stack.
- **Category layers:** a layer list with a toggle per category. Several categories can be shown at once. Each category has its own **icon shape**, and the **fill colour = status** (§7.6).
- **Left-click a pin:** quick view. **Right-click a pin:** company card and reply actions (§7.5, §9).

## 6. Databases

### 6.1 Import
- Drop or choose **.xlsx / .xls / .csv**. **File name = category name** (`EU car service.xlsx` → "EU car service").
- Columns are auto-detected and confirmed once per file: Company, Contact name, Email, Phone, Website, **Country, County, City, Address**, plus any extra columns, which are kept as custom fields.
- The source files' columns are country, city and county, with optional address.
- An import on one PC **spreads to every PC** (rows as ops, plus the source file by hash).
- Re-importing the same file merges rows by email and company name; duplicates are flagged.

### 6.2 Finding locations (geocoding)
- **Nominatim** (OpenStreetMap). Look up the address when present, otherwise city + county + country.
- Each unique place is looked up once, at 1 request/second (Nominatim policy, with the app's own User-Agent). Results are **cached and shared across the team**, so only one PC looks up a given place.
- Failed lookups go into a "not located" list where the place can be fixed by hand or by dragging the pin.

### 6.3 Live search
- One search box plus faceted filters:
  - **Continent → Sub-region** (UN M49, e.g. Western Europe), derived from the country with a bundled table;
  - **Country → County → City → Address**.
- Free text matches company, contact, email and custom fields.
- Status, category and user ("contacted by") filters.
- Map, email panel, table and news reel all update live as you type.

### 6.4 Edit
- **Table view:** inline edit, add, delete, multi-select, sort and column filters.
- A pin's card also edits that company.
- Every edit is a synced op that shows who changed it and when.

### 6.5 Export
| Format | Contents |
|---|---|
| Excel (.xlsx) | One sheet per category, or one combined sheet |
| CSV | Per category or combined |
| SQL (generic / MySQL) | `CREATE TABLE` + `INSERT` script |
| PostgreSQL | `.sql` with `CREATE TABLE` + `COPY`, **or a direct push** to a Postgres server (connection string entered at export time) |
| SQLite | Standalone `.db` |
| JSON | Full records |
| PDF | Report table plus a map snapshot (Electron `printToPDF`) |

- Options: categories, current search filter only, and whether to include outreach history columns (status, sent by, sent at, replied at, outcome).

## 7. Email outreach

### 7.1 Accounts (all three types)
| Account | Connection |
|---|---|
| Outlook.com / Hotmail | Microsoft Graph via MSAL Node (interactive sign-in). Scopes: `Mail.Send`, `Mail.ReadWrite`, `Calendars.Read`, `User.Read`, `offline_access`. Needs a one-time free **Azure app registration** (client ID); a setup guide is included. |
| Microsoft 365 work/school | Same as above. The tenant admin may need to grant consent. |
| Classic desktop Outlook | COM automation (`Outlook.Application`) through a PowerShell bridge. No registration needed. Requires classic Outlook installed and configured. |

- **Mailbox mode is per user:** their own mailbox, a shared mailbox, or a mix chosen per send.

### 7.2 Templates
- One or more templates per category, with merge fields from any column: `{Company}`, `{Name}`, `{City}`, `{Country}`, custom fields, `{Sender}`.
- **Optional AI personalisation** per send, using the AI sign-in carried over from Live Dashboard (Claude Haiku by default). Drafts are reviewed before sending.
- A required **unsubscribe line** (EU GDPR/ePrivacy). A **Do-not-contact** flag blocks a company from all sending.

### 7.3 Sending queue
- One email at a time with a random **30–90 s** gap and a **daily cap** per account (default 250 for Outlook.com, editable). Pause and resume.
- Sends go through the sender's own PC. Shared-mailbox sends go through any online PC signed in to that mailbox.

### 7.4 "Being contacted" locks
- Before sending, a PC marks the company **"being contacted by {user}"** and sends that to all peers. The other PCs skip it.
- If two PCs that were cut off from each other lock the same company, the second sender gets a warning when they sync. This is documented as a known edge case.

### 7.5 Replies and actions
- Each PC checks its own inbox(es) every 2–5 min.
- Replies are matched by **conversation ID**, with a fallback to sender address and domain. Messages are de-duplicated by Internet Message ID, because several PCs may check a shared mailbox.
- Opening a reply in the app marks it **read for everyone**: "Read by Anna · 14:32" shows on every PC.
- Actions on an opened email, each synced with user and time:
  - **Reply:** compose in the app and send from the user's Outlook in the same thread.
  - **Mark as potential sale.**
  - **Mark as not interested:** excluded from all future sends.
  - **Schedule another outreach:** date, time and template. It sends from the scheduler's PC, or from any online PC on the same shared mailbox. If no such PC is online, it sends when one comes back.

### 7.6 Pin status colours (all editable)
| Status | Default |
|---|---|
| Not contacted | 🔵 blue |
| Emailed | 🟢 green |
| Replied, unread | 🔴 red |
| Potential sale | 🟡 gold |
| Not interested | ⚪ grey |
| Scheduled | 🕒 clock badge on the pin |

### 7.7 Email panel (right side)
- Every conversation (sent and received), grouped by company. Filters by status, category and user, plus the live search.
- Read receipts, actions, and the compose and preview area.

## 8. News reel, reply tour, presence, leaderboard

### 8.1 News reel
- A scrolling bar like the one in Live Dashboard. Toggled from the left toolbar.
- Cycles through:
  - **On map: N · Reached: N · Replied: N**, overall and per visible category;
  - the **latest reply** (company, city, first line);
  - the current leaderboard leader.
- Follows the live search filter.

### 8.2 Reply tour (on/off toggle, personal)
- For each **unread** reply: zoom into its pin, hold, pan out to the world view, then fly to the next unread reply. Loop until none are unread.
- Opening a reply (read by anyone) removes it from every PC's tour.

### 8.3 Online users
- Top bar: "● 3 online: Anna, Mihai, Ion", from P2P heartbeats every few seconds.
- **Meeting status:** each PC reads its Outlook calendar (Graph `Calendars.Read` or COM) about once a minute. Others see "In a meeting until 15:00".
- During a meeting, that PC **pauses radio and YouTube** and resumes them afterwards. Auto-resume can be turned off.

### 8.4 Leaderboard
- Per user: emails sent, replies, potential sales and reply rate, for **Today / This week / All time**.
- Shown as a panel and in the news reel.

## 9. Cards and tools (carried over from Live Dashboard)

### 9.1 Left toolbar
🌐 Browser · 📻 Radio · 📰 News reel · ▣ New container (Focus area) · 🔍 Magnifier · 💬 Team chat (with unread badge)

### 9.2 Right-click cards
- **Right-click empty map:** the card menu at that point. It offers Note (**shared with the team**), Office / Client / Project, website, API and messaging cards, behaving as in Live Dashboard.
- Cards are map windows: move, resize, snap to corners, minimise to their pin, quick views on hover. Window state is personal.

### 9.3 Browser card
- **Tabs:** new tab ＋, close ✕, **reopen closed tab** (↶ and Ctrl+Shift+T), drag to reorder.
- Back, forward, reload, and an address bar that also searches.
- **Window controls:** ▁ minimise to a **tab on a strip along the bottom** (click to restore), □ maximise to fill the map, ✕ close.
- Each tab keeps its own logins (per-card session partition, as in Live Dashboard).

### 9.4 Radio
The radio towers and player from Live Dashboard, paused during meetings (§8.3).

### 9.5 Focus area (New container): personal
- A card holding a **second, smaller map** zoomed to one area: continent, sub-region, country, county, city, or a box drawn by hand.
- **Options panel on the right side of the card:**
  - area picker;
  - **database and category picker** (any of them, independent of the main map);
  - its own search filter and pin colours.
- **🔍 Magnifier:** click the button and the cursor becomes a magnifier. Click a country (or a city when zoomed in) and a Focus area card opens on that place, using the main map's current databases and filters.
- Pins inside a Focus card behave as on the main map (right-click for actions).

## 10. Team chat (everyone, no private messages)
- 💬 on the left toolbar opens a side panel. One team channel, synced over P2P.
- **Unread badge:** a count of messages the **local user** hasn't seen. It clears when they've been visible in the open panel. Tracked per PC.
- **Features:**
  - full emoji picker (search, recent, skin tones, `:shortcodes:`), with colour emoji;
  - **reactions** (who reacted shown on hover);
  - **reply to a message** (quote, click to jump);
  - **@mentions** with autocomplete, highlighting and a Windows notification;
  - edit and delete your own messages ("(edited)" shown; delete leaves a tombstone);
  - images and files by paste, drag or 📎, up to 25 MB, synced and shown inline;
  - `#Company` links that fly the map to the pin;
  - typing indicator, "seen by", search, and date separators;
  - Windows notifications (on/off).
- **Export:** all messages or a date range as HTML (images and emoji kept), PDF, TXT, CSV or JSON.

## 11. Colour schemes (personal)
- An editor for every colour:
  - map: land, water, borders, roads, labels, glow, grid;
  - the six pin status colours;
  - UI: panels, text, accents, news reel.
- **Presets:**
  - **World map (green)** and **World map (true black)**, from Live Dashboard.
  - **Avacone dark:** surface `#070e1c`, navy `#011432` / `#000c22` / `#0b2550`, gold `#b57d24`, gold light `#e0b56e`, ink `#d6dce5`, muted `#a9b4c5`, lines `#26364f`.
  - **Avacone light:** surface `#f5f6f7`, navy `#011432`, gold `#b57d24` / dark `#8a5c12`, ink `#1c2330`, muted `#4a5563`, lines `#e3e6ea`, gold tint `#fbf7ef`.
  - Avacone colours come from `D:\claude app\avacone-eu-redesign\src\app\globals.css`.
- Save, duplicate, import and export schemes as JSON.

## 11a. Installation and company-managed PCs
The PCs are company-enrolled. Users are currently local admins, but **the app must install and run without admin rights**.

| Requirement | Design |
|---|---|
| Install without admin | **Per-user installer** (electron-builder NSIS, `perMachine: false`, one-click): installs to `%LOCALAPPDATA%\Programs\Devils Detail`, Start-menu and desktop shortcuts in the user profile, no UAC prompt. |
| No install at all | A **portable .exe** build as a fallback. Data lives in `%APPDATA%\devils-detail\` either way. |
| Updates | Per-user auto-update (electron-updater) from a file share or GitHub release. No admin needed. |
| Nothing machine-wide | No services, drivers, HKLM registry keys, Program Files writes or firewall rule changes. Native modules (`better-sqlite3`) ship prebuilt inside the app. |
| Firewall without admin | Windows asks an admin to allow inbound connections, so the app must **not depend on inbound ports**. Hyperswarm connects outbound with UDP hole-punching. If the "Allow access" prompt is cancelled, sync still works. A blocked LAN shortcut only costs speed. |
| Outlook | Classic Outlook COM and Graph sign-in both run as the user with no admin. **Company tenant caveat:** Microsoft 365 tenants often block users from consenting to new apps. The Azure app registration may need **one-time admin consent from IT** (phase 3). The classic Outlook COM path is the fallback that needs no consent. |
| Code signing | Company endpoint policies (Intune, SmartScreen, AppLocker/WDAC) may warn about or block unsigned `.exe` files run from user folders. Sign the installer and app with a code-signing certificate if available. Otherwise IT may need to allow-list the app's hash or folder. |
| Tailscale fallback | Installing Tailscale **needs admin**. It's only an option on PCs where the user is admin. The normal path must work without it. |

**Acceptance:** a fresh install, launch, team join, sync and email send succeed under a **standard (non-admin) Windows account** with no UAC prompt.

## 12. Tech stack
| Area | Choice |
|---|---|
| Shell | Electron 33 (same as Live Dashboard) |
| Map | MapLibre GL JS + OpenFreeMap vector tiles |
| Local DB | SQLite via `better-sqlite3` (rebuilt for Electron) |
| P2P | Hyperswarm + an op-log replication protocol (HLC, last-writer-wins per field) |
| Excel | SheetJS (`xlsx` from cdn.sheetjs.com) |
| Postgres export | `pg` |
| PDF | Electron `printToPDF` |
| Mail and calendar | `@azure/msal-node` + Microsoft Graph; PowerShell COM bridge for classic Outlook |
| Secrets | Windows DPAPI (Electron `safeStorage`), as in Live Dashboard |
| AI | Anthropic SDK, Claude Haiku default (carried over) |
| Reused from Live Dashboard | Map look, news bar, radio, browser card, card windows, AI sign-in, launcher and packaging, crash log |

Data folder: `%APPDATA%\devils-detail\` (SQLite db, file store, settings).

## 13. Build phases
1. **Foundation:** scaffold the app, op-log and Hyperswarm sync, team key, usernames, online list, MapLibre map, Excel import, geocoding (shared cache), pins with category layers and clustering, live search.
2. **Data:** table editing and all exports; colour scheme editor with the Avacone presets.
3. **Outreach:** Outlook (Graph and COM), templates, sending queue, locks, reply checking, right-side email panel, read-for-everyone, reply actions, scheduling, leaderboard.
4. **Workspace:** left toolbar, right-click cards, shared notes, browser card, radio, news reel, reply tour, team chat with export.
5. **Finish:**
   - Focus area cards and the magnifier;
   - meeting status and media pause;
   - AI personalisation;
   - per-user installer, portable `.exe` and launcher (no admin, §11a);
   - smoke tests across 2 PCs (or 2 app instances with separate data folders).

## 14. Acceptance checks
- Importing `X.xlsx` on PC A creates category "X", and its pins appear on PC B within seconds.
- With A offline, B makes changes; A reconnects and both converge.
- A sent email turns the pin green on all PCs. A reply turns it red on all PCs. Opening it on B shows "Read by B" on A and removes it from A's reply tour.
- Two PCs never email the same company while connected.
- Search by continent, sub-region, country, county, city and address filters the map, panel and news reel live.
- Every export opens correctly: the xlsx in Excel, the `.sql` in psql, the `.db` in sqlite3.
- A calendar meeting shows the status on other PCs and pauses radio and YouTube locally.
- The chat badge counts unread messages until they're seen. The chat export contains every message with emoji.

## 15. Open items
- A **sample Excel file** (or anonymised rows) to fix the column mapping.
- **Environment (confirmed 2026-11-25):**
  - PCs are company-enrolled, but there's no structured IT policy beyond monitoring, so IT isn't asked or involved.
  - Users are their own admins.
  - Network restrictions are minimal.
  - Some devices may run under client-side or other-region policies (multinational).
- **Therefore:**
  - Default to the per-user installer with no admin (§11a).
  - Detect at runtime whether Graph sign-in or consent is blocked, and fall back to classic Outlook COM automatically.
  - Tailscale is allowed as a fallback, since users are admins.
  - Every route degrades gracefully on a locked-down device, with a clear message about what's blocked.
- The Azure app registration for Graph (walked through in phase 3).
- Final default email templates and unsubscribe wording per category.
