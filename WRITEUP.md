# LongStay: sponsor the pets who wait longest

**Live app:** https://longstay-pet-sponsor.vercel.app
**Video:** https://www.youtube.com/watch?v=oaVRbVZkVCQ
**Notebook:** https://www.kaggle.com/code/starkhushi/longstay-which-shelter-pets-wait-longest
**Code:** https://github.com/starkhushi/kaggle

## The problem

A pet that is adopted in a week costs a rescuer almost nothing. A pet that is still waiting after three months costs food, litter and vet bills for the whole time. In the PetFinder.my adoption data, 28% of listings are still waiting after 100 days, and those are the animals that drain a rescuer's money.

A general "Donate" button does not tell a donor where their money is needed. LongStay reads each listing, estimates how likely the pet is to still be waiting after 100 days, turns that into a care budget, and ranks a sponsor board by predicted wait.

## What the app does

**For a rescuer.** They fill in the usual listing fields: species, age, breed, health, photos, description. As they type, the app shows:

- the chance of a 100+ day wait, and how that compares with past listings;
- the chance of each adoption-speed band;
- a suggested care goal, built from expected days in care, a daily food cost, and any vaccination, deworming or sterilisation still missing;
- up to three tips, such as "at least 5 photos: 62% → 55%", worded as patterns in past listings and not as promises.

Publishing sends the listing for staff review. Until then only its owner sees it.

**For a sponsor.** Each card shows the probability, the funding progress, and a "Why?" side with the model's breakdown. A sponsor gives once or monthly, and sees how many days of food the amount covers and where each ringgit goes before paying.

**For claiming money.** In "My pets" a rescuer sees what each pet has received, uploads a receipt with a photo, and marks a pet adopted. Staff approve listings and receipts on a separate page.

Judges can test fresh inputs on the "List a pet" tab. No login is needed. Test card 4242 4242 4242 4242 succeeds; 4000 0000 0000 0002 is declined.

## Who pays, and how the money moves

**Sponsors pay.** They are pet lovers who cannot adopt but will fund a named animal with a visible need: this dog is likely to wait three months, this is what it costs, and this is how far the goal has got.

For each payment:

- about 92% goes to the rescuer or shelter caring for that pet;
- 5% is a platform share for PetFinder.my, which funds running the service;
- about 3% is the payment gateway fee.

Payout rules, all enforced on the server and designed around the model's known errors:

- Money is paid against approved food or vet receipts, capped at the pet's unclaimed balance.
- Payouts are held until the rescuer's first listing has been reviewed.
- The server re-scores every listing and sets the goal, so a listing cannot ask for an arbitrary amount.
- When a pet is adopted, unclaimed money moves to the same rescuer's neediest open pet, or waits for their next listing.

**What is real and what is simulated.** Pledge totals are shared: they live in a Postgres database and every visitor sees the same numbers. Payments go through a sandbox gateway I wrote. The server charges it, verifies its signed confirmation, and records each payment once. It accepts only published test card numbers, so no real card can be entered and nothing is charged. Payouts are ledger entries, not bank transfers. Rescuers are identified by a token in their browser and staff by one shared key, not by accounts. The 30 starting pets are synthetic; no live PetFinder.my data is used and nothing is scraped. The care costs (RM4 a day for a cat, RM5–11 for a dog, plus vet items) are my assumptions and are shown to the user.

**Abuse safeguards.** On the server: rate limits per device on pledges, listings and receipts, a hidden honeypot field, a minimum time on the checkout form, refusal of cross-site posts, and private-until-reviewed listings. Tests in the repository cover forged and repeated payment confirmations, over-claiming, and one rescuer touching another's pets. The device limits can be evaded by changing network; the receipt rule is the real protection against fake listings.

## The model

**Data.** The 14,993 labelled listings from PetFinder.my Adoption Prediction. The target is adoption speed in five bands; band 4, not adopted after 100 days, is "long stay".

**Inputs.** 23 numbers taken from the listing form: age, species, breed frequency, health and vet status, photo and video counts, description length, fee, state, and how many pets the account has listed. No image or text embeddings: description text (TF-IDF) did not improve the score, and the model has to run in a browser for free.

**Method.** A 5-class LightGBM model with small trees (15 leaves, 130 rounds). The band-4 probability ranks the board. The five probabilities together give expected days in care, which sizes the goal.

## How I validated it

The top 1% of rescuers posted 25% of the listings, and one shelter's listings look alike, so a random split credits the model for recognising the shelter. The app scores pets from people it has never seen, so every result below uses 5-fold validation with **each rescuer kept inside one fold**.

| Model | ROC-AUC | Long-stay pets in the top 20% flagged |
|---|---|---|
| Random pick | – | 28% |
| Logistic regression, age only | 0.640 | 40% |
| Logistic regression, all fields | 0.764 | 57% |
| **LightGBM, all fields (in the app)** | **0.767** | **59%** |
| Same model, random split (leaky) | 0.802 | 63% |

- **Fundraising meaning.** If sponsors can fund one pet in five, ordering by the model means about 59 of every 100 sponsored pets really waited 100+ days. Age alone gives 40; no ordering gives 28.
- **Calibration.** The app shows the probability to people, so I checked it by decile. The average gap between predicted and observed is two percentage points.
- **A bias I found and fixed.** My first model predicted a 33% long-stay rate for one-time rescuers when the truth was 44%, and 24% for accounts with 50+ listings when the truth was 13%. It was steering money away from individuals. Adding the account's listing count brought these to 42% vs 44% and 16% vs 13%.
- **App equals notebook.** The notebook re-runs the app's tree-walking logic on the exported file and matches LightGBM on all 14,993 listings to a few parts in a million.

## Cost and expected funds

**Cost per 1,000 active users: RM0 at this scale, on free tiers.** The model is a 387 KB JSON file (81 KB compressed) that the visitor's browser evaluates, so there is no inference bill at all. The backend is one serverless function and a small Postgres database. A visit makes one API call to load the board and a pledge makes two more, so 1,000 active users is on the order of ten thousand short requests and a few megabytes of rows a month, inside the free tiers of the host and database I used. I have not priced a paid plan; the backend is plain Node and Postgres, so it can move to PetFinder.my's own servers. The gateway's percentage comes out of each payment.

**Expected funds: I do not have data for this, so it is an assumption.** Nothing in the starter data says how many visitors sponsor or how much they give. The notebook has a sensitivity grid, and the app has a calculator where every input can be changed. As one example: if 2% of 1,000 active users sponsor at an average of RM25 a month, that is RM500 gross, of which RM460 reaches rescuers, RM25 goes to PetFinder.my and RM15 to the gateway. Across the grid (1–5% sponsoring, RM10–50 average), rescuers receive between RM92 and RM2,300 per 1,000 users a month. Running cost does not change across that range.

## Limitations

- **The model is useful, not precise.** Even at the top of the board, about a third of flagged pets are adopted within 100 days. The receipt and rollover rules exist for that reason.
- **The days estimate is rough.** It is off by 31 days on average, against 34 for an age-band average, and is a lower bound. The app uses it only to size a goal.
- **The listing count has a mild look-ahead.** In training it is each rescuer's total over the whole period, including later listings.
- **Untested.** Whether these patterns hold today or outside Malaysia, whether sponsors behave as assumed, and whether a sponsor board changes how fast a pet is adopted.

## What I would do next

Swap the sandbox for a real gateway, add accounts in place of browser tokens, and run a pilot with a few rescuers to replace the funds assumptions with measured numbers.
