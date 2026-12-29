# Zudio

A single-vendor electronics store for Bangladesh: new and used smartphones, laptops, gadgets, phone accessories, and laptop and computer accessories.

- **Storefront:** catalog with new and used condition, variants, search, cart, checkout (guest and registered), wishlist, verified-purchase reviews, coupons and promotions.
- **Payments:** cash on delivery, bKash, Nagad, Rocket and bank transfer. Manual payments are recorded as pending until staff verify them. Nothing is marked paid automatically.
- **Management console:** products, inventory, orders, payments, returns and refunds, customers, marketing and content, reviews and support, team and roles with audit log, Site Settings, Shop Settings, and system health.
- **Search and social:** server-rendered titles, canonical URLs, Open Graph, Product structured data, sitemap and robots.txt. Unknown or unpublished product slugs return 404 with noindex.

## Stack

React 19, Vite, Tailwind CSS, Hono on a Cloudflare Pages Function, one D1 database (binding `DB`), one R2 bucket (binding `STORAGE`), Brevo for email, Vitest for tests, and GitHub Actions for build, typecheck, migration check and tests. Deployment is done by Cloudflare Pages from the `main` branch, not by GitHub Actions.

## Local development

```bash
npm ci
cp .dev.vars.example .dev.vars   # then fill in SESSION_SECRET and ADMIN_SETUP_TOKEN
npm run db:migrate:local         # creates the local D1 schema
npm run db:seed:demo             # optional: draft demo products in the local database
npm run dev                      # builds, then serves the site with wrangler pages dev on port 8788
```

Without `BREVO_API_KEY`, verification codes are printed in the terminal instead of being emailed.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run build` | Typecheck (frontend and server) and build the site into `dist` |
| `npm run typecheck` | Typecheck only |
| `npm test` | Vitest: backend journeys, SEO, and frontend unit tests |
| `npm run check:migrations` | Replays every migration on an empty SQLite database and enforces the migration rules |
| `npm run db:migrate:local` | Applies migrations to the local D1 database |
| `npm run db:seed:demo` | Adds demo brands and draft products to the local database only |

## Documentation

- [Cloudflare setup (manual, dashboard)](docs/CLOUDFLARE-SETUP.md): Pages project, bindings, secrets, Brevo, first owner.
- [Deployment and migrations](docs/DEPLOYMENT.md): how a release goes live, applying migrations safely, rollback.
- [Testing](docs/TESTING.md): what each test suite covers and how to run it.

## Limitations

- Demo seed data does not upload product photos. Publishing needs at least one photo, so add photos from the console.
- Payments are manual: a bKash, Nagad, Rocket or bank payment is confirmed only when staff verify it. There is no payment gateway.
- Courier tracking links are stored per courier in Shop Settings. Live courier APIs are not connected.
- Frontend tests check components and logic without a browser. End-to-end browser testing is not part of the suite.
