# Push notifications on local staging

Use a separate Firebase project for staging. Register both variants of `uz.ailem.shop`
there and enable Cloud Messaging. The iPad needs a development-signed build with Push
Notifications and a development APNs key uploaded to this Firebase project.

Follow the [staging storefront rollout](staging-storefront.md) for migration order,
feature flags, and rollback. The regular local-staging harness can run the Next.js
app with the following environment variables. Supply the same local Supabase URL to
both the app and the sender.

| Variable | Value |
| --- | --- |
| `AILEM_STAGING_INBOX` | `1` to enable the local inbox and admin announcements |
| `AILEM_STAGING_PUSH` | `1` |
| `AILEM_STAGING_PUSH_DB_URL` | Local staging Supabase origin, normally `http://127.0.0.1:55721` |
| `NEXT_PUBLIC_SUPABASE_URL` | The same local Supabase URL |
| `SUPABASE_SERVICE_ROLE_KEY` | The local Supabase service role key |
| `AILEM_STAGING_FIREBASE_PROJECT` | Staging-only Firebase project ID |
| `GOOGLE_APPLICATION_CREDENTIALS` | Local path to the staging Firebase service-account credential |

Keep the credential in local protected storage. The last two variables are needed
only by the sender. Run the sender separately from the local web server so the web
server's external-network guard can remain enabled.

```sh
node scripts/staging-push.mjs
```

Add `--once` to send one batch and exit. For a supervised local test, use
`--once --access-token-stdin` and pipe a short-lived OAuth token from the signed-in
staging Firebase account into the sender. The sender checks for new unread inbox
alerts every 15 seconds. It checks for an active mobile session when claiming
and sending. Firebase receives generic notification text and the inbox ID used
by the signed-in app, with a delivery deadline no later than session expiry.
The sender retries temporary errors using the
database delivery lease. An acknowledgement lost after Firebase accepts a send can
cause a repeat; both platforms receive the same notification tag or collapse ID.

For the closed-app test, first sign in and enable the relevant categories on both
devices. Create an alert after registration. Use a synthetic staging order or
publish a staging-only sale in **Aksiyalar**.

## Back-in-stock alerts on staging

Apply `add-staging-customer-stock-alerts.sql` after the staging push migration.
Run the local API with `AILEM_STAGING_STOCK_ALERTS=1` and the Flutter debug app
with `--dart-define=AILEM_STAGING_STOCK_ALERTS=true`. Subscribe to a sold-out
variant on its product page and find it under **Profil → Ombor eslatmalari**.
For a push test, enable **Mahsulot yana omborda** under push settings before
restocking that variant. In-app alerts do not require push permission.

## Settings and account deletion on local staging

The Flutter profile links to **Sozlamalar**. Inbox choices use
`/api/me/notifications`; device choices use the push settings above.
For destructive account testing, apply
`supabase-migrations/add-staging-customer-account-deletion.sql` to local staging
and start the backend with `AILEM_STAGING_ACCOUNT_SETTINGS=1`. The Bearer-only
`DELETE /api/me/account` route is enabled only when Supabase also uses
`http://127.0.0.1:55721`. Use a disposable account.

An active order or held reservation returns `409 ACTIVE_ORDERS`. Outstanding
bonus debt returns `409 BONUS_DEBT`. Success removes the profile and revokes its
sessions. Order and financial ledger rows are retained for accounting and
refunds, with the order contact details removed. Private review photo files
that could not be removed are covered by the existing review-photo orphan cleanup.
