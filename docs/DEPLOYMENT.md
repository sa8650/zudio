# Deployment and migrations

## How a release goes live

1. A change is merged to `main`.
2. Cloudflare Pages builds the site with `npm run build` and deploys it to production. Preview deployments are disabled, so branches and pull requests are not deployed.
3. GitHub Actions (`.github/workflows/checks.yml`) runs on each push to `main` and on each pull request. It runs the build, the migration check and the tests. It does not deploy.

A release that changes the database needs the migration step below **before** the new code is used. Deploying code first can make the live site call columns that do not exist yet.

## Checks before merging

```bash
npm ci
npm run build
npm run check:migrations
npm test
```

All four must pass. CI runs the same steps on Node 22.

## Applying migrations

Migrations live in `migrations/` and are numbered `NNNN_name.sql`. Applied migrations are recorded by Wrangler, so re-running is safe.

**Never run destructive migrations against production automatically.** Review each new file first. The site's System health page lists pending migrations.

1. **Back up** the production database before any migration:
   ```bash
   npx wrangler d1 export <DATABASE_NAME> --remote --output backup-$(date +%F).sql
   ```
   Store the backup outside the repository.
2. **Review** the new migration files in the release pull request.
3. **Apply** from a machine where you are logged in to Cloudflare (`npx wrangler login`), or with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set in your shell only:
   ```bash
   npx wrangler d1 migrations apply <DATABASE_NAME> --remote
   ```
   Wrangler reads the database ID from the Cloudflare account, so no ID is written to the repository.
4. **Check** System health in the console: no pending migrations should remain.
5. **Deploy** the code, which Pages does automatically from `main`.

Alternative: paste a migration into the D1 console in the dashboard. This works only because the migration rules below forbid comments and semicolons inside text values.

### Migration rules (enforced by `npm run check:migrations`)

- Sequential numbering: `0001_`, `0002_`, and so on, with no gaps.
- No SQL comments (`--` or `/* */`), so the D1 console can run the file as pasted.
- No semicolons inside text values, so the statements split correctly.
- A clean replay on an empty database must succeed.

## Rollback

- **Code:** Pages → Deployments → choose the previous production deployment → Rollback. Do this only if the previous code works with the current schema.
- **Database:** migrations are forward-only. To undo a bad change, restore from the backup taken in step 1 with `npx wrangler d1 execute <DATABASE_NAME> --remote --file backup-<date>.sql`. This replaces the data written after the backup, so plan it with the owner.

## Secrets and configuration changes

Changing `SESSION_SECRET` signs everyone out and breaks guest order links and one-time codes in progress. Changing `BREVO_API_KEY` takes effect on the next email. Store settings (payments, delivery, logo, favicon) are changed in the console and take effect without a deployment.
