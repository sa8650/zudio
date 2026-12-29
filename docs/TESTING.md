# Testing

Run everything with `npm test`. The suite runs in Node with Vitest against a real D1 database (Wrangler's local emulation) migrated from the same files used in production.

| File | What it covers |
| --- | --- |
| `tests/smoke.test.ts` | The app starts, migrations apply, the catalog and checkout respond |
| `tests/journeys.test.ts` | 32 end-to-end journeys through the HTTP API (see below) |
| `tests/seo.test.ts` | Product page metadata, Product structured data, sale price in structured data, noindex 404s, sitemap and robots, favicon and site name from Site Settings |
| `src/__tests__/web.test.tsx` | Frontend: formatting and Dhaka dates, API error mapping, empty and error states, permission-based navigation, settings editors, price entry in taka, Site and Shop settings kept separate |

## Journeys covered

- Registration, emailed code, verification, login; wrong-password responses do not reveal accounts; forgot and reset password.
- Admin creates a product, publishes it, and it appears in the storefront; drafts stay hidden; stock cannot be edited from the product form; stock adjustments are logged and cannot go negative.
- Search, product page, add to cart, wishlist.
- Checkout: cash on delivery, stock decreases, staff are alerted; a total that does not match the server quote is refused.
- Order workflow: status moves, cash collection, shipment, delivered; the customer sees only customer-facing notes.
- Verified reviews: a non-buyer is refused, a buyer's review waits for approval, a duplicate is refused.
- Coupons: applied at checkout and refused on reuse.
- Logo and favicon changes appear in the public configuration; disabling cash on delivery removes it from checkout; a mobile wallet without a number is refused; a delivery fee change shows in the quote.
- Permissions: customers cannot open the console; a viewer cannot change settings or refund; customer data stays private; the last owner cannot be removed; error bodies reveal no internals.
- Guest checkout and order lookup with order number and phone.

## Not covered

- Real browser interaction (clicks, typing, layouts on phone and desktop). These were checked by building and reviewing the screens, not by automated browser tests.
- Real Brevo delivery and real bKash, Nagad, Rocket or bank payments. Email is captured in tests; payments are manual by design.
