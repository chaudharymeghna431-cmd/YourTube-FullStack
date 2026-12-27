# Login security configuration

New or suspicious devices require an email sent through Resend before the
backend grants an application session. If the required settings are absent or
mail delivery fails, login is denied; no OTP is returned by the API or written
to logs.

Configure these values in the server's ignored `.env` file:

- `RESEND_API_KEY`: API key used to authenticate requests to Resend.
- `EMAIL_FROM`: sender address used for outgoing email.
- Verify the sender domain with Resend before production. Resend restricts
  unverified senders to test recipients; a verified domain is required to send
  production emails to arbitrary recipients.
- `OTP_HASH_SECRET`: at least 32 bytes of random secret material. Generate one
  locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `CLIENT_ORIGINS`: comma-separated exact frontend origins, such as
  `http://localhost:3000`; credentialed cookies are restricted to these origins.
- `COOKIE_SAME_SITE`: defaults to `lax`. Use `none` only when frontend and API
  are cross-site and both are served over HTTPS.
- Production cookies are marked `Secure`; local HTTP development keeps them
  non-secure unless `COOKIE_SECURE=true` is explicitly set.
- `TRUST_PROXY_HOPS`: set only to the number of trusted reverse proxies in
  front of Express. Leave unset when the API is directly exposed.

OTP codes expire after 10 minutes, can be sent at most three times per
30-minute window with a 60-second cooldown, and are limited to five attempts
per account per 30-minute window. IP-based limits also apply to sign-in,
resend, and verification requests (30, 10, and 15 per 15 minutes respectively)
and are stored in MongoDB. OTP hashes are HMAC-protected with
`OTP_HASH_SECRET`. Trusted-device
tokens and session tokens are random, HttpOnly cookies; only their hashes are
stored in MongoDB. Firebase token revocation is checked on protected routes.

There is no IP-geolocation provider configured in this project. Login records
store location as `null` rather than inferring or fabricating a city or country.

## Comments

Comment routes require the same verified Firebase identity and trusted-device
session as other protected account routes. Configure these optional values in
the server `.env` to enable provider-backed features:

- `GOOGLE_TRANSLATE_API_KEY`: enables Google Cloud Translation language
  detection when comments are created and on-demand comment translation.
  Without it, comments are stored with language `und`, and translation returns
  an explicit unavailable response.
- `COMMENT_ADMIN_EMAILS`: comma-separated email addresses allowed to review
  reports and moderate comments.
- `COMMENT_BLOCKED_TERMS` and `COMMENT_BLOCKED_LINK_HOSTS`: comma-separated
  terms and link hosts to reject. Unsafe URL schemes and common URL shorteners
  are blocked by default.
- `TURNSTILE_SECRET_KEY`: enables Cloudflare Turnstile verification for new
  comments and replies. The frontend additionally needs
  `NEXT_PUBLIC_TURNSTILE_SITE_KEY` to render its challenge.

Comment posting is rate-limited per account in MongoDB even when CAPTCHA is
not configured. Comment bodies are rendered as plain text; profanity filtering
is only available for the terms explicitly configured above, and link checks
cannot determine whether every arbitrary URL is malicious.
