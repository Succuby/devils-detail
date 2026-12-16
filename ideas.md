# Devil's Detail — saved ideas

Ideas discussed but not built yet. Nothing here is in the app.

## Connection lines between database entries (saved 2026-11-27)

**Goal:** pin offices on the map (as in Live Dashboard) and draw connection lines between database entries. A connection is written to the database, comes back after a reload, and syncs to every teammate.

**Already in the app (v0.2.0):**
- Shared office pins: right-click the map → 🏢 *Office (shared)*. Saved and synced as a `card`.
- Links between offices, clients and projects (the card's "Linked to" list, `renderer/wins.js` `buildShared`), drawn as dashed lines (layer `dd-links`, `renderer/wins.js` ~line 160). Saved and synced.

**Missing:**
- Links to **companies** (database rows). Links can only point to other cards.
- Safe merging. `card.links` is one list where the last save wins (LWW), so two people editing it while offline lose each other's links.

**Planned design:**
1. New synced entity `link` (one record per connection): id, `a`, `b` (company or card ids), `createdBy`, `createdAt`, `_deleted`. Written through `store.write` like other entities, so it persists and syncs live, and offline PCs catch up later. Concurrent adds never clash.
2. Making a link: a 🔗 *Connect* button on office and company cards, or right-click a pin → *Connect to…*, then click the target pin. Esc cancels.
3. On the map: click a line to see who made it and when, with a Delete option. Company cards get a "Connected to" list.
4. Edge cases: if a company is deleted or merged on re-import, its lines are hidden (not lost). Lines go to the real pin location even inside clusters.
5. Move the existing `card.links` to `link` records so all connections work the same way.

**Open question:** should connections carry a label (e.g. "supplier", "contacted via") or be plain lines?
