// Runs the exported LightGBM trees in the browser. No server, no API call.
// Feature construction mirrors build() in the training notebook line for line.
const AFG = (() => {
  const NO_NAME = new Set(["", "no name", "no name yet", "none", "unnamed", "-"]);

  function features(model, pet) {
    const breed = model._breed || (model._breed = new Map(model.breeds.map(b => [b.id, b.freq])));
    const state = model._state || (model._state = new Map(model.states.map(s => [s.id, s.freq])));
    const name = (pet.name || "").trim().toLowerCase();
    const desc = pet.description || "";
    const words = desc.trim() === "" ? 0 : desc.trim().split(/\s+/).length;
    const colors = [pet.color1, pet.color2, pet.color3].filter(c => c > 0).length;
    const mixed = pet.breed1 === model.mixed_breed_id || pet.breed2 === model.mixed_breed_id || pet.breed1 === 0;
    const f = {
      Type: pet.type, Age: pet.age, Gender: pet.gender, MaturitySize: pet.size, FurLength: pet.fur,
      Vaccinated: pet.vaccinated, Dewormed: pet.dewormed, Sterilized: pet.sterilized, Health: pet.health,
      Quantity: pet.quantity, Fee: pet.fee, PhotoAmt: pet.photos, VideoAmt: pet.videos, Color1: pet.color1,
      n_colors: colors, mixed_breed: mixed ? 1 : 0,
      has_breed2: pet.breed2 > 0 && pet.breed2 !== pet.breed1 ? 1 : 0,
      breed_freq: breed.get(pet.breed1) || 0, state_freq: state.get(pet.state) || 0,
      has_name: !NO_NAME.has(name) && name.length > 1 ? 1 : 0,
      desc_len: [...desc].length, desc_words: words,
      rescuer_listings: Math.max(1, pet.rescuerListings || 1),
    };
    return model.features.map(k => Number(f[k]) || 0);
  }

  function predictRaw(model, x) {
    const k = model.n_class, s = new Array(k).fill(0);
    model.trees.forEach((t, i) => {
      let n = t.root;
      while (n >= 0) n = x[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n];
      s[i % k] += t.v[~n];
    });
    const m = Math.max(...s), e = s.map(v => Math.exp(v - m)), z = e.reduce((a, b) => a + b, 0);
    return e.map(v => v / z);
  }

  // percentile of this risk among the out-of-fold risks of the 14,993 training pets
  function percentile(model, p) {
    const q = model.risk_quantiles;
    let i = 0;
    while (i < q.length - 1 && q[i + 1] <= p) i++;
    return i;
  }

  function score(model, pet) {
    const probs = predictRaw(model, features(model, pet));
    const risk = probs[model.n_class - 1];
    const days = probs.reduce((a, p, i) => a + p * model.days[i], 0);
    return { probs, risk, days, percentile: percentile(model, risk) };
  }

  return { features, predictRaw, score, percentile };
})();
if (typeof module !== "undefined") module.exports = AFG;
