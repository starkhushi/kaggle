"use strict";
// Care-cost assumptions in RM. They are the only hand-set numbers in the goal and are shown to the user.
const COST = {
  dogDaily: { 1: 5, 2: 7, 3: 9, 4: 11 }, catDaily: 4,
  vaccinate: 60, deworm: 25, sterilize: { 1: 220, 2: 150 },
  platformShare: 0.05, gatewayFee: 0.03,
};
const LIMIT = { pledges: 5, windowMs: 10 * 60 * 1000, minDwellMs: 2000, maxAmount: 2000, listings: 5 };
const COLORS = ["", "Black", "Brown", "Golden", "Yellow", "Cream", "Gray", "White"];
const SWATCH = ["#ddd", "#3a3836", "#8a5a3c", "#d9a441", "#e8cf6a", "#f0e2c4", "#9aa0a6", "#f4f1ea"];
const KEY = "longstay_v1";
const $ = s => document.querySelector(s);
const rm = v => "RM" + Math.round(v).toLocaleString("en-MY");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

let MODEL, PETS = [], filterType = 0;
const store = (() => {
  let s = { pets: [], pledges: [] };
  try { s = Object.assign(s, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* private mode */ }
  return { get: () => s, save: () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } } };
})();

// ---------- synthetic demo profiles (seeded, so every visitor sees the same board)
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

// ---------- scoring + goal
function carePlan(pet, s) {
  const daily = (pet.type === 1 ? COST.dogDaily[pet.size] || 7 : COST.catDaily) * pet.quantity;
  const days = Math.max(7, Math.round(s.days));
  const items = [[`Food and litter, about ${days} days × ${rm(daily)}`, days * daily]];
  if (pet.vaccinated !== 1) items.push(["Vaccination", COST.vaccinate * pet.quantity]);
  if (pet.dewormed !== 1) items.push(["Deworming", COST.deworm * pet.quantity]);
  if (pet.sterilized !== 1 && pet.age >= 6) items.push(["Sterilisation", COST.sterilize[pet.type] * pet.quantity]);
  return { daily, days, items, goal: Math.round(items.reduce((a, b) => a + b[1], 0) / 5) * 5 };
}
function enrich(pet) {
  const s = AFG.score(MODEL, pet), plan = carePlan(pet, s);
  const pledged = store.get().pledges.filter(p => p.petId === pet.id).reduce((a, p) => a + p.amount, 0);
  const raised = Math.min(plan.goal, Math.round((pet.raisedFrac || 0) * plan.goal) + pledged);
  const band = s.percentile >= 80 ? "high" : s.percentile >= 50 ? "mid" : "low";
  return { ...pet, s, plan, raised, band };
}
const SPEED = ["Same day", "Within a week", "8–30 days", "31–90 days", "100+ days"];
const bandLabel = { high: "High need", mid: "Medium need", low: "Lower need" };
const ageText = m => m < 12 ? `${m} mo` : `${Math.floor(m / 12)} yr${m >= 24 ? "s" : ""}${m % 12 ? " " + m % 12 + " mo" : ""}`;
const breedName = id => (MODEL.breeds.find(b => b.id === id) || {}).name || "Unknown breed";
const stateName = id => (MODEL.states.find(b => b.id === id) || {}).name || "";

// ---------- board
function loadPets() { PETS = [...store.get().pets, ...demoPets()].map(enrich); }
function renderBoard() {
  const sort = $("#sort").value;
  const list = PETS.filter(p => !filterType || p.type === filterType).sort((a, b) =>
    sort === "gap" ? (b.plan.goal - b.raised) - (a.plan.goal - a.raised) :
    sort === "close" ? (b.raised / b.plan.goal) - (a.raised / a.plan.goal) : b.s.risk - a.s.risk);
  $("#grid").innerHTML = list.map((p, i) => {
    const full = p.raised >= p.plan.goal;
    return `<article class="card" style="animation-delay:${Math.min(i, 12) * 45}ms"><div class="inner">
     <div class="face front">
      <div class="head"><div class="ava" style="background:${SWATCH[p.color1]}55">${p.type === 1 ? "🐶" : "🐱"}</div>
        <div><h3>${esc(p.name || "No name yet")}</h3><div class="sub">${p.type === 1 ? "Dog" : "Cat"} · ${ageText(p.age)} · ${esc(breedName(p.breed1))} · ${esc(stateName(p.state))}</div></div></div>
      <div><span class="badge ${p.band}">${bandLabel[p.band]}</span>${p.id.startsWith("user") ? '<span class="badge new">Your listing</span>' : ""}</div>
      <div class="risk"><b>${Math.round(p.s.risk * 100)}%</b> chance of waiting 100+ days</div>
      <div class="desc">${esc(p.description)}</div>
      <div><div class="bar"><i style="width:${100 * p.raised / p.plan.goal}%"></i></div>
        <div class="fund"><span>${rm(p.raised)} raised</span><span>goal ${rm(p.plan.goal)}</span></div></div>
      <div class="actions"><button class="primary" data-sponsor="${esc(p.id)}" ${full ? "disabled" : ""}>${full ? "Fully funded" : "Sponsor " + esc(p.name || "this pet")}</button>
        <button class="ghost" data-flip title="See how the estimate breaks down">Why?</button></div>
     </div>
     <div class="face back">
      <div class="backHead"><h3>Why ${esc(p.name || "this pet")}?</h3><button class="ghost" data-flip>← Back</button></div>
      <div class="dist">${p.s.probs.map((v, k) => `<span>${SPEED[k]}</span><div class="bar ${k === 4 ? "last" : ""}"><i style="width:${v * 100}%"></i></div><span>${Math.round(v * 100)}%</span>`).join("")}</div>
      <table>${p.plan.items.map(([k, v]) => `<tr><td>${k}</td><td>${rm(v)}</td></tr>`).join("")}<tr class="total"><td>Care goal</td><td>${rm(p.plan.goal)}</td></tr></table>
      <p class="muted">Higher predicted wait than ${p.s.percentile}% of past listings.</p>
     </div>
    </div></article>`;
  }).join("") || '<p class="muted">No pets match this filter.</p>';
  const goal = PETS.reduce((a, p) => a + p.plan.goal, 0), raised = PETS.reduce((a, p) => a + p.raised, 0);
  const vals = [PETS.filter(p => p.band === "high").length, raised, goal - raised], cap = ["high-need pets", "raised so far", "still needed"];
  if (!$("#stats").children.length) $("#stats").innerHTML = cap.map(c => `<div class="stat"><b>0</b><span>${c}</span></div>`).join("");
  [...$("#stats").querySelectorAll("b")].forEach((el, k) => countTo(el, vals[k], k ? rm : String));
}
const MOTION = !matchMedia("(prefers-reduced-motion: reduce)").matches;
function countTo(el, to, fmt) {
  const from = +el.dataset.v || 0, t0 = performance.now(); el.dataset.v = to;
  if (!MOTION || from === to) { el.textContent = fmt(to); return; }
  const step = t => { const k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
// pointer-driven tilt: cards lean toward the cursor, the hero tiles follow it
function initTilt() {
  if (!MOTION || !matchMedia("(hover: hover)").matches) return;
  const grid = $("#grid"); let cur = null;
  const reset = c => { c.style.setProperty("--rx", "0deg"); c.style.setProperty("--ry", "0deg"); c.classList.remove("tilt"); };
  grid.addEventListener("pointermove", e => {
    const c = e.target.closest(".card");
    if (cur && cur !== c) reset(cur);
    cur = c; if (!c) return;
    const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    c.classList.add("tilt");
    c.style.setProperty("--ry", ((x - 0.5) * 14).toFixed(2) + "deg"); c.style.setProperty("--rx", ((0.5 - y) * 12).toFixed(2) + "deg");
    c.style.setProperty("--mx", (x * 100).toFixed(1) + "%"); c.style.setProperty("--my", (y * 100).toFixed(1) + "%");
  });
  grid.addEventListener("pointerleave", () => { if (cur) reset(cur); cur = null; });
  const hero = document.querySelector(".hero"), scene = $("#scene");
  hero.addEventListener("pointermove", e => {
    const r = hero.getBoundingClientRect();
    scene.style.setProperty("--sy", (-16 + ((e.clientX - r.left) / r.width - 0.5) * 22).toFixed(2) + "deg");
    scene.style.setProperty("--sx", (8 + (0.5 - (e.clientY - r.top) / r.height) * 16).toFixed(2) + "deg");
  });
  hero.addEventListener("pointerleave", () => { scene.style.removeProperty("--sx"); scene.style.removeProperty("--sy"); });
}
function burst(host) {
  if (!MOTION) return;
  for (let i = 0; i < 16; i++) {
    const s = document.createElement("span"); s.className = "heart"; s.textContent = ["💛", "🧡", "🐾", "✨"][i % 4];
    s.style.setProperty("--dx", (Math.random() * 300 - 150).toFixed(0) + "px"); s.style.setProperty("--dy", (-120 - Math.random() * 180).toFixed(0) + "px");
    s.style.setProperty("--rot", (Math.random() * 360 - 180).toFixed(0) + "deg"); s.style.animationDelay = (i * 25) + "ms";
    host.appendChild(s); s.addEventListener("animationend", () => s.remove());
  }
}

// ---------- simulated checkout
function openPay(id) {
  const p = PETS.find(x => x.id === id); if (!p) return;
  const opened = Date.now(), gap = p.plan.goal - p.raised;
  let amount = Math.min(25, gap), monthly = false;
  const body = $("#payBody");
  const draw = () => {
    const fee = amount * COST.gatewayFee, plat = amount * COST.platformShare, net = amount - fee - plat;
    body.innerHTML = `<h2>Sponsor ${esc(p.name || "this pet")}</h2>
      <p class="muted">${Math.round(p.s.risk * 100)}% chance of waiting 100+ days · ${rm(gap)} still needed</p>
      <div class="chips" id="amt">${[10, 25, 50, 100].map(v => `<button type="button" data-a="${v}" class="${v === amount ? "on" : ""}">RM${v}</button>`).join("")}
        <input id="custom" type="number" min="1" max="${LIMIT.maxAmount}" placeholder="Other" style="width:90px" value="${[10, 25, 50, 100].includes(amount) ? "" : amount}"></div>
      <div class="chips" id="freq"><button type="button" data-m="0" class="${monthly ? "" : "on"}">One time</button><button type="button" data-m="1" class="${monthly ? "on" : ""}">Monthly until adopted</button></div>
      <table><tr><td>Covers about</td><td>${Math.max(1, Math.floor(net / p.plan.daily))} days of food</td></tr>
        <tr><td>To the rescuer</td><td>${rm(net)}</td></tr><tr><td>PetFinder.my platform share (5%)</td><td>RM${plat.toFixed(2)}</td></tr>
        <tr><td>Payment gateway (3%)</td><td>RM${fee.toFixed(2)}</td></tr><tr class="total"><td>You pay${monthly ? " each month" : ""}</td><td>${rm(amount)}</td></tr></table>
      <div class="cardbox">Sandbox checkout · test card 4242 4242 4242 4242 · nothing is charged</div>
      <input class="hp" id="hp" tabindex="-1" aria-hidden="true">
      <div class="err" id="payErr"></div>
      <button class="primary" type="button" id="payGo" style="width:100%">Confirm ${rm(amount)}${monthly ? " / month" : ""}</button>`;
  };
  draw();
  body.onclick = e => {
    const t = e.target;
    if (t.dataset.a) { amount = +t.dataset.a; draw(); }
    else if (t.dataset.m) { monthly = t.dataset.m === "1"; draw(); }
    else if (t.id === "payGo") {
      const now = Date.now(), recent = store.get().pledges.filter(x => now - x.ts < LIMIT.windowMs);
      const err = $("#hp").value ? "Could not process this pledge." :
        now - opened < LIMIT.minDwellMs ? "Please take a moment to review before confirming." :
        recent.length >= LIMIT.pledges ? "Too many pledges from this device. Please try again in a few minutes." :
        !(amount >= 1 && amount <= LIMIT.maxAmount) ? `Enter an amount between RM1 and RM${LIMIT.maxAmount}.` : "";
      if (err) { $("#payErr").textContent = err; return; }
      const paid = Math.min(amount, gap);
      store.get().pledges.push({ petId: p.id, amount: paid, monthly, ts: now }); store.save();
      loadPets(); renderBoard();
      body.onclick = null;
      body.innerHTML = `<div class="ok"><div class="tick">💛</div><h2>Thank you</h2>
        <p>Your simulated ${monthly ? "monthly " : ""}pledge of <b>${rm(paid)}</b> for ${esc(p.name || "this pet")} is recorded.</p>
        <p class="muted">Receipt LS-${now.toString(36).toUpperCase()} · sandbox, no charge made</p>
        <button class="primary" value="cancel">Back to the board</button></div>`;
      burst(body);
    }
  };
  body.oninput = e => { if (e.target.id === "custom") { amount = clamp(Math.floor(+e.target.value), 0, 1e9); const b = $("#payGo"); if (b) b.textContent = `Confirm ${rm(amount)}${monthly ? " / month" : ""}`; } };
  body.onchange = e => { if (e.target.id === "custom" && amount > 0) draw(); };
  $("#pay").showModal();
}

// ---------- listing form
function readForm() {
  const f = new FormData($("#petForm")), n = (k, lo, hi) => clamp(Math.round(+f.get(k)), lo, hi);
  return {
    name: (f.get("name") || "").slice(0, 40), type: n("type", 1, 2), age: n("age", 0, 255), gender: n("gender", 1, 3),
    quantity: n("quantity", 1, 20), breed1: n("breed1", 0, 400), breed2: n("breed2", 0, 400),
    color1: n("color1", 1, 7), color2: n("color2", 0, 7), color3: n("color3", 0, 7), size: n("size", 1, 4), fur: n("fur", 1, 3),
    health: n("health", 1, 3), vaccinated: n("vaccinated", 1, 3), dewormed: n("dewormed", 1, 3), sterilized: n("sterilized", 1, 3),
    state: n("state", 0, 99999), fee: n("fee", 0, 3000), photos: n("photos", 0, 30), videos: n("videos", 0, 8), rescuerListings: n("rescuerListings", 1, 500),
    description: (f.get("description") || "").slice(0, 6000),
  };
}
function whatIf(pet, base) {
  const longDesc = "x".repeat(8).concat(" ").repeat(45);   // ~400 characters, 45 words
  const tries = [
    [pet.photos < 5, "at least 5 photos", { photos: 5 }],
    [pet.description.trim().split(/\s+/).length < 40, "a fuller description (around 45 words)", { description: longDesc }],
    [!(pet.name || "").trim(), "a name", { name: "Buddy" }],
    [pet.videos < 1, "a short video", { videos: 1 }],
    [pet.vaccinated !== 1, "vaccination done", { vaccinated: 1 }],
  ];
  return tries.filter(t => t[0]).map(([, label, ch]) => ({ label, drop: base - AFG.score(MODEL, { ...pet, ...ch }).risk }))
    .filter(t => t.drop >= 0.01).sort((a, b) => b.drop - a.drop).slice(0, 3);
}
function renderEstimate() {
  const pet = readForm(), p = enrich({ ...pet, id: "preview" });
  const labels = SPEED;
  const tips = whatIf(pet, p.s.risk);
  $("#estimate").innerHTML = `<h2>Estimate for ${esc(pet.name || "this pet")}</h2>
    <div class="gaugeRow"><div class="gauge ${p.band}" style="--p:${(p.s.risk * 100).toFixed(1)}"><div class="big">${Math.round(p.s.risk * 100)}%</div></div>
    <div>chance of still waiting after 100 days<br><span class="badge ${p.band}">${bandLabel[p.band]}</span></div></div>
    <p class="muted">Higher than ${p.s.percentile}% of the ${MODEL.cv.n.toLocaleString()} past listings the model was tested on. Average across those listings: ${Math.round(MODEL.base_rate * 100)}%.</p>
    <div class="dist">${p.s.probs.map((v, i) => `<span>${labels[i]}</span><div class="bar ${i === 4 ? "last" : ""}"><i style="width:${v * 100}%"></i></div><span>${Math.round(v * 100)}%</span>`).join("")}</div>
    <h3>Suggested care goal</h3>
    <table>${p.plan.items.map(([k, v]) => `<tr><td>${k}</td><td>${rm(v)}</td></tr>`).join("")}<tr class="total"><td>Goal</td><td>${rm(p.plan.goal)}</td></tr></table>
    <p class="muted">Expected days in care are a lower bound: the training data stops counting at 100 days.</p>
    ${tips.length ? `<h3>Listings like this tend to wait less with</h3><ul class="tips">${tips.map(t => `<li>${t.label}: ${Math.round(p.s.risk * 100)}% → ${Math.round((p.s.risk - t.drop) * 100)}%</li>`).join("")}</ul>
    <p class="muted">These are patterns in past listings, not guarantees.</p>` : ""}`;
}
function fillSelects() {
  const f = $("#petForm"), type = +f.type.value;
  const opts = MODEL.breeds.filter(b => b.type === type || b.id === MODEL.mixed_breed_id).sort((a, b) => (a.type !== type) - (b.type !== type) || b.freq - a.freq || a.name.localeCompare(b.name));
  f.breed1.innerHTML = opts.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join("");
  f.breed2.innerHTML = '<option value="0">None</option>' + f.breed1.innerHTML;
}
function initForm() {
  const f = $("#petForm");
  f.state.innerHTML = [...MODEL.states].sort((a, b) => b.freq - a.freq).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
  const col = COLORS.map((c, i) => i ? `<option value="${i}">${c}</option>` : "").join("");
  f.color1.innerHTML = col; f.color2.innerHTML = f.color3.innerHTML = '<option value="0">None</option>' + col;
  fillSelects(); renderEstimate();
  f.addEventListener("input", e => { if (e.target.name === "type") fillSelects(); renderEstimate(); });
  f.addEventListener("submit", e => {
    e.preventDefault();
    const msg = $("#formMsg"), mine = store.get().pets;
    if (f.website.value) { msg.textContent = "Could not publish this listing."; return; }
    if (mine.length >= LIMIT.listings) { msg.textContent = `Demo limit reached (${LIMIT.listings} listings per device).`; return; }
    mine.unshift({ ...readForm(), id: "user" + Date.now(), raisedFrac: 0 }); store.save();
    loadPets(); renderBoard(); msg.textContent = ""; showTab("board"); window.scrollTo(0, 0);
  });
}

// ---------- numbers tab
function renderCalc() {
  const v = id => Math.max(0, +$(id).value || 0);
  const users = v("#cUsers"), gross = users * v("#cConv") / 100 * v("#cGift");
  const gate = gross * v("#cGate") / 100, plat = gross * v("#cPlat") / 100, host = v("#cHost"), net = gross - gate - plat;
  $("#calcOut").innerHTML = `<table><tr><td>Sponsors</td><td>${Math.round(users * v("#cConv") / 100)}</td></tr>
    <tr><td>Gross raised</td><td>${rm(gross)}</td></tr><tr><td>Payment gateway</td><td>− ${rm(gate)}</td></tr>
    <tr><td>Platform share to PetFinder.my</td><td>− ${rm(plat)}</td></tr><tr><td>Hosting + inference</td><td>${rm(host)}</td></tr>
    <tr class="total"><td>Reaches rescuers</td><td>${rm(net)}</td></tr>
    <tr><td>Platform margin after hosting</td><td>${rm(plat - host)}</td></tr></table>`;
}
function renderModelCard() {
  const c = MODEL.cv;
  $("#modelCard").innerHTML = `Gradient-boosted trees (${MODEL.trees.length} small trees, ${MODEL.features.length} listing fields), tested on ${c.n.toLocaleString()} past PetFinder.my listings with ${c.folds}-fold validation ${esc(c.split)}, so it is always scored on rescuers it has not seen.
    ROC-AUC ${c.auc.toFixed(3)}. Of the top 20% of pets it flags, ${Math.round(c.prec_at_20 * 100)}% really did wait 100+ days, against ${Math.round(MODEL.base_rate * 100)}% if pets were picked at random.`;
}

function showTab(id) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("on", t.id === id));
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === id));
}

fetch("model.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(m => {
  MODEL = m; loadPets(); renderBoard(); initForm(); renderCalc(); renderModelCard();
  $("#tabs").onclick = e => e.target.dataset.tab && showTab(e.target.dataset.tab);
  $("#fType").onclick = e => { if (!e.target.dataset.v) return; filterType = +e.target.dataset.v; [...e.currentTarget.children].forEach(b => b.classList.toggle("on", b === e.target)); renderBoard(); };
  $("#sort").onchange = renderBoard;
  $("#grid").onclick = e => {
    if (e.target.dataset.sponsor) openPay(e.target.dataset.sponsor);
    else if ("flip" in e.target.dataset) e.target.closest(".card").classList.toggle("flip");
  };
  initTilt();
  document.querySelector(".calc").oninput = renderCalc;
}).catch(e => { $("#grid").innerHTML = `<p class="muted">Could not load the model (${esc(e.message)}). Please reload.</p>`; });
