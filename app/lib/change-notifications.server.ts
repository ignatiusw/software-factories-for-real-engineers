import { NotificationType } from "~/db/schema";
import { knockGateway, type RowSearch } from "~/lib/knock-gateway.server";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";

// ─── Changing notifications already sent ───
// Tried once, in the background. The event it follows stands either way.

/**
 * Marks a decided refund request as read in every admin's bell, without making
 * the caller wait. Never throws.
 */
export function markRefundRequestAsReadInBackground(refundId: number) {
  markRefundRequestAsRead(refundId).catch((error: unknown) => {
    console.error(
      `[notification] Could not mark refund request ${refundId} as read:`,
      error
    );
  });
}

async function markRefundRequestAsRead(refundId: number) {
  await changeRowsAbout(
    {
      workflow: WORKFLOWS[NotificationType.RefundRequest],
      idName: "refund_request_id",
      id: refundId,
    },
    (rowIds) => knockGateway.markRowsAsRead(rowIds)
  );
}

const COMMENT_WORKFLOWS = [
  WORKFLOWS[NotificationType.NewQuestion],
  WORKFLOWS[NotificationType.NewReply],
];

/**
 * Takes a deleted comment out of everyone's bell and any email still waiting,
 * without making the caller wait. Never throws. Notifications about its Replies
 * stay.
 */
export function withdrawCommentInBackground(commentId: number) {
  withdrawComment(commentId).catch((error: unknown) => {
    console.error(
      `[notification] Could not fully withdraw comment ${commentId}:`,
      error
    );
  });
}

async function withdrawComment(commentId: number) {
  // Each on its own, so that one failing doesn't stop the others.
  const results = await Promise.allSettled(
    COMMENT_WORKFLOWS.flatMap((workflow) => [
      knockGateway.cancelEmails({ workflow, id: commentId }),
      changeRowsAbout(
        { workflow, idName: "comment_id", id: commentId },
        (rowIds) => knockGateway.archiveRows(rowIds)
      ),
    ])
  );
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : []
  );
  if (errors.length > 0) {
    throw new AggregateError(errors, `${errors.length} calls to Knock failed`);
  }
}

/** Finds everyone's bell rows about something, and changes any there are. */
async function changeRowsAbout(
  search: RowSearch,
  change: (rowIds: string[]) => Promise<void>
) {
  const rowIds = await knockGateway.findRows(search);
  if (rowIds.length > 0) await change(rowIds);
}
