# LongStay

Sponsor the pets who wait longest. My entry for the PetFinder.my "AI Fur Good" hackathon on Kaggle.

Some shelter pets are adopted within a week, others are still waiting after three months, and the ones who wait are the ones who cost a rescuer the most. LongStay reads a pet's listing, estimates the chance it will still be waiting after 100 days, turns that into a care budget, and shows sponsors the pets with the highest predicted wait first.

**Live demo:** https://longstay-pet-sponsor.vercel.app

## How it works

1. A rescuer fills in the usual listing fields (species, age, breed, health, photos, description).
2. A LightGBM model scores the listing in the browser: probability of each adoption-speed band and the expected days in care.
3. The app builds a care goal from those days, a daily food cost, and any vet work still missing.
4. Sponsors give once or monthly through a simulated checkout. The breakdown shows what reaches the rescuer, the payment gateway fee, and a 5% platform share for PetFinder.my.

There is no backend. The model is a 390 KB JSON file of trees that `app/scorer.js` evaluates on the visitor's device, so hosting is a free static site and inference costs nothing per user.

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
cd app
python -m http.server 8000
```

Then open http://localhost:8000. To check the browser scorer against LightGBM, export `test_vectors.json` from the training script and run `node test_scorer.js model.json test_vectors.json`.

## Layout

- `app/` – the static site (`index.html`, `app.js`, `scorer.js`, `styles.css`, `model.json`)
- `kernel/afg_model.py` – training, validation, error analysis and the JSON export; runs as a Kaggle script with the competition data attached

## Data and limits

The pet profiles on the demo board are synthetic. No competition data is stored in this repository and nothing is fetched from the live PetFinder.my site. Payments are simulated; no card is charged. The bot checks in the demo (honeypot field, minimum time on the checkout form, per-device pledge limit) run in the browser and would need to be enforced on the payment webhook in production.

MIT licensed.
