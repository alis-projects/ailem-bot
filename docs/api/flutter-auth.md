# Flutter customer authentication

Use Telegram Login for Android or iOS to request the `openid profile phone` scopes. With consent, Ailem fills an empty profile phone from the verified Telegram number. An existing delivery number takes priority. Mobile Telegram sign-in requires a signed phone_number and phone_number_verified set to true, even for returning customers. Website login remains independent of the phone. Configure the same Telegram bot as the website in BotFather, including the Android and iOS app settings. The website uses the same Client ID with its own secret (`TELEGRAM_OIDC_CLIENT_SECRET`), which the app does not need. Send the SDK's `id_token` to Ailem over HTTPS. Ailem uses the numeric Telegram account ID in the signed `id` claim to match the website account.

Set `TELEGRAM_OIDC_CLIENT_ID` to the BotFather Client ID in the server's runtime environment. The server verifies the Telegram issuer, signature (RS256), Client ID and token age (up to five minutes). Ailem uses the existing `CUSTOMER_SESSION_SECRET` to sign its own sessions. Apply [the mobile sessions migration](../../supabase-migrations/add-customer-mobile-sessions.sql) before enabling the Flutter endpoint. Browser sign-in and logout continue to use the existing cookie.

## Sign in

`POST /api/auth/telegram-app-login` with `Content-Type: application/json`.

```json
{ "idToken": "<Telegram ID token>" }
```

A successful response returns HTTP 200 and includes `access_token`, `token_type: "Bearer"`, `expires_in: 86400` (seconds) and the customer profile in `user`. Each Telegram ID token can be exchanged once. If the exchange response is lost, restart Telegram sign-in.

| HTTP status | Meaning |
| --- | --- |
| 400 | Missing or malformed request body |
| 401 | Invalid, expired or already exchanged Telegram ID token |
| 403 | `TELEGRAM_PHONE_REQUIRED` — ask the customer to retry and share their number in Telegram |
| 429 | Too many attempts |
| 503 | Sign-in is disabled or temporarily unavailable |

## Use the session

Send `Authorization: Bearer <access_token>` on customer API requests, such as `GET /api/me`. Store the token in platform secure storage. Keep tokens out of URLs and logs. When both credentials are present, the Authorization header controls authentication. A failed Bearer check returns the route's usual unauthenticated response.

## Sign out

`POST /api/auth/logout` with the same Authorization header. HTTP 200 means the session is revoked, including if it was already revoked. Other sessions for the same account remain active. Clear the local token after HTTP 200 or 401 (invalid or expired token). After HTTP 503, retain the token in secure storage and retry logout.

[Telegram Login documentation and native SDKs](https://core.telegram.org/bots/telegram-login)
