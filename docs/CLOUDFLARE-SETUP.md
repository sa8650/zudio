# Cloudflare setup (manual)

These steps are done once in the Cloudflare dashboard. Account IDs, database IDs, bucket IDs, API tokens and secrets are never written to this repository or to `wrangler.toml`. The repository's `wrangler.toml` only declares the bindings for local development.

## 1. Create the resources.

1. **D1 database.** Workers & Pages → D1 → Create database. Any name, for example `zudio-prod`.
2. **R2 bucket.** R2 → Create bucket. Any name, for example `zudio-media`. Keep it private; the app serves files through `/media/*`.
3. **Brevo.** Create a Brevo account and an API key (SMTP & API → API keys). Verify the sender email address or domain in Brevo first; Brevo rejects mail from unverified senders.

## 2. Create the Pages project

1. Workers & Pages → Create → Pages → Connect to Git → select `sa8650/zudio`.
2. Build settings:
   - **Production branch:** `main`
   - **Framework preset:** None
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Environment variables (Build) → add `NODE_VERSION` = `22`.
4. Settings → Builds & deployments → **Preview deployments: None** (preview deployments are disabled).

## 3. Bindings (Settings → Bindings / Functions)

Add these under **Production** (leave Preview empty):

| Type | Variable name | Resource |
| --- | --- | --- |
| D1 database | `DB` | the database from step 1 |
| R2 bucket | `STORAGE` | the bucket from step 1 |

## 4. Variables and secrets (Settings → Environment variables, Production)

| Name | Type | Value |
| --- | --- | --- |
| `APP_ENVIRONMENT` | Variable | `production` |
| `PASSWORD_HASH_PROFILE` | Variable | `standard` on a paid Workers plan. Leave unset on the free plan. |
| `SESSION_SECRET` | Secret | At least 32 random characters. Keep a copy. It keys sign-in sessions, one-time codes and guest order links, so changing it signs everyone out and breaks links and codes in progress. |
| `BREVO_API_KEY` | Secret | The Brevo API key from step 1 |
| `ADMIN_SETUP_TOKEN` | Secret | At least 16 random characters. Needed only to create the first owner. Delete it afterwards. |

Generate random values with a password manager or `openssl rand -base64 48`.

## 5. Apply the database schema

Migrations are not applied automatically. See [DEPLOYMENT.md](DEPLOYMENT.md#applying-migrations). Apply all migrations to the production D1 database before the first visit.

## 6. Create the first owner

1. Open `https://<your-domain>/setup`.
2. Enter the `ADMIN_SETUP_TOKEN` value, then the owner's name, email and a password of at least 10 characters.
3. The owner account is created once. Delete the `ADMIN_SETUP_TOKEN` secret after this succeeds.

## 7. Configure the store

Sign in as the owner and open the console.

- **Site Settings:** website name and tagline, logo, favicon, app icon, colours, header and footer links, default search and social metadata, the Brevo sender (name and email) and which store emails are sent, maintenance mode.
- **Shop Settings:** business details, currency and VAT, payment methods and their numbers, delivery zones and fees, inventory rules, invoice numbering, warranty, returns and refund rules.
- **System health** shows whether the database, storage, secrets and email are ready. Use **Check Brevo setup** under Site Settings → Email before going live.

## 8. Custom domain

Workers & Pages → the project → Custom domains → add the domain. Set the same domain under Site Settings → General so the sitemap and canonical links use it.
