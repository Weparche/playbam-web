# VidimoSe party pilot

This branch is disabled by default and does not change the public venue directory,
legacy demo, visitor invitations, existing D1 binding, or billing. It introduces
`/partner/radni-dan` and an isolated `/api/party-pilot/*` API. No real data is needed
for the test suite. Do not copy production data into a preview.

## Included

- Server-side membership and roles via verified existing VidimoSe accounts. Owners book a phone reservation and assign
  staff on their own venue. Staff see only their assigned events, without parent
  contact or payment details, and can update preparation.
- An atomic SQLite overlap constraint considers alternative package durations and
  cleanup in the same room. The catalog reads the same occupied intervals.
- Quotes are based on stored packages, guest counts and extras in integer cents.
  A phone booking secures time but does **not** record any payment.
- Owners can open the existing invitation editor with the place, address, date,
  start and end populated. The link carries no child's name or parent data.
  Nothing is automatically published or sent.
- Isolated database binding `PARTY_PILOT_DB`. All routes fail closed unless
  `PARTY_PILOT_ENABLED=true`. No binding or flag is included in deployment config.

## Local verification

```sh
node --test tests/party-pilot.node.mjs
npm run build
npx playwright install chromium
node tests/party-pilot-browser.mjs
```

The test uses Node 24's in-memory SQLite and the actual SQL and request handler.
It is not a D1 edge deployment. Use a separate preview D1 to run the same venue,
role and booking scenarios before enabling a real venue.

## Operator provisioning and release gates

1. Set up a **separate** preview D1, apply `functions/pilot/001-pilot.sql`, `002-payment-bridge.sql`, `003-member-email.sql` and `004-rsvp-snapshot.sql` in order, and
   provision a synthetic venue, slot schedule, packages and staff. Set each
   member's verified VidimoSe email and enable `PARTY_PILOT_ACCOUNTS` only for
   that isolated preview. The server verifies the existing account via
   `/api/auth/me` and resolves venue/role from its own database, never from
   browser claims. New staff can use the existing OTP endpoints without
   creating a family profile. Code login is off unless separately set to true
   and is reserved for synthetic fixtures (use a unique random code digest per
   row, with no known plaintext when OTP is the only mode). Do not carry real
   data or credentials into test runs.
2. Keep the legacy `PARTNER_DB` out of this pilot. Do not put live data in that
   route until independent authenticated tenant scoping is verified.
3. Before any anonymous hold is routable, add abuse/rate controls and a verified
   venue checkout contract. Existing NEPAR Billing Studio checkout only
   accepts its own products and return origins; do not reuse it with a fake SKU.
   A test-only bridge is present; it requires an explicitly enabled test origin,
   approved Worker service binding `PARTY_PILOT_BILLING` and a rate-limit binding.
   The service must implement `POST /v1/party/checkout` (idempotent by venue and
   booking) and `POST /v1/party/status` (trusted provider readback, not browser
   input); see `functions/pilot/checkout.mjs` for the request/response contract.
   No real Billing endpoint exists for this contract yet. The local tests fake
   only that adapter; never deploy the fake. Add independent reconciliation for
   completed payments when the browser never returns.
   Determine which legal entity takes the deposit and issues the receipt first.
   Use provider test mode and verified payment readback (booking ID, amount,
   currency, venue/merchant, environment and provider payment ID). Do not use
   a browser return, screenshot, checkbox, or price from the client as proof.
   Define handling for payment received after expiry without ever stealing a
   reassigned room. Test payment failure, expiry, duplication, replay, and refund.
4. In the paid test receipt, the booking guardian can explicitly link a matching
   published invitation. The server verifies their account, booking e-mail,
   invitation ownership, date/time/place and the upstream host summary before
   storing only aggregate response counts and last-sync time. The organizer
   can refresh the snapshot; automatic synchronization would require a
   dedicated upstream event contract. Personalized songs/videos are a
   later add-on, after a confirmed booking.
5. Pilot acceptance: two guests cannot hold overlapping slots, failed/expired
   holds free the room, owner and staff views have separate permissions, and
   a confirmed payment is reconciled exactly once. Roll back by disabling
   the isolated feature flag, not by dropping the database.
