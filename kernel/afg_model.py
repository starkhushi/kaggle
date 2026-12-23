# Long-stay risk model for the "sponsor a long-stay pet" fundraising app.
#
# Question the product needs answered at listing time: is this pet likely to still be
# waiting after 100 days, and roughly how many days of care will it need?
# Everything here uses only fields a rescuer types into the listing form, plus how many
# pets that account has listed, because the exported model runs in the browser on
# brand-new profiles.

import glob, json, os, re, warnings
import numpy as np
import pandas as pd
import lightgbm as lgb
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold, GroupShuffleSplit
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import make_pipeline
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.decomposition import TruncatedSVD
from sklearn.metrics import (roc_auc_score, average_precision_score, brier_score_loss,
                             log_loss, cohen_kappa_score, mean_absolute_error)

warnings.filterwarnings("ignore")
SEED = 42
OUT = "/kaggle/working" if os.path.isdir("/kaggle/working") else "."


def find(pattern):
    hits = glob.glob("/kaggle/input/**/" + pattern, recursive=True) or glob.glob("data/**/" + pattern, recursive=True)
    assert hits, pattern
    return sorted(hits)[0]


train = pd.read_csv(find("petfinder-adoption-prediction/train/train.csv"))
test = pd.read_csv(find("petfinder-adoption-prediction/test/test.csv"))
breeds = pd.read_csv(find("petfinder-adoption-prediction/breed_labels.csv"))
states = pd.read_csv(find("petfinder-adoption-prediction/state_labels.csv"))
print("train", train.shape, "test", test.shape)

# ---------------------------------------------------------------- features
# Frequencies are label-free, so I count them over train + the unlabelled test file.
both = pd.concat([train, test], ignore_index=True)
breed_freq = both.Breed1.value_counts().to_dict()
state_freq = both.State.value_counts().to_dict()
rescuer_n = both.RescuerID.value_counts()
MIXED = 307

FEATS = ["Type", "Age", "Gender", "MaturitySize", "FurLength", "Vaccinated", "Dewormed",
         "Sterilized", "Health", "Quantity", "Fee", "PhotoAmt", "VideoAmt", "Color1",
         "n_colors", "mixed_breed", "has_breed2", "breed_freq", "state_freq", "has_name",
         "desc_len", "desc_words", "rescuer_listings"]
FORM_ONLY = FEATS[:-1]


def has_name(s):
    s = s.fillna("").str.strip().str.lower()
    return (~s.isin(["", "no name", "no name yet", "none", "unnamed", "-"]) & (s.str.len() > 1)).astype(int)


def build(df):
    X = pd.DataFrame(index=df.index)
    for c in ["Type", "Age", "Gender", "MaturitySize", "FurLength", "Vaccinated", "Dewormed",
              "Sterilized", "Health", "Quantity", "Fee", "VideoAmt", "Color1"]:
        X[c] = df[c].astype(float)
    X["PhotoAmt"] = df.PhotoAmt.fillna(0).astype(float)
    X["n_colors"] = (df[["Color1", "Color2", "Color3"]] > 0).sum(axis=1).astype(float)
    X["mixed_breed"] = ((df.Breed1 == MIXED) | (df.Breed2 == MIXED) | (df.Breed1 == 0)).astype(float)
    X["has_breed2"] = ((df.Breed2 > 0) & (df.Breed2 != df.Breed1)).astype(float)
    X["breed_freq"] = df.Breed1.map(breed_freq).fillna(0).astype(float)
    X["state_freq"] = df.State.map(state_freq).fillna(0).astype(float)
    X["has_name"] = has_name(df.Name).astype(float)
    d = df.Description.fillna("").astype(str)
    X["desc_len"] = d.str.len().astype(float)
    X["desc_words"] = d.str.split().str.len().astype(float)
    X["rescuer_listings"] = df.RescuerID.map(rescuer_n).fillna(1).astype(float)
    return X[FEATS]


X = build(train)
y5 = train.AdoptionSpeed.values
y = (y5 == 4).astype(int)                       # still waiting after 100 days
groups = train.RescuerID.values
DAYS = np.array([0.0, 4.0, 19.0, 60.0, 100.0])   # class midpoints; class 4 is a floor, not a mean
days_true = DAYS[y5]
print("long-stay rate", y.mean().round(4))

# ---------------------------------------------------------------- validation setup
# One rescuer posts many near-identical listings (top 1% post 25% of the data), so a
# random split lets the model recognise the rescuer. The app scores pets from rescuers
# it has never seen, so the honest split keeps each rescuer inside one fold.
N_FOLDS = 5
sgkf = list(StratifiedGroupKFold(N_FOLDS, shuffle=True, random_state=SEED).split(X, y5, groups))
skf = list(StratifiedKFold(N_FOLDS, shuffle=True, random_state=SEED).split(X, y5))

LGB_PARAMS = dict(objective="multiclass", num_class=5, learning_rate=0.03, num_leaves=15,
                  min_child_samples=40, feature_fraction=0.7, bagging_fraction=0.8, bagging_freq=1,
                  lambda_l2=5.0, verbose=-1, seed=SEED, num_threads=4)
MAX_ROUNDS = 1500


def fit_lgb(Xtr, ytr, gtr, rounds=None):
    """Early stopping uses a rescuer-grouped slice of the training part only,
    so the validation fold never chooses its own number of trees."""
    if rounds is None:
        a, b = next(GroupShuffleSplit(1, test_size=0.15, random_state=SEED).split(Xtr, ytr, gtr))
        m = lgb.train(LGB_PARAMS, lgb.Dataset(Xtr.iloc[a], ytr[a]), MAX_ROUNDS,
                      valid_sets=[lgb.Dataset(Xtr.iloc[b], ytr[b])],
                      callbacks=[lgb.early_stopping(100, verbose=False)])
        rounds = m.best_iteration
    return lgb.train(LGB_PARAMS, lgb.Dataset(Xtr, ytr), rounds), rounds


def cv_lgb(Xm, folds):
    oof = np.zeros((len(Xm), 5)); its = []
    for tr, va in folds:
        m, r = fit_lgb(Xm.iloc[tr], y5[tr], groups[tr])
        oof[va] = m.predict(Xm.iloc[va]); its.append(r)
    return oof, its


CAT = ["Type", "Gender", "MaturitySize", "FurLength", "Vaccinated", "Dewormed", "Sterilized", "Health", "Color1"]
NUM = [c for c in FEATS if c not in CAT]


def cv_logit(cols, folds):
    oof = np.zeros(len(X))
    cat = [c for c in cols if c in CAT]; num = [c for c in cols if c in NUM]
    for tr, va in folds:
        pre = ColumnTransformer([("c", OneHotEncoder(handle_unknown="ignore"), cat),
                                 ("n", StandardScaler(), num)])
        Xl = X[cols].copy(); Xl[num] = np.log1p(Xl[num])
        p = make_pipeline(pre, LogisticRegression(C=1.0, max_iter=2000))
        p.fit(Xl.iloc[tr], y[tr]); oof[va] = p.predict_proba(Xl.iloc[va])[:, 1]
    return oof


def ece(p, t, bins=10):
    q = pd.qcut(p, bins, duplicates="drop")
    g = pd.DataFrame({"p": p, "t": t}).groupby(q, observed=True).agg(p=("p", "mean"), t=("t", "mean"), n=("p", "size"))
    return float((g.n / g.n.sum() * (g.p - g.t).abs()).sum()), g


def topk(p, t, frac):
    k = int(round(len(p) * frac)); idx = np.argsort(-p)[:k]
    return float(t[idx].mean()), float(t[idx].sum() / t.sum())


def binary_report(name, p):
    r = dict(model=name, auc=roc_auc_score(y, p), pr_auc=average_precision_score(y, p),
             brier=brier_score_loss(y, p), logloss=log_loss(y, np.clip(p, 1e-6, 1 - 1e-6)), ece=ece(p, y)[0])
    r["prec@20%"], r["recall@20%"] = topk(p, y, 0.20)
    return r


rows = []
# baselines
prev = np.zeros(len(X))
for tr, va in sgkf:
    prev[va] = y[tr].mean()
rows.append(binary_report("prevalence only", prev))
rows.append(binary_report("logistic: age only", cv_logit(["Age"], sgkf)))
rows.append(binary_report("logistic: all fields", cv_logit(FEATS, sgkf)))

# main model
oof5, iters = cv_lgb(X, sgkf)
p_long = oof5[:, 4]
rows.append(binary_report("LightGBM: all fields (shipped)", p_long))

# same model under a random split, to show how much the rescuer leak flatters it
oof5_rand, _ = cv_lgb(X, skf)
rows.append(binary_report("  same, random split (leaky, not used)", oof5_rand[:, 4]))

# ablations I decided not to ship, measured so the cost of leaving them out is known
# without the rescuer's listing count: what a model sees if the account history is unknown
oof5_form, _ = cv_lgb(X[FORM_ONLY], sgkf)
rows.append(binary_report("  - rescuer listing count", oof5_form[:, 4]))

desc = train.Description.fillna("").astype(str)
oof5_txt = np.zeros((len(X), 5))
for tr, va in sgkf:
    tf = TfidfVectorizer(min_df=3, max_features=30000, ngram_range=(1, 2), sublinear_tf=True)
    svd = TruncatedSVD(40, random_state=SEED)
    Ttr = svd.fit_transform(tf.fit_transform(desc.iloc[tr])); Tva = svd.transform(tf.transform(desc.iloc[va]))
    cols = [f"svd{i}" for i in range(40)]
    Xa = pd.concat([X.iloc[tr].reset_index(drop=True), pd.DataFrame(Ttr, columns=cols)], axis=1)
    Xb = pd.concat([X.iloc[va].reset_index(drop=True), pd.DataFrame(Tva, columns=cols)], axis=1)
    m, _ = fit_lgb(Xa, y5[tr], groups[tr]); oof5_txt[va] = m.predict(Xb)
rows.append(binary_report("  + description TF-IDF/SVD", oof5_txt[:, 4]))

res = pd.DataFrame(rows).round(4)
print("\n=== long-stay (>100 days) classifier, 5-fold, rescuer-grouped unless noted ===")
print(res.to_string(index=False))

# per-fold spread of the shipped model
fold_auc = [roc_auc_score(y[va], p_long[va]) for _, va in sgkf]
print("fold AUC", np.round(fold_auc, 4), "mean", np.mean(fold_auc).round(4), "sd", np.std(fold_auc).round(4))
print("best iterations", iters)

# ---------------------------------------------------------------- calibration
e, cal = ece(p_long, y)
print("\ncalibration by decile (predicted vs observed long-stay rate), ECE", round(e, 4))
print(cal.round(3).to_string())

# ---------------------------------------------------------------- expected days in care
exp_days = oof5 @ DAYS
base_days = np.zeros(len(X))
for tr, va in sgkf:
    base_days[va] = days_true[tr].mean()
age_days = np.zeros(len(X))
for tr, va in sgkf:
    b = pd.cut(train.Age, [-1, 2, 6, 12, 36, 999])
    age_days[va] = b.iloc[va].map(pd.Series(days_true[tr]).groupby(b.iloc[tr].values, observed=True).mean()).astype(float)
print("\nexpected days in care (class 4 counted as 100, so every number is a floor)")
print("MAE  global mean %.2f | age-band mean %.2f | model %.2f" % (
    mean_absolute_error(days_true, base_days), mean_absolute_error(days_true, age_days),
    mean_absolute_error(days_true, exp_days)))
exp_class = np.clip(np.rint(oof5 @ np.arange(5)), 0, 4).astype(int)
qwk = cohen_kappa_score(y5, exp_class, weights="quadratic")
print("QWK of rounded expected class (no threshold tuning): %.4f" % qwk)

# ---------------------------------------------------------------- does targeting move money to the right pets?
# The app spends a limited sponsor pool on the pets it flags. On held-out pets, how much
# of that pool lands on animals that really did wait 100+ days?
alloc = []
age_only = cv_logit(["Age"], sgkf); logit_all = cv_logit(FEATS, sgkf)
for frac in [0.10, 0.20, 0.30]:
    r = {"sponsored share": frac, "random": float(y.mean())}
    for nm, p in [("age only", age_only), ("logistic", logit_all), ("LightGBM", p_long)]:
        r[nm + " precision"], r[nm + " recall"] = topk(p, y, frac)
    alloc.append(r)
alloc = pd.DataFrame(alloc).round(3)
print("\n=== share of sponsored pets that truly were long-stay (precision) / share of all long-stay pets reached (recall) ===")
print(alloc.to_string(index=False))

# ---------------------------------------------------------------- where it is wrong
err = pd.DataFrame({"y": y, "p": p_long, "Type": train.Type.map({1: "dog", 2: "cat"}),
                    "age": pd.cut(train.Age, [-1, 2, 6, 12, 36, 999], labels=["0-2m", "3-6m", "7-12m", "1-3y", "3y+"]),
                    "photos": pd.cut(train.PhotoAmt.fillna(0), [-1, 0, 2, 5, 99], labels=["0", "1-2", "3-5", "6+"]),
                    "rescuer_size": pd.cut(train.RescuerID.map(train.RescuerID.value_counts()), [0, 1, 5, 50, 9999],
                                           labels=["1 listing", "2-5", "6-50", "50+"])})
print("\n=== error analysis: AUC / mean predicted / observed by segment ===")
seg_rows = []
for c in ["Type", "age", "photos", "rescuer_size"]:
    for k, g in err.groupby(c, observed=True):
        seg_rows.append(dict(segment=c, value=str(k), n=len(g), auc=roc_auc_score(g.y, g.p) if g.y.nunique() > 1 else np.nan,
                             predicted=g.p.mean(), observed=g.y.mean(),
                             predicted_without_rescuer_count=oof5_form[g.index, 4].mean()))
seg = pd.DataFrame(seg_rows).round(3)
print(seg.to_string(index=False))
thr = np.quantile(p_long, 0.80)
fn = err[(err.y == 1) & (err.p < thr)]; fp = err[(err.y == 0) & (err.p >= thr)]
print("missed long-stay pets (not in top 20%%): %d, of which age 0-2m: %.1f%%" % (len(fn), 100 * (fn.age == "0-2m").mean()))
print("flagged but adopted within 100d: %d, of which adopted in <=30d: %.1f%%" % (
    len(fp), 100 * (y5[fp.index] <= 2).mean()))

# ---------------------------------------------------------------- final model + browser export
final_rounds = int(np.mean(iters))
final, _ = fit_lgb(X, y5, groups, rounds=final_rounds)
imp = pd.Series(final.feature_importance("gain"), index=FEATS).sort_values(ascending=False)
imp = (imp / imp.sum()).round(4)
print("\ngain importance\n", imp.to_string())


def flatten(node, feat, thr, left, right, leaves):
    """Children >= 0 point at an internal node, negatives are ~leaf_index."""
    if "leaf_value" in node and "split_feature" not in node:
        leaves.append(node["leaf_value"]); return ~(len(leaves) - 1)
    assert node["decision_type"] == "<=", node["decision_type"]
    i = len(feat); feat.append(node["split_feature"]); thr.append(node["threshold"]); left.append(0); right.append(0)
    left[i] = flatten(node["left_child"], feat, thr, left, right, leaves)
    right[i] = flatten(node["right_child"], feat, thr, left, right, leaves)
    return i


trees = []
for t in final.dump_model()["tree_info"]:
    f, th, l, r, lv = [], [], [], [], []
    root = flatten(t["tree_structure"], f, th, l, r, lv)
    trees.append({"f": f, "t": th, "l": l, "r": r, "v": [round(v, 6) for v in lv], "root": root})

breed_name = breeds.set_index("BreedID").BreedName.to_dict()
export = {
    "features": FEATS, "n_class": 5, "days": DAYS.tolist(), "trees": trees,
    "breeds": [{"id": int(r.BreedID), "type": int(r.Type), "name": r.BreedName, "freq": int(breed_freq.get(r.BreedID, 0))}
               for r in breeds.itertuples()],
    "states": [{"id": int(r.StateID), "name": r.StateName, "freq": int(state_freq.get(r.StateID, 0))} for r in states.itertuples()],
    "mixed_breed_id": MIXED,
    "base_rate": float(y.mean()),
    "risk_quantiles": np.quantile(p_long, np.linspace(0, 1, 101)).round(5).tolist(),
    "cv": {"auc": float(roc_auc_score(y, p_long)), "prec_at_20": topk(p_long, y, 0.2)[0], "folds": N_FOLDS,
           "split": "grouped by rescuer", "n": int(len(X))},
}
json.dump(export, open(f"{OUT}/model.json", "w"), separators=(",", ":"))
print("model.json bytes", os.path.getsize(f"{OUT}/model.json"), "trees", len(trees), "rounds", final_rounds)

# test vectors so the JavaScript scorer can be checked against LightGBM to 1e-6
rs = np.random.RandomState(SEED).choice(len(X), 60, replace=False)
vec = [{"x": X.iloc[i].tolist(), "p": final.predict(X.iloc[[i]])[0].round(8).tolist()} for i in rs]
json.dump(vec, open(f"{OUT}/test_vectors.json", "w"), separators=(",", ":"))

# ---------------------------------------------------------------- artefacts
pd.DataFrame({"PetID": train.PetID, "y5": y5, **{f"p{k}": oof5[:, k] for k in range(5)}}).to_csv(f"{OUT}/oof.csv", index=False)
json.dump({"binary": res.to_dict("records"), "fold_auc": fold_auc, "iters": iters, "ece": e,
           "calibration": cal.reset_index(drop=True).to_dict("records"),
           "days_mae": {"global": float(mean_absolute_error(days_true, base_days)),
                        "age_band": float(mean_absolute_error(days_true, age_days)),
                        "model": float(mean_absolute_error(days_true, exp_days))},
           "qwk": float(qwk), "allocation": alloc.to_dict("records"), "segments": seg.to_dict("records"),
           "importance": imp.to_dict()}, open(f"{OUT}/metrics.json", "w"), indent=1, default=float)

fig, ax = plt.subplots(1, 2, figsize=(11, 4.2))
ax[0].plot([0, 1], [0, 1], "--", c="grey", lw=1); ax[0].plot(cal.p, cal.t, "o-")
ax[0].set_xlabel("predicted long-stay probability"); ax[0].set_ylabel("observed rate"); ax[0].set_title("Calibration (out-of-fold deciles)")
imp.iloc[::-1].plot.barh(ax=ax[1]); ax[1].set_title("Share of gain")
plt.tight_layout(); plt.savefig(f"{OUT}/diagnostics.png", dpi=130)
print("done")
