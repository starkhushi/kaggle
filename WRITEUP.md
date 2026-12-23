# LongStay: sponsor the pets who wait longest

**Live app:** https://longstay-pet-sponsor.vercel.app
**Notebook:** https://www.kaggle.com/code/starkhushi/longstay-which-shelter-pets-wait-longest
**Code:** https://github.com/starkhushi/kaggle

## The problem

A pet that is adopted in a week costs a rescuer almost nothing. A pet that is still waiting after three months costs food, litter and vet bills for the whole time. In the PetFinder.my adoption data, 28% of listings are still waiting after 100 days, and those are the animals that drain a rescuer's money.

A general "Donate" button does not tell a donor where their money is needed. LongStay does. It reads each listing, estimates how likely the pet is to still be waiting after 100 days, turns that into a care budget, and puts the pets with the longest predicted wait at the top of a sponsor board.

## What the app does

**For a rescuer.** They fill in the usual listing fields: species, age, breed, health, photos, description. As they type, the app shows:

- the chance of a 100+ day wait, and how that compares with past listings;
- the chance of each adoption-speed band;
- a suggested care goal, built from expected days in care, a daily food cost, and any vaccination, deworming or sterilisation still missing;
- up to three tips, such as "at least 5 photos: 62% → 55%", worded as patterns in past listings and not as promises.

Publishing adds the pet to the board.

**For a sponsor.** The board ranks pets by predicted wait. Each card shows the probability, the funding progress, and a "Why?" side with the model's breakdown. A sponsor gives once or monthly. Before paying, they see how many days of food the amount covers and where each ringgit goes.

Judges can test fresh inputs on the "List a pet" tab. No login is needed.

## Who pays, and how the money moves

**Sponsors pay.** They are pet lovers who cannot adopt but will fund a named animal with a visible need. The reason to pay is specific: this dog is likely to wait three months, this is what it costs, and this is how far the goal has got.

For each payment:

- about 92% goes to the rescuer or shelter caring for that pet;
- 5% is a platform share for PetFinder.my, which funds running the service;
- about 3% is the payment gateway fee.

Payout rules I designed around the model's known errors:

- Money is released against food or vet receipts while the pet is in care, not when it is listed.
- A new rescuer's first payout is held until one listing is verified.
- The goal is set by the model and a cost table, so a listing cannot ask for an arbitrary amount.
- If a pet is adopted early, the unspent balance moves to the same rescuer's next high-need pet.

**What is simulated.** Checkout is a sandbox: no card is charged and no gateway is connected. Pledges and new listings are stored in the visitor's own browser, so sponsors do not see each other's pledges. Receipts, verification and payouts are described in the app but not built. The 30 pets on the board are synthetic profiles; no live PetFinder.my data is used and nothing is scraped. The care costs (RM4 a day for a cat, RM5–11 for a dog by size, plus vet items) are my assumptions and are shown to the user.

**Abuse safeguards.** The demo has a hidden honeypot field, a minimum time on the checkout form, a limit of five pledges per device per ten minutes, and a cap on listings per device. These run in the browser, so they only stop casual abuse. In production the same checks belong on the payment webhook, and the receipt rule is the real protection against fake listings.

## The model

**Data.** The 14,993 labelled listings from PetFinder.my Adoption Prediction. The target is adoption speed in five bands; band 4, not adopted after 100 days, is "long stay".

**Inputs.** 23 numbers taken from the listing form: age, species, breed frequency, health and vet status, photo and video counts, description length, fee, state, and how many pets the account has listed. There are no image or text embeddings, because the model has to run in a browser for free.

**Method.** A 5-class LightGBM model with small trees (15 leaves, 130 rounds). The band-4 probability ranks the board. The five probabilities together give expected days in care, which sizes the goal.

## How I validated it

The top 1% of rescuers posted 25% of the listings, and one shelter's listings look alike. With a random split, the model gets credit for recognising the shelter. The app scores pets from people it has never seen, so every result below uses 5-fold validation with **each rescuer kept inside one fold**. Early stopping uses a slice of the training folds only.

| Model | ROC-AUC | Long-stay pets in the top 20% flagged |
|---|---|---|
| Random pick | – | 28% |
| Logistic regression, age only | 0.640 | 40% |
| Logistic regression, all fields | 0.764 | 57% |
| **LightGBM, all fields (in the app)** | **0.767** | **59%** |
| Same model, random split (leaky) | 0.802 | 63% |

- **Fundraising meaning.** If sponsors can fund one pet in five, ordering by the model means about 59 of every 100 sponsored pets really waited 100+ days. Age alone gives 40; no ordering gives 28.
- **Stability.** AUC across the five folds ranges from 0.765 to 0.773.
- **Calibration.** The app shows the probability to people, so I checked it by decile. The average gap between predicted and observed is two percentage points.
- **A bias I found and fixed.** My first model predicted a 33% long-stay rate for one-time rescuers when the truth was 44%, and 24% for accounts with 50+ listings when the truth was 13%. It was steering money away from individuals. Adding the account's listing count brought these to 42% vs 44% and 16% vs 13%.
- **Left out on purpose.** Adding description text (TF-IDF) did not improve the score, so the browser model uses only its length.
- **App equals notebook.** The notebook re-runs the app's tree-walking logic on the exported file and compares it with LightGBM on all 14,993 listings. The repository has a Node test for the real JavaScript, which matches to about 2e-6.

## Cost and expected funds

**Cost per 1,000 active users: about RM0 a month.** The app is a static site. The model is a 387 KB JSON file (81 KB compressed) that the visitor's browser evaluates, so there is no inference server and no API bill. A full first visit downloads under 100 KB compressed, so 1,000 users use about 0.1 GB of transfer a month, well inside any static host's free tier. The only variable cost is the gateway's percentage, which comes out of each payment.

**Expected funds: I do not have data for this, so it is an assumption.** Nothing in the starter data says how many visitors sponsor or how much they give. The notebook has a sensitivity grid, and the app has a calculator where every input can be changed. As one example: if 2% of 1,000 active users sponsor at an average of RM25 a month, that is RM500 gross, of which RM460 reaches rescuers, RM25 goes to PetFinder.my and RM15 to the gateway. Across the grid (1–5% sponsoring, RM10–50 average), rescuers receive between RM92 and RM2,300 per 1,000 users a month. Hosting stays at zero across that range.

## Limitations

- **The model is useful, not precise.** Even at the top of the board, about a third of flagged pets are adopted within 100 days. The receipt and rollover rules exist for that reason.
- **Boosting barely beats logistic regression.** I kept LightGBM for the 5-class output.
- **The days estimate is rough.** It is off by 31 days on average, against 34 for an age-band average, and it is a lower bound because the data stops counting at 100 days. The app uses it only to size a goal.
- **The listing count has a mild look-ahead.** In training it is each rescuer's total over the whole period, including later listings.
- **Young pets that do wait are the main miss.** A third of the missed long-stay pets are under three months old.
- **Untested.** I could not test whether these patterns hold today or outside Malaysia, whether sponsors behave as assumed, or whether appearing on a sponsor board changes how fast a pet is adopted. A small live pilot would answer the last two.

## What I would do next

Connect a sandbox gateway and a small backend for shared pledge totals, build the receipt and payout flow, and run a pilot with a few rescuers to replace the funds assumptions with measured numbers.
