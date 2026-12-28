// Rules used by both the browser and the server, so a goal or a fee split is computed the same way in both places.
const LS = (() => {
  // Care-cost assumptions in RM. They are the only hand-set numbers in a goal and are shown to the user.
  const COST = {
    dogDaily: { 1: 5, 2: 7, 3: 9, 4: 11 }, catDaily: 4,
    vaccinate: 60, deworm: 25, sterilize: { 1: 220, 2: 150 },
    platformShare: 0.05, gatewayFee: 0.03,
  };
  const LIMIT = { pledges: 5, windowMs: 10 * 60 * 1000, minDwellMs: 2000, maxAmount: 2000, listings: 5, receipts: 10 };
  const rm = v => "RM" + Math.round(v).toLocaleString("en-MY");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

  // amounts on the server are whole sen (1 RM = 100 sen) so splits never drift
  function split(amountSen) {
    const gateway = Math.round(amountSen * COST.gatewayFee), platform = Math.round(amountSen * COST.platformShare);
    return { gateway, platform, net: amountSen - gateway - platform };
  }

  function carePlan(pet, s) {
    const daily = (pet.type === 1 ? COST.dogDaily[pet.size] || 7 : COST.catDaily) * pet.quantity;
    const days = Math.max(7, Math.round(s.days));
    const items = [[`Food and litter, about ${days} days × ${rm(daily)}`, days * daily]];
    if (pet.vaccinated !== 1) items.push(["Vaccination", COST.vaccinate * pet.quantity]);
    if (pet.dewormed !== 1) items.push(["Deworming", COST.deworm * pet.quantity]);
    if (pet.sterilized !== 1 && pet.age >= 6) items.push(["Sterilisation", COST.sterilize[pet.type] * pet.quantity]);
    return { daily, days, items, goal: Math.round(items.reduce((a, b) => a + b[1], 0) / 5) * 5 };
  }

  // Coerce anything a client sends into a well-formed listing. The server never trusts a goal or score from the client.
  function cleanPet(x) {
    const n = (k, lo, hi) => clamp(Math.round(Number(x[k])), lo, hi);
    const text = (k, max) => String(x[k] == null ? "" : x[k]).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, max);
    return {
      name: text("name", 40).trim(), type: n("type", 1, 2), age: n("age", 0, 255), gender: n("gender", 1, 3),
      quantity: n("quantity", 1, 20), breed1: n("breed1", 0, 400), breed2: n("breed2", 0, 400),
      color1: n("color1", 1, 7), color2: n("color2", 0, 7), color3: n("color3", 0, 7), size: n("size", 1, 4), fur: n("fur", 1, 3),
      health: n("health", 1, 3), vaccinated: n("vaccinated", 1, 3), dewormed: n("dewormed", 1, 3), sterilized: n("sterilized", 1, 3),
      state: n("state", 0, 99999), fee: n("fee", 0, 3000), photos: n("photos", 0, 30), videos: n("videos", 0, 8),
      rescuerListings: n("rescuerListings", 1, 500), description: text("description", 6000),
    };
  }

  // synthetic demo profiles (seeded, so every visitor and the server see the same board)
  function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function demoPets() {
    const r = rng(20261223), pick = a => a[Math.floor(r() * a.length)];
    const names = ["Milo", "Luna", "Oyen", "Comel", "Biscuit", "Tompok", "Coco", "Shadow", "Mochi", "Lucky", "Putih", "Ginger", "Bobby", "Kopi", "Nala", "Teddy", "Snowy", "Hitam", "Daisy", "Max", "Kiki", "Bruno", "Manja", "Pepper", "Belang", "Rocky", "Susu", "Tiger", "Bella", "Jojo"];
    const dogBreeds = [307, 307, 307, 307, 141, 205, 179, 109], catBreeds = [266, 266, 266, 265, 264, 299, 292, 285];
    const states = [41326, 41326, 41326, 41401, 41401, 41327, 41336, 41330];
    const traits = ["very gentle with children", "playful and full of energy", "a little shy at first but warms up quickly", "calm and loves to nap near people", "good with other animals", "toilet trained", "found near a food court and fostered since", "rescued from a construction site", "loves cuddles and belly rubs", "alert and makes a good companion"];
    const ages = [1, 2, 2, 3, 3, 4, 6, 8, 12, 18, 24, 36, 48, 72, 96];
    return names.map((name, i) => {
      const type = r() < 0.54 ? 1 : 2, age = pick(ages), yn = () => (r() < 0.45 ? 1 : r() < 0.8 ? 2 : 3);
      const n = 1 + Math.floor(r() * 4), bits = [];
      for (let k = 0; k < n; k++) bits.push(pick(traits));
      const description = r() < 0.12 ? "For adoption." : `${name} is ${[...new Set(bits)].join(", ")}. Looking for a loving home${r() < 0.5 ? " that can keep them indoors" : ""}. Please contact for viewing.`;
      return {
        id: "demo" + i, name, type, age, gender: r() < 0.5 ? 1 : 2, quantity: 1,
        breed1: pick(type === 1 ? dogBreeds : catBreeds), breed2: 0,
        color1: 1 + Math.floor(r() * 7), color2: r() < 0.5 ? 7 : 0, color3: 0,
        size: type === 2 ? pick([1, 2]) : pick([1, 2, 2, 3]), fur: pick([1, 1, 2, 3]), health: r() < 0.93 ? 1 : 2,
        vaccinated: age < 3 ? 2 : yn(), dewormed: yn(), sterilized: age < 6 ? 2 : yn(),
        state: pick(states), fee: r() < 0.84 ? 0 : pick([50, 100, 150]),
        photos: pick([0, 1, 1, 2, 3, 3, 4, 5, 7]), videos: 0, rescuerListings: pick([1, 1, 1, 2, 3, 5, 12, 40]), description, raisedFrac: r() * 0.75,
      };
    });
  }

  return { COST, LIMIT, rm, clamp, split, carePlan, cleanPet, demoPets };
})();
if (typeof module !== "undefined") module.exports = LS;
