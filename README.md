# Since Until

A live clock showing the time since or until any date, with saved links for sharing.  The site runs on a Cloudflare Worker at [sinceuntil.com](https://sinceuntil.com), with Cloudflare D1 (SQLite) storing shared clocks.

## Requirements

Install [Node.js 24 LTS](https://nodejs.org/en/download) with npm.  The required Node major is recorded in `.node-version` and `package.json`.  All project commands use Node and npm.

## Run locally

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787).  `npm run dev` applies pending migrations to a local SQLite database before starting Vite and the Cloudflare Worker runtime.  No Cloudflare login is needed to start local development.  Saving new links requires the real Turnstile secret in an ignored `.dev.vars` file as `TURNSTILE_SECRET=...`; the widget allows localhost and 127.0.0.1.  Keep the secret out of source control.  Database files persist under `.cloudflare/state/`, which Git ignores.  Development disables service-worker caching so source changes are visible after reloading.

Use a different port with `npm run dev -- --port 9000`.  Keep the same hostname when testing links: `localhost` and `127.0.0.1` are different browser origins.

To prove that it works as intended, do the following:

1. Expand **Create your own since/until clock** and enter a name, date, and time, including seconds.
2. Change a unit to **Show** or **Hide**, then click **Copy share link**.  The link should look like `http://127.0.0.1:8787/s/Ab3k9Xp2Qm7N`.
3. Open the link in a private browser window.  Verify the name, target instant, and unit settings match.  The date is displayed in each viewer's local time zone, while the underlying instant stays the same.
4. Edit the clock and share again.  Verify you get a new link and the original link still opens the original clock.
5. Stop the server with Ctrl+C, restart with `npm run dev`, and reopen the link.  It should still work because SQLite persists locally.
6. Try `http://127.0.0.1:8787/?clock=missing`.  Verify an error appears instead of an unrelated clock.

Local links only work on this computer while the server is running.  The production deployment uses its own D1 database.  Opening the HTML file or using a generic static server does not exercise saved links.

## Test

```sh
npm test
```

This builds the Worker and static site, checks TypeScript against generated Cloudflare types, and runs Node's built-in test runner.  Tests cover calendar arithmetic (including DST in America/New_York), unit visibility, offline cache separation, and a Worker running against local D1/SQLite.  API tests cover exact timestamp persistence, immutable links, invalid requests, rate limiting, and public asset boundaries.  Tests use a separate temporary database and do not change your development data.  GitHub Actions runs the same command on pull requests.

For a faster check while editing clock arithmetic or offline caching, run `npm run test:unit`.  Run `npm run test:worker` after `npm run build` to test the most recent Worker bundle.

## Deploy to Cloudflare

The project uses the official `cf` CLI installed by `npm ci`.  Configuration is in `cloudflare.config.ts`.  The production custom domain is `sinceuntil.com`; it must be an active zone in your Cloudflare account, with no conflicting DNS record at the apex.  Check existing DNS before deploying.

The Cloudflare Workers Builds trigger for `cloudflare-d1-sharing` runs `npm run deploy:check` as its deploy command, with an empty build command.  This validates packaging without publishing a preview or changing production traffic.  Do not use `npx wrangler preview` for this repository: it expects a separate Wrangler preview configuration that this `cf` project does not have.  GitHub Actions separately runs `npm test`.

For the first deployment:

```sh
npx cf auth login
npx cf auth whoami
```

Cloudflare selects the account from your authenticated profile.  If your credentials cover multiple accounts, set `CLOUDFLARE_ACCOUNT_ID` in your shell or CI environment.  Set `CLOUDFLARE_D1_DATABASE_ID` to the existing production database ID in that environment as well.  Apply pending migrations to that database before deploying:

```sh
npx cf d1 migrations apply <DATABASE_ID>
npm test
npm run deploy:check
npm run deploy -- --secrets-file .dev.vars.production
```

Replace `<DATABASE_ID>` with the existing database identifier from your Cloudflare dashboard.  `npm run deploy:check` packages and previews deployment without publishing it.  Remote migrations change the production database; local development always uses a separate database ID.  Future deployments reuse the existing database and apply any new migrations before publishing.  To deploy a separate copy in another account, select that account through your profile or `CLOUDFLARE_ACCOUNT_ID`, create its database with `npx cf d1 create --name since-until-clocks`, set its ID through `CLOUDFLARE_D1_DATABASE_ID`, and update the domain in `cloudflare.config.ts` first.

Use the Workers Free plan to stay within free allowances.  Static asset requests are free and unlimited; dynamic requests are limited to 100,000/day with 10 ms CPU per invocation.  D1 Free includes 5 million rows read/day, 100,000 rows written/day, and 5 GB total account storage (individual database limits also apply).  The clock ticks entirely in the browser; database access occurs when saving or opening a saved clock.  Free-tier limits can make saved links temporarily unavailable when exhausted.  See [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) for current limits.  This configuration does not upgrade the account plan.

## Visitor analytics

Production uses Google Analytics for visitor counts and basic engagement. Set `GA_MEASUREMENT_ID` in the ignored `.dev.vars.production` secrets file before deployment. Its value is intentionally absent from source control; no stream ID is needed by the app. The Worker exposes the measurement ID through `/api/config` because browsers need it to send analytics. It is a public identifier, not an authentication credential. Leave it unset locally; tracking runs only on `https://sinceuntil.com`.

Keep enhanced measurement disabled in the Google Analytics web stream. The app sends a fixed page title, strips queries and hashes, groups saved links under `/s/`, and reduces referrers to their origin. Clock names, chosen dates, and individual share IDs are excluded from configured page data. Google advertising signals and ad personalization are disabled. Blocked or unavailable analytics never prevent the app from working. Follow [Google's pageview configuration guide](https://developers.google.com/analytics/devguides/collection/ga4/views) when changing this setup.

## App behavior

Browser icons use the clock artwork in `icons/icon.svg`, with ICO and PNG fallbacks for browser tabs and mobile bookmarks.  After changing that artwork, run `npm run icons:generate` and commit the generated files.  The build copies these files into the public assets and the service worker precaches them.

- The default clock counts down to January 20, 2029 at noon Eastern.  Examples also include September 4, 476 at local midnight (proleptic Gregorian).
- Auto mode hides leading zero units and hides hours, minutes, and seconds beyond 20 years.  Each unit can also be forced to Show or Hide.
- The theme follows the system until the toggle is used.  Browser preferences are saved locally.
- **Copy share link** saves a snapshot of the name, exact UTC timestamp, and unit settings to D1, using a random 12-character ID under `/s/`.  Links are public to anyone who has them.  There are no accounts, editable shared records, or public listing of clocks.
- Save requests are limited to 10 per minute per IP per Cloudflare location.  Identical clock snapshots reuse their existing link without inserting another record.  SQLite triggers atomically cap new clocks at 1,000 per UTC day and 100,000 total.  When a cap is reached, new clocks cannot be saved, but existing clocks can still be opened or shared.  These limits reduce storage abuse; they do not eliminate denial-of-service risk or the platform's request limits.
- Existing URL-hash links continue to work.  If saving fails, the app offers a full hash link that does not require the database.
- Production caches the app for offline use and stores successfully opened clocks separately by link ID.  Previously opened saved clocks can be viewed offline; creating saved links requires a connection.  Bump `CACHE_NAME` in `sw.js` when assets change.

## Bot verification

New saves require Cloudflare Turnstile verification with action `save_clock`.  Production accepts tokens only for `sinceuntil.com`; development accepts only `localhost` and `127.0.0.1`.  The secret lives in the Worker secret binding `TURNSTILE_SECRET` and ignored local env files.  When first deploying or rotating the secret, supply an ignored dotenv/JSON file with `--secrets-file`.  Viewing existing clocks and copying an already saved link do not require a challenge.  Automated tests mock Siteverify and verify rejection before database writes; live validation must use real tokens.
