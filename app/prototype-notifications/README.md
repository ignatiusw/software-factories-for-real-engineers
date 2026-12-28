# PROTOTYPE: throwaway, never merge

**Question:** do we build the in-app part of Notifications ourselves, or buy it?

Three versions of the bell in the existing sidebar, switched with `?variant=`. Every Reply is sent to both backends.

| Variant | Stores the feed | Draws the feed | Files only it needs |
| --- | --- | --- | --- |
| A | Our own SQLite table | Our own list | `build.server.ts`, `own-bell.tsx` |
| B | Knock | Knock's React package, in the browser | `knock-send.server.ts`, `knock-bell.tsx`, `knock-theme.css` |
| C | Knock | Our own list, fetched by our loader | `knock-send.server.ts`, `knock-read.server.ts`, `own-bell.tsx` |

Run from this worktree with Node 26: `npm run dev -- --port 5199`, then open
`/courses/introduction-to-typescript/lessons/3?variant=A`.

Shortcuts: the table is created on first use with no migration, email goes only to Resend's test
address, ended Enrollments aren't checked, and only Replies notify, not new Questions.
