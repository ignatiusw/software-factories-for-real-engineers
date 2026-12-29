# PROTOTYPE: throwaway, never merge

**Question:** where does the bell go, and what does the list look like?

**Answer:** A, with B's red badge (already applied to A here).

Three variants in the real app shell, switched with `?variant=` (or the pink bar, or arrow keys).
All read the same Knock feed.

| Variant | Bell | List opens as | How much is Knock's | Read when |
| --- | --- | --- | --- | --- |
| A | Icon beside the Cadence logo | Popover | Bell, list and rows, recoloured | You click one. Opening clears the badge |
| B | Icon in a new top bar | Side panel that stays open | List frame; our header and rows | You click one, or its tick. Opening changes nothing |
| C | "Notifications" row in the nav | Its own page | Data only; all our markup | You open the page |

Run from this worktree with Node 26: `npm run dev -- --port 5200`, then open `/courses?variant=A`.
Fill the feeds with sample data: `node --env-file=.env app/prototype-notifications/seed.mjs`.

Use DevUI to switch person: Emma (replies, a declined refund), Sarah (questions), Alex (refund
requests), Bossy (12 claimed seats, an approved refund), James (empty).

Shortcuts: the sample wording is drawn in the browser from `kind`, not by Knock workflows; sample
times are made up; feeds aren't secured; only posting a real Reply sends a real event.
