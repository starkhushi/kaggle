# LongStay

Sponsor the pets who wait longest. My entry for the PetFinder.my "AI Fur Good" hackathon on Kaggle.

Some shelter pets are adopted within a week, others are still waiting after three months, and the ones who wait are the ones who cost a rescuer the most. LongStay reads a pet's listing, estimates the chance it will still be waiting after 100 days, turns that into a care budget, and shows sponsors the pets with the highest predicted wait first.

**Live demo:** https://longstay-pet-sponsor.vercel.app

**Demo video (under 3 minutes):** https://www.youtube.com/watch?v=oaVRbVZkVCQ

## How it works

1. A rescuer fills in the usual listing fields (species, age, breed, health, photos, description).
2. A LightGBM model scores the listing in the browser: probability of each adoption-speed band and the expected days in care.
3. The app builds a care goal from those days, a daily food cost, and any vet work still missing.
4. Sponsors give once or monthly through a simulated checkout. The breakdown shows what reaches the rescuer, the payment gateway fee, and a 5% platform share for PetFinder.my.

The model is a 390 KB JSON file of trees that `app/scorer.js` evaluates on the visitor's device, so inference costs nothing per user.

A small backend (one serverless function and a Postgres database) keeps what has to be shared and trusted:

- **Shared totals.** Every visitor sees the same amount raised for each pet.
- **Sandbox payments.** The server charges a sandbox gateway, verifies the gateway's signed confirmation, and records each payment once. Only published test card numbers are accepted, so no real card can be entered.
- **Receipts and payouts.** A rescuer uploads a receipt in "My pets". Staff approve it on the staff page, and the payout is capped at the pet's unclaimed balance. Payouts to a rescuer whose first listing has not been reviewed are held.
- **Rollover.** When a pet is marked adopted, unclaimed money moves to the same rescuer's neediest open pet, or waits for their next listing.
- **Abuse checks on the server.** Rate limits per device, a honeypot field, a minimum time on the checkout form, and listings that stay private to their owner until reviewed. The server re-scores every listing, so a client cannot set its own goal.

If the backend is not configured or unreachable, the app falls back to a browser-only mode with simulated pledges.

## Model

Trained on the 14,993 labelled profiles from the PetFinder.my Adoption Prediction data. The target is "not adopted after 100 days" (28% of listings). Validation is 5-fold with every rescuer kept inside a single fold, because a few rescuers post hundreds of similar listings and a random split lets the model recognise them.

| Model | ROC-AUC | Long-stay pets among the top 20% flagged |
|---|---|---|
| Random pick | – | 28% |
| Logistic regression, age only | 0.640 | 40% |
| Logistic regression, all fields | 0.764 | 57% |
| LightGBM, all fields (used in the app) | 0.767 | 59% |
| Same model, random split (leaky, shown for contrast) | 0.802 | 63% |

Things that are not great, so nobody is surprised:

- The days-in-care estimate is rough (mean absolute error 31 days, against 34 for an age-band average), and it is a lower bound because the data stops counting at 100 days.
- About 62% of the flagged pets that did get adopted went within 30 days, so some sponsor money lands on pets who did not need it for long. Unspent balances roll over to the rescuer's next high-need pet.
- A third of the long-stay pets the model misses are 0–2 months old. Young animals are usually adopted fast, and the model leans on that.
- The "pets listed so far" input is counted over the whole dataset in training, which includes a rescuer's later listings.
- Description text (TF-IDF) did not improve the score, so the browser model only uses its length.

The care costs and the defaults in the unit-economics calculator are my assumptions and are editable in `app/app.js` and on the "How it works" page.

## Run it

```
npm install
npm run dev
```

Then open http://127.0.0.1:8000. This serves the site and the API with an in-memory Postgres, so nothing needs to be set up. The staff page is at `/staff.html` and the local staff key is `dev-staff-key`.

`npm test` runs the API tests: signed payments, idempotency, rate limits, receipts, held payouts and rollover.

To deploy, set `DATABASE_URL` (any Postgres) and `ADMIN_KEY` (the staff key). `GATEWAY_SECRET` and `IP_SALT` are optional overrides. Tables are created on first use.

To check the browser scorer against LightGBM, run the notebook to export `test_vectors.json`, then `node app/test_scorer.js app/model.json test_vectors.json`.

## Layout

- `app/` – the site: `index.html`, `app.js`, `staff.html`, `scorer.js` (the model in the browser), `shared.js` (cost and fee rules used by browser and server), `model.json`
- `api/index.js` – the API entry point
- `server/` – `core.js` (pledges, receipts, payouts, rollover, staff review), `gateway.js` (sandbox gateway and signature check), `db.js`
- `test/api.test.js` – API tests
- `notebook/longstay.ipynb` – the modelling notebook
- `kernel/afg_model.py` – training, validation, error analysis and the JSON export; runs as a Kaggle script with the competition data attached

## Data and limits

The pet profiles on the demo board are synthetic. No competition data is stored in this repository and nothing is fetched from the live PetFinder.my site. Payments go through a sandbox gateway that is part of this repository; no card is charged and no real payment provider is connected. Payouts are ledger entries, not bank transfers. Rescuers are identified by a token kept in their browser, not by an account, and staff access is a single shared key. Those three would be replaced by a real gateway, bank payouts and PetFinder.my's own login in production.

MIT licensed.
