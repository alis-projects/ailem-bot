# Flutter storefront rollout on local staging

Use the local Supabase database with the existing website migrations, including
the mobile sessions, Payme refund and bonus debt, variant inventory, and
customer referral attribution migrations. A fresh staging database must have
the website migrations applied through the branch's `main` base.

## Apply and verify

1. Keep the feature flags below unset. If upgrading an existing staging
   instance, stop the Firebase sender and disable the flags first.
2. Apply the SQL files in the order listed below. Each has a transaction.
   The first-purchase migration checks the current `fulfill_order` definition
   before editing it. A failed check requires a review of the actual function.
3. Start the staging API. With the flags off, inbox, support, announcements and
   addresses should return 404 before authenticating or querying the database.
4. Enable the flags for the features under test and start the Flutter debug
   build. Start the Firebase sender last. For sender configuration, see
   [staging push](staging-push.md).

| Order | Apply from `supabase-migrations/` | Rollback from the same folder |
| --- | --- | --- |
| 1 | `add-customer-notification-inbox.sql` | `rollback-customer-notification-inbox.sql` |
| 2 | `add-staging-customer-push.sql` | `rollback-staging-customer-push.sql` |
| 3 | `add-staging-customer-stock-alerts.sql` | `rollback-staging-customer-stock-alerts.sql` |
| 4 | `add-customer-google-login.sql` | `rollback-customer-google-login.sql` |
| 5 | `add-customer-addresses.sql` | `rollback-customer-addresses.sql` |
| 6 | `add-staging-customer-account-deletion.sql` | `rollback-staging-customer-account-deletion.sql` |
| 7 | `add-customer-referral-bonus-total.sql` | `rollback-customer-referral-bonus-total.sql` |
| 8 | `limit-referral-bonus-to-first-purchase.sql` | `rollback-referral-bonus-to-first-purchase.sql` |

| Feature | Server setting | Flutter debug setting |
| --- | --- | --- |
| Inbox, app support, and admin announcements | `AILEM_STAGING_INBOX=1` and a loopback Supabase URL | Configure the local API URL |
| Saved addresses | `AILEM_STAGING_ADDRESSES=1` and a loopback Supabase URL | `AILEM_SAVED_ADDRESSES=true` when testing saved addresses |
| Stock alerts | `AILEM_STAGING_STOCK_ALERTS=1` with the local inbox enabled | `AILEM_STAGING_STOCK_ALERTS=true` |
| Push, account deletion, referrals, and Google sign-in | Set each feature's existing staging flag as needed | See [staging push](staging-push.md) and the Flutter README |

To deliver app support messages through Telegram, configure
`AILEM_STAGING_SUPPORT_BOT_TOKEN`, `AILEM_STAGING_SUPPORT_ADMIN_CHAT_ID`, and
`AILEM_STAGING_SUPPORT_WEBHOOK_SECRET` for a separate staging bot and the
staging admin's private chat.
Register that bot's webhook against the staging `/api/support/webhook`. The
account thread ID is in the forwarded message so the admin can use Reply.
The local network guard can stub outgoing Telegram requests during tests.

## Rollback

Stop the Firebase sender, disable the affected flags, and roll back the SQL
files in reverse order. The rollback files preserve feature records, revoke
backend access where needed, and restore replaced RPCs. Reapplying the forward
SQL re-enables access. Account deletion already completed on staging cannot
be undone by a schema rollback. Recorded referral awards remain available for
refund reconciliation.

## Account deletion and payment refunds

An active order or a held reservation blocks account deletion with
`ACTIVE_ORDERS`. A positive outstanding bonus debt blocks it with
`BONUS_DEBT`. Resolve that debt through the existing accounting workflow
before retrying deletion.

The order and payment identifiers remain after a successful deletion so a
later Payme refund can still be processed. Existing refund logic skips bonus
balance adjustments for a deleted profile. It continues to handle a still
active referrer's recorded award. A refund does not recreate the deleted
customer or write a new bonus debt for that customer.
