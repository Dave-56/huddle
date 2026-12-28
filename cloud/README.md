# Huddle's voice service

Lets a Huddle with no Gemini key of its own use Huddle's voice, up to a monthly amount.

- It hands a Mac a **short-lived, single-use pass** for Gemini's Live API (made with Google's `auth_tokens` call), and counts the seconds each install used this month.
- It never sees or stores anything said: with a pass the Mac talks to Google directly.
- An install is a random code. There are no accounts, names or mail addresses.

## Run it

```sh
cd cloud && npm install
GEMINI_API_KEY=… DATABASE_URL=postgres://… npm start
```

| Setting | What it is | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | The key the passes are made with. Its Google project pays for the voice. | none: no passes |
| `DATABASE_URL` | Postgres, for the counts. The two tables are made on first start. | none: kept in memory, lost on restart |
| `FREE_MINUTES` / `PLUS_MINUTES` | Voice a month on each plan | 20 / 120 |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` | The paid plan's monthly price in Stripe | none: "paying is not set up yet" |
| `STRIPE_WEBHOOK_SECRET` | Signing secret of the Stripe webhook pointed at `/v1/stripe` (events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`) | none: no install can become paid |
| `PUBLIC_URL` | Where Stripe sends people after paying | the GitHub page |
| `PORT` | | 8787 |

Point a Huddle at it with `HUDDLE_VOICE_URL=https://your-host`.

## How the count stays honest enough

- The Mac reports the seconds each pass was used. A pass counts at least 3 seconds, used or handed back.
- An install may hold 6 passes it has not reported on; beyond that each is counted as 20 seconds.
- 5 new installs a day per network address.
- Reinstalling gives a new code and a new free amount. Known, and accepted for now.
- The real ceiling on spend is the Google project's own (a prepaid balance cannot be overdrawn).

Test: `npm test` (a made-up Google and Stripe; 23 checks).
