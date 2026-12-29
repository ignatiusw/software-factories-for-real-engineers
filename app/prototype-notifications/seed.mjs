// PROTOTYPE: sends sample events through Knock's development environment, oldest first.
// Safe to re-run: it archives what's there before sending.
import Knock from "@knocklabs/node";
const knock = new Knock({ apiKey: process.env.KNOCK_API_KEY });
const feed = process.env.KNOCK_FEED_CHANNEL_ID;
const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
const L3 = "/courses/introduction-to-typescript/lessons/3";
const ev = (hours, kind, actor, subject, url) => ({ kind, actor, subject, url, at: ago(hours) });

// [person, how many of the newest stay unread, events oldest first]
const people = [
  [5, 3, [
    ev(290, "reply", "Sarah Chen", "What is TypeScript?", "/courses/introduction-to-typescript/lessons/1"),
    ev(170, "reply", "James Park", "Primitive Types", "/courses/introduction-to-typescript/lessons/4"),
    ev(75, "reply", "Sarah Chen", "Your First TypeScript Program", `${L3}#comment-2`),
    ev(26, "refund-declined", "Alex Rivera", "Building REST APIs with Node.js", "/courses/building-rest-apis-with-nodejs"),
    ev(3, "reply", "Olivia Martinez", "Your First TypeScript Program", `${L3}#comment-16`),
    ev(0.2, "reply", "Sarah Chen", "Your First TypeScript Program", `${L3}#comment-17`),
  ]],
  [2, 4, [
    ev(200, "question", "Olivia Martinez", "Function Types", "/courses/introduction-to-typescript/lessons/8#comment-4"),
    ev(98, "question", "Sophia Davis", "Arrays and Tuples", "/courses/introduction-to-typescript/lessons/5#comment-5"),
    ev(30, "reply", "Emma Wilson", "Your First TypeScript Program", `${L3}#comment-3`),
    ev(9, "question", "James Park", "Primitive Types", "/courses/introduction-to-typescript/lessons/4#comment-6"),
    ev(2, "question", "Sophia Davis", "Installing and Configuring TypeScript", "/courses/introduction-to-typescript/lessons/2#comment-10"),
    ev(0.5, "question", "Emma Wilson", "Your First TypeScript Program", `${L3}#comment-1`),
  ]],
  [1, 2, [
    ev(120, "refund-requested", "Liam Thompson", "Practical Data Visualisation", "/admin/refunds"),
    ev(20, "refund-requested", "Emma Wilson", "Building REST APIs with Node.js", "/admin/refunds"),
    ev(1, "refund-requested", "Bossy McBossface", "Shipping with Docker and Kubernetes", "/admin/refunds"),
  ]],
  [10, 11, [
    ev(240, "refund-approved", "Alex Rivera", "Practical Data Visualisation", "/courses/practical-data-visualisation"),
    ...["Ava Nakamura", "Noah Blackwood", "Liam Thompson", "Sophia Davis", "James Park", "Olivia Martinez",
      "Emma Wilson", "Mia Fischer", "Lucas Romero", "Isla Byrne", "Ethan Cole", "Zara Malik"]
      .map((name, i) => ev(30 - i * 2.4, "seat-claimed", name, "Introduction to TypeScript", "/team")),
  ]],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const entries = async (id) =>
  (await knock.get(`/v1/users/${id}/feeds/${feed}`, { query: { page_size: 50 } })).entries;

await Promise.all(people.map(async ([person, unread, events]) => {
  const id = `proto-bell-${person}`;
  await knock.users.update(id, {});
  const old = (await entries(id)).map((e) => e.id);
  if (old.length) await knock.messages.batch.archive({ message_ids: old });
  for (const data of events) {
    await knock.workflows.trigger("new-reply", {
      recipients: [{ id }],
      data: { ...data, replier_name: data.actor, lesson_title: data.subject },
    });
    await sleep(1500); // keeps the feed in order
  }
  await sleep(4000);
  const now = await entries(id);
  const read = now.slice(unread).map((e) => e.id);
  if (read.length) {
    await knock.messages.batch.markAsSeen({ message_ids: read });
    await knock.messages.batch.markAsRead({ message_ids: read });
  }
  console.log(id, `${now.length}/${events.length} arrived, ${unread} left unread`);
}));
