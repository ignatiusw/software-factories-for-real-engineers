import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Liquid } from "liquidjs";
import { marked } from "marked";
import { z } from "zod";
import { createKnockGateway } from "~/lib/knock-gateway.server";
import type { NotificationEvent } from "~/lib/notification-events";
import { ALL_SETTINGS, fakeKnock } from "~/test/fake-knock";

// Reads the files in knock/ and fills in their templates, for checking them
// against what the code sends. LiquidJS isn't the library Knock uses, so this
// doesn't prove that Knock accepts them.

const KNOCK_FOLDER = path.resolve(import.meta.dirname, "../../knock");

const stepSchema = z.object({
  ref: z.string(),
  type: z.string(),
  channel_key: z.string().optional(),
  settings: z.record(z.unknown()).optional(),
  channel_overrides: z.record(z.unknown()).optional(),
  template: z
    .object({
      subject: z.string().optional(),
      action_url: z.string().optional(),
      "markdown_body@": z.string().optional(),
      "html_body@": z.string().optional(),
      "text_body@": z.string().optional(),
      settings: z.object({ layout_key: z.string() }).optional(),
    })
    .optional(),
});

const workflowSchema = z.object({
  name: z.string(),
  settings: z.object({ override_preferences: z.boolean() }),
  steps: z.array(stepSchema),
});

const layoutSchema = z.object({
  "html_layout@": z.string(),
  "text_layout@": z.string(),
});

type Data = Record<string, unknown>;

const read = (...parts: string[]) =>
  readFileSync(path.join(KNOCK_FOLDER, ...parts), "utf8");

export const workflowKeys = () =>
  readdirSync(path.join(KNOCK_FOLDER, "workflows")).sort();

export const readWorkflow = (key: string) =>
  workflowSchema.parse(JSON.parse(read("workflows", key, "workflow.json")));

/** What the real gateway sends Knock for an event. Needs a seeded prefix. */
export async function sendToKnock(event: NotificationEvent) {
  const knock = fakeKnock();
  await createKnockGateway(ALL_SETTINGS).send({
    ...event,
    idempotencyKey: "key",
    recipient: { id: 1, email: "maya@example.com" },
  });
  return knock.trigger;
}

/** An email's text, with <link> for the link that turns the emails off. */
export const withoutLink = (text: string | undefined) =>
  text
    ?.trim()
    .replace(/https:\/\/cadence\.test\/turn-off-emails\/\S+/, "<link>");

/**
 * After a batch, Knock cuts long text in `data`, but not in `activities`:
 * https://docs.knock.app/designing-workflows/batch-function
 */
const cutAsKnockDoes = (data: Data): Data =>
  Object.fromEntries(
    Object.entries(data).map(([name, value]) => [
      name,
      typeof value === "string" ? value.slice(0, 256) : value,
    ])
  );

/**
 * Fills in every template of a workflow. Throws if one uses something that
 * isn't in the data. Pass several events' data, oldest first, to see them
 * grouped. `knockEscapes` is for if Knock turns out to escape values itself.
 */
export function renderWorkflow(
  key: string,
  events: Data[],
  { knockEscapes = false } = {}
) {
  const plain = new Liquid({ strictVariables: true, strictFilters: true });
  const engine = knockEscapes
    ? new Liquid({
        strictVariables: true,
        strictFilters: true,
        outputEscape: "escape",
      })
    : plain;
  const scope = {
    data: events.at(-1),
    activities: events.slice(0, 10),
    total_activities: events.length,
  };
  const { steps } = readWorkflow(key);
  const batchIndex = steps.findIndex((step) => step.type === "batch");

  return steps.map((step, index) => {
    const isAfterBatch = batchIndex !== -1 && index > batchIndex;
    const stepScope = isAfterBatch
      ? { ...scope, data: cutAsKnockDoes(events.at(-1) ?? {}) }
      : scope;
    const fill = (text: string): string =>
      engine.parseAndRenderSync(text, stepScope);
    const { template } = step;
    const body = (name?: string) =>
      name === undefined ? undefined : fill(read("workflows", key, name));
    const html = body(template?.["html_body@"]);
    const text = body(template?.["text_body@"]);
    const row = body(template?.["markdown_body@"]);

    const layoutKey = template?.settings?.layout_key;
    const layout =
      layoutKey === undefined
        ? undefined
        : layoutSchema.parse(
            JSON.parse(read("layouts", layoutKey, "layout.json"))
          );
    const inLayout = (file: string | undefined, content: string | undefined) =>
      layoutKey === undefined || file === undefined || content === undefined
        ? content
        : String(
            plain.parseAndRenderSync(read("layouts", layoutKey, file), {
              content,
            })
          );

    return {
      ref: step.ref,
      type: step.type,
      subject:
        template?.subject === undefined ? undefined : fill(template.subject),
      actionUrl:
        template?.action_url === undefined
          ? undefined
          : fill(template.action_url),
      html: inLayout(layout?.["html_layout@"], html),
      text: inLayout(layout?.["text_layout@"], text),
      /** A bell row, as the HTML that Knock turns its Markdown into. */
      row: row === undefined ? undefined : marked.parse(row, { async: false }),
      overrides: Object.fromEntries(
        Object.entries(step.channel_overrides ?? {}).map(([name, value]) => [
          name,
          typeof value === "string" ? fill(value) : value,
        ])
      ),
    };
  });
}
