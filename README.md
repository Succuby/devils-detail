# Devil's Detail

A Windows app for B2B outreach teams. Import Excel lists of businesses, see every company on a zoomable world map, email them one at a time from your own Outlook account, and track the replies, all shared live with your team **with no server**: the PCs sync peer to peer and each one is a full backup.

## Install

Download **`Devils-Detail-Setup-0.2.0.exe`** from [Releases](../../releases) and run it. One-click, per user, no admin.
It isn't code-signed, so Windows SmartScreen may say "unknown publisher": choose **More info → Run anyway**.

## What it does

- **Map the businesses**: each Excel file becomes a category; companies are geocoded onto a MapLibre / OpenFreeMap world map with live search by region, city, business type, status and who contacted them.
- **Outreach**: Microsoft 365 / Outlook.com (Graph sign-in), classic Outlook, or a test mailbox. Shared templates, a sending queue (one at a time, random 30–90 s gap, daily cap, review each email, optional AI drafts), required unsubscribe line, do-not-contact handling.
- **Replies**: conversations by company, read receipts across the team, potential sale / not interested / schedule follow-up, pin colours by status.
- **Team sync without hosting**: Hyperswarm peer-to-peer (LAN or internet, encrypted), a shared team key, SQLite op-log with last-writer-wins merging; offline PCs catch up when they reconnect. "Being contacted" locks stop two people emailing the same company.
- **Team tools**: chat with mentions, reactions and files, news reel, reply tour, online list and leaderboard.
- **Edit and export**: table editing with undo; export to Excel, CSV, SQL, MySQL, PostgreSQL, SQLite, JSON or PDF.

## Build from source

```
cd app
npm install
npm start            # run
npm run dist         # → app\dist\Devils-Detail-Setup-<version>.exe
```

More detail: [`app/README.md`](app/README.md). Full spec: [`prd.md`](prd.md). Saved ideas: [`ideas.md`](ideas.md).

## License

MIT, © 2026 Tomoroga Cezar-Severus. See [LICENSE](LICENSE).
