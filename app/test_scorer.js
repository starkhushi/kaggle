// node test_scorer.js <model.json> <test_vectors.json>
// Checks the browser scorer against LightGBM's own predictions.
const fs = require("fs");
const AFG = require("./scorer.js");
const model = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const vecs = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
let worst = 0;
for (const v of vecs) {
  const p = AFG.predictRaw(model, v.x);
  p.forEach((q, i) => { worst = Math.max(worst, Math.abs(q - v.p[i])); });
}
console.log(`rows ${vecs.length}, max abs difference ${worst.toExponential(2)}`);

// edge cases must not produce NaN
const base = { name: "", type: 1, age: 0, gender: 1, quantity: 1, breed1: 0, breed2: 0, color1: 1, color2: 0, color3: 0, size: 1, fur: 1,
  health: 1, vaccinated: 3, dewormed: 3, sterilized: 3, state: 0, fee: 0, photos: 0, videos: 0, description: "" };
const cases = [base, { ...base, age: 255, quantity: 20, fee: 3000, photos: 30, description: "word ".repeat(1200) },
  { ...base, type: 2, breed1: 266, state: 41326, name: "Oyen 🐱", description: "manja sangat 😺" }];
for (const c of cases) {
  const s = AFG.score(model, c);
  if (!(s.risk >= 0 && s.risk <= 1 && Number.isFinite(s.days))) { console.error("bad score", c, s); process.exit(1); }
  console.log(`risk ${s.risk.toFixed(3)} days ${s.days.toFixed(1)} pct ${s.percentile}`);
}
process.exit(worst < 1e-5 ? 0 : 1);
