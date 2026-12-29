import type {
  EmailCancellation,
  KnockGateway,
  OutgoingNotification,
  RowSearch,
} from "~/lib/knock-gateway.server";
import { toKnockMessage } from "~/lib/knock-workflows.server";

/** Someone's row in the bell, and the email that goes with it. */
type Row = {
  id: string;
  recipientId: number;
  workflow: string;
  data: Record<string, unknown>;
  seen: boolean;
  read: boolean;
  archived: boolean;
  cancellationKey?: string;
  emailCancelled: boolean;
};

/**
 * Stands in for Knock. Records every send, and can be told to refuse calls or
 * never answer. Tests swap it in by mocking "~/lib/knock-gateway.server".
 */
export function createTestKnockGateway() {
  const sent: OutgoingNotification[] = [];
  const rows: Row[] = [];

  /** Every call about rows starts here, so that it fails or hangs if told to. */
  async function callAboutRows() {
    gateway.rowCalls++;
    if (gateway.rowBehavior === "fail") throw new Error("Knock is down");
    if (gateway.rowBehavior === "hang") await new Promise<never>(() => {});
  }

  const gateway = {
    /** Every send tried, whether or not it was accepted. */
    sent,
    behavior: "accept" as "accept" | "fail" | "hang",
    async send(notification: OutgoingNotification) {
      sent.push(notification);
      if (gateway.behavior === "fail") throw new Error("Knock is down");
      if (gateway.behavior === "hang") await new Promise<never>(() => {});
      rows.push({
        id: `row-${rows.length + 1}`,
        recipientId: notification.recipient.id,
        ...toKnockMessage(notification, { idFor: String, urlFor: String }),
        seen: false,
        read: false,
        archived: false,
        emailCancelled: false,
      });
    },
    /** The rows of every accepted send. */
    rows,
    /** How finding and changing rows goes. `behavior` is only for sends. */
    rowBehavior: "accept" as "accept" | "fail" | "hang",
    rowCalls: 0,
    async findRows({ workflow, idName, id }: RowSearch) {
      await callAboutRows();
      return rows
        .filter(
          (row) => row.workflow === workflow && row.data[idName] === String(id)
        )
        .map((row) => row.id);
    },
    async markRowsAsRead(rowIds: string[]) {
      await callAboutRows();
      for (const row of rows) {
        if (rowIds.includes(row.id))
          Object.assign(row, { seen: true, read: true });
      }
    },
    async archiveRows(rowIds: string[]) {
      await callAboutRows();
      for (const row of rows) {
        if (rowIds.includes(row.id)) row.archived = true;
      }
    },
    /** How cancelling emails goes. */
    cancelBehavior: "accept" as "accept" | "fail" | "hang",
    async cancelEmails({ workflow, id }: EmailCancellation) {
      if (gateway.cancelBehavior === "fail") throw new Error("Knock is down");
      if (gateway.cancelBehavior === "hang") await new Promise<never>(() => {});
      for (const row of rows) {
        if (row.workflow === workflow && row.cancellationKey === String(id))
          row.emailCancelled = true;
      }
    },
    async getFeedAccess() {
      return null;
    },
  } satisfies KnockGateway & Record<string, unknown>;

  return gateway;
}
