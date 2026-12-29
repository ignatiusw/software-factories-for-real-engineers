// PROTOTYPE: the five agreed events, and how each one reads.
export type Kind = "question" | "reply" | "refund-requested" | "refund-approved" | "refund-declined" | "seat-claimed";
export type EventData = { kind: Kind; actor: string; subject: string; url: string; at: string };

const COPY: Record<Kind, { before: string; after?: string; cta: string }> = {
  question: { before: "asked a question in", cta: "Answer" },
  reply: { before: "replied in", cta: "See reply" },
  "refund-requested": { before: "requested a refund for", cta: "Review request" },
  "refund-approved": { before: "Your refund request was approved for", cta: "View course" },
  "refund-declined": { before: "Your refund request was declined for", cta: "See why" },
  "seat-claimed": { before: "claimed a seat on", cta: "View team" },
};

export function describe(data: EventData) {
  const copy = COPY[data.kind] ?? COPY.reply;
  // A decision is Cadence's, so it doesn't name the Admin.
  const actor = data.kind.startsWith("refund-") && data.kind !== "refund-requested" ? null : data.actor;
  return { actor, middle: copy.before, subject: data.subject, cta: copy.cta };
}
