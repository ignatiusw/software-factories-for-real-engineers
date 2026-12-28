# A Refund deletes the Enrollment but keeps Progress

When an Admin approves a Refund Request for an individual Purchase, we delete the Student's Enrollment immediately (unless they also hold a claimed Seat on the course) and leave their Progress (lesson progress, quiz attempts, watch history) in place. Every access check asks only whether an Enrollment exists, so deleting it needs no change to any of them. Progress without an Enrollment is therefore deliberate, not orphaned data to clean up: it is the evidence behind the Admin's decision, and it stops a Student from resetting the refund limits by getting a Refund and buying the course again.

## Considered Options

- **Mark the Enrollment as ended**: keeps the enrollment and completion dates, but every access check would have to exclude ended Enrollments, and missing one would leave a refunded Student with access.
- **Delete Progress too**: gives a returning Student a clean start, but also a fresh refund allowance, and loses the evidence.

## Consequences

- The enrollment and completion dates are lost. The Purchase and Refund remain as the record of what happened.
- A Student who buys the course again picks up where they left off, and may already be past the refund limits.
