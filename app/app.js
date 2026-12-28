"use strict";
const { COST, LIMIT, rm, clamp, carePlan, demoPets } = LS;
const COLORS = ["", "Black", "Brown", "Golden", "Yellow", "Cream", "Gray", "White"];
const SWATCH = ["#ddd", "#3a3836", "#8a5a3c", "#d9a441", "#e8cf6a", "#f0e2c4", "#9aa0a6", "#f4f1ea"];
const KEY = "longstay_v1";
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let MODEL, PETS = [], filterType = 0;
let SHARED = false;      // true when the backend answers; otherwise the app runs from this browser's storage only
const store = (() => {
  let s = { pets: [], pledges: [], token: null };
  try { s = Object.assign(s, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* private mode */ }
  return { get: () => s, save: () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } } };
})();

// ---------- backend
async function api(method, path, body) {
  const headers = { "content-type": "application/json" }, token = store.get().token;
  if (token) headers["x-rescuer-token"] = token;
  const r = await fetch("/api/" + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Something went wrong. Please try again."), { status: r.status, code: j.code });
  return j;
}
async function refresh() {
  if (SHARED) {
    try { PETS = (await api("GET", "board")).pets.map(enrich); } catch (e) { /* keep the last board on a failed refresh */ }
  } else PETS = [...store.get().pets, ...demoPets()].map(enrich);
  renderBoard();
}

// ---------- scoring + goal
function enrich(pet) {
  const s = AFG.score(MODEL, pet), plan = carePlan(pet, s);
  const pledged = store.get().pledges.filter(p => p.petId === pet.id).reduce((a, p) => a + p.amount, 0);
  const raised = SHARED && typeof pet.raised === "number" ? Math.min(plan.goal, pet.raised)
    : Math.min(plan.goal, Math.round((pet.raisedFrac || 0) * plan.goal) + pledged);
  const band = s.percentile >= 80 ? "high" : s.percentile >= 50 ? "mid" : "low";
  return { ...pet, s, plan, raised, band };
}
const SPEED = ["Same day", "Within a week", "8–30 days", "31–90 days", "100+ days"];
const bandLabel = { high: "High need", mid: "Medium need", low: "Lower need" };
const ageText = m => m < 12 ? `${m} mo` : `${Math.floor(m / 12)} yr${m >= 24 ? "s" : ""}${m % 12 ? " " + m % 12 + " mo" : ""}`;
const breedName = id => (MODEL.breeds.find(b => b.id === id) || {}).name || "Unknown breed";
const stateName = id => (MODEL.states.find(b => b.id === id) || {}).name || "";

// ---------- board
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
      <div><span class="badge ${p.band}">${bandLabel[p.band]}</span>${p.mine || p.id.startsWith("user") ? `<span class="badge new">${p.status === "pending" ? "Yours · pending review" : "Your listing"}</span>` : ""}</div>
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

// ---------- checkout (sandbox gateway on the server, or this browser only when offline)
function openPay(id) {
  const p = PETS.find(x => x.id === id); if (!p) return;
  const opened = Date.now(), gap = p.plan.goal - p.raised;
  let amount = Math.min(25, gap), monthly = false, busy = false, intent = null;
  const card = { number: "4242 4242 4242 4242", exp: "12/34", cvc: "123" };
  const body = $("#payBody");
  const session = SHARED ? api("POST", "checkout", { petId: p.id }).then(i => { intent = i; }).catch(e => { const el = $("#payErr"); if (el) el.textContent = e.message; }) : null;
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
      <div class="cardbox"><div class="cardrow"><label>Card number<input id="ccNum" inputmode="numeric" autocomplete="off" maxlength="23" value="${esc(card.number)}"></label>
        <label>Expiry<input id="ccExp" autocomplete="off" maxlength="7" placeholder="MM/YY" value="${esc(card.exp)}"></label>
        <label>CVC<input id="ccCvc" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(card.cvc)}"></label></div>
        Sandbox gateway · only test cards work (4242… succeeds, 4000 0000 0000 0002 is declined) · nothing is charged</div>
      <input class="hp" id="hp" tabindex="-1" aria-hidden="true">
      <div class="err" id="payErr"></div>
      <button class="primary" type="button" id="payGo" style="width:100%">Confirm ${rm(amount)}${monthly ? " / month" : ""}</button>`;
  };
  const done = (paid, receiptNo, toRescuer) => {
    body.onclick = null;
    body.innerHTML = `<div class="ok"><div class="tick">💛</div><h2>Thank you</h2>
      <p>Your ${monthly ? "monthly " : ""}pledge of <b>${rm(paid)}</b> for ${esc(p.name || "this pet")} is recorded.${toRescuer ? ` ${rm(toRescuer)} goes to the rescuer.` : ""}</p>
      <p class="muted">Receipt ${esc(receiptNo)} · sandbox, no charge made</p>
      <button class="primary" value="cancel">Back to the board</button></div>`;
    burst(body);
  };
  const localCheck = now => $("#hp").value ? "Could not process this pledge." :
    now - opened < LIMIT.minDwellMs ? "Please take a moment to review before confirming." :
    store.get().pledges.filter(x => now - x.ts < LIMIT.windowMs).length >= LIMIT.pledges ? "Too many pledges from this device. Please try again in a few minutes." :
    !(amount >= 1 && amount <= LIMIT.maxAmount) ? `Enter an amount between RM1 and RM${LIMIT.maxAmount}.` :
    card.number.replace(/\D/g, "") !== "4242424242424242" ? "This is a sandbox. Use the test card 4242 4242 4242 4242." : "";
  draw();
  body.onclick = async e => {
    const t = e.target;
    if (t.dataset.a) { amount = +t.dataset.a; draw(); }
    else if (t.dataset.m) { monthly = t.dataset.m === "1"; draw(); }
    else if (t.id === "payGo" && !busy) {
      const now = Date.now(), err = $("#payErr");
      if (!SHARED) {
        const msg = localCheck(now);
        if (msg) { err.textContent = msg; return; }
        const paid = Math.min(amount, gap);
        store.get().pledges.push({ petId: p.id, amount: paid, monthly, ts: now }); store.save();
        await refresh(); done(paid, "LS-" + now.toString(36).toUpperCase());
        return;
      }
      busy = true; t.disabled = true; err.textContent = "";
      try {
        await session;
        if (!intent) throw new Error("Checkout could not be started. Please close this and try again.");
        const r = await api("POST", "checkout/confirm", { ...intent, amount, monthly, card, hp: $("#hp").value });
        await refresh(); done(r.amount, r.receiptNo, r.toRescuer);
      } catch (x) { busy = false; const b = $("#payGo"); if (b) b.disabled = false; const el = $("#payErr"); if (el) el.textContent = x.message; }
    }
  };
  body.oninput = e => {
    const t = e.target;
    if (t.id === "custom") { amount = clamp(Math.floor(+t.value), 0, 1e9); const b = $("#payGo"); if (b) b.textContent = `Confirm ${rm(amount)}${monthly ? " / month" : ""}`; }
    else if (t.id === "ccNum") card.number = t.value; else if (t.id === "ccExp") card.exp = t.value; else if (t.id === "ccCvc") card.cvc = t.value;
  };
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
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const msg = $("#formMsg"), mine = store.get().pets, btn = f.querySelector("button[type=submit]");
    if (SHARED) {
      btn.disabled = true; msg.textContent = "";
      try {
        const r = await api("POST", "pets", { ...readForm(), website: f.website.value });
        if (r.token) { store.get().token = r.token; store.save(); }
        await refresh(); renderMine(); showTab("board"); window.scrollTo(0, 0);
      } catch (x) { msg.textContent = x.message; }
      btn.disabled = false; return;
    }
    if (f.website.value) { msg.textContent = "Could not publish this listing."; return; }
    if (mine.length >= LIMIT.listings) { msg.textContent = `Demo limit reached (${LIMIT.listings} listings per device).`; return; }
    mine.unshift({ ...readForm(), id: "user" + Date.now(), raisedFrac: 0 }); store.save();
    refresh(); msg.textContent = ""; showTab("board"); window.scrollTo(0, 0);
  });
}

// ---------- rescuer dashboard: receipts, payouts, adoption
const STATUS = { pending: "Pending review", live: "Live", adopted: "Adopted", rejected: "Not approved" };
const CATS = { food: "Food and litter", vet: "Vet", supplies: "Supplies", transport: "Transport" };
function shrinkImage(file) {      // receipts are photographed on phones; send a small JPEG, not the original
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      let q = 0.7, side = 1000, out = "";
      for (let i = 0; i < 5; i++) {
        const k = Math.min(1, side / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); out = c.toDataURL("image/jpeg", q);
        if (out.length < 260000) break;
        side *= 0.75; q -= 0.08;
      }
      URL.revokeObjectURL(url); out.length < 260000 ? resolve(out) : reject(new Error("That photo is too large. Try a smaller one."));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not an image.")); };
    img.src = url;
  });
}
async function renderMine(note) {
  const host = $("#mineBody");
  if (!SHARED) { host.innerHTML = '<p class="muted">Receipts and payouts need the shared backend, which is not reachable right now. Listings you add are kept in this browser.</p>'; return; }
  let m;
  try { m = await api("GET", "manage"); } catch (e) { host.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (!m.known || !m.pets.length) { host.innerHTML = '<p class="muted">You have not listed a pet yet. Use “List a pet”, then come back here to claim care costs.</p>'; return; }
  host.innerHTML = `${note ? `<p class="notice">${esc(note)}</p>` : ""}
    <p class="muted">${m.verified ? "Your account is verified, so approved receipts are paid straight away." : "Your first listing is still being reviewed. Approved receipts are held until then."}
    ${m.carry ? ` ${rm(m.carry)} left from an adopted pet will move to your next listing.` : ""}</p>
    ${m.pets.map(p => `<div class="mypet" data-pet="${esc(p.id)}">
      <div class="myhead"><h3>${p.type === 1 ? "🐶" : "🐱"} ${esc(p.name || "No name yet")}</h3><span class="chip ${p.status}">${STATUS[p.status]}</span></div>
      <div class="ledger"><div><b>${rm(p.raised)}</b><span>raised of ${rm(p.goal)}</span></div><div><b>${rm(p.received)}</b><span>received after fees</span></div>
        <div><b>${rm(p.paid)}</b><span>paid out</span></div><div><b>${rm(p.held)}</b><span>held</span></div><div><b>${rm(p.available)}</b><span>can still be claimed</span></div></div>
      ${p.receipts.length ? `<table>${p.receipts.map(r => `<tr><td>${CATS[r.category]}${r.note ? " · " + esc(r.note) : ""}</td><td>${rm(r.amount)}</td>
        <td>${r.status === "pending" ? "Waiting for review" : r.status === "rejected" ? "Not approved" : r.payoutStatus === "held" ? `${rm(r.payout)} held` : `${rm(r.payout)} paid`}</td></tr>`).join("")}</table>` : ""}
      ${p.status === "pending" || p.status === "live" ? `<form class="receipt"><label>Amount (RM)<input name="amount" type="number" min="1" max="5000" step="0.01" required></label>
        <label>For<select name="category">${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
        <label>Note<input name="note" maxlength="200" placeholder="e.g. vaccination at the clinic"></label>
        <label>Receipt photo<input name="photo" type="file" accept="image/*"></label>
        <button class="primary" type="submit">Submit receipt</button><button class="ghost" type="button" data-adopt>Mark as adopted</button></form>` : ""}
      <p class="err"></p></div>`).join("")}`;
}
function initMine() {
  const host = $("#mineBody");
  host.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, box = f.closest(".mypet"), err = box.querySelector(".err"), btn = f.querySelector("button[type=submit]");
    btn.disabled = true; err.textContent = "";
    try {
      const file = f.photo.files[0];
      await api("POST", "receipts", { petId: box.dataset.pet, amount: +f.amount.value, category: f.category.value, note: f.note.value, image: file ? await shrinkImage(file) : undefined });
      await renderMine("Receipt submitted. It will be paid once staff have checked it.");
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  host.addEventListener("click", async e => {
    if (!("adopt" in e.target.dataset)) return;
    const box = e.target.closest(".mypet"), err = box.querySelector(".err");
    if (!confirm("Mark this pet as adopted? It will stop taking sponsorships, and any unclaimed money moves to your next pet.")) return;
    try {
      const r = await api("POST", "adopted", { petId: box.dataset.pet });
      await refresh();
      await renderMine(r.moved ? (r.to ? `${rm(r.moved)} that was not claimed has moved to ${r.to.name || "your other pet"}.` : `${rm(r.moved)} that was not claimed will move to your next listing.`) : "Marked as adopted.");
    } catch (x) { err.textContent = x.message; }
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

fetch("model.json").then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(async m => {
  MODEL = m;
  try { PETS = (await api("GET", "board")).pets; SHARED = true; } catch (e) { SHARED = false; }
  $("#mode").textContent = SHARED ? "Demo mode · pet profiles are synthetic · payments go through a sandbox gateway, no card is ever charged"
    : "Demo mode · pet profiles are synthetic · payments are simulated · offline: totals are kept in this browser only";
  await refresh(); initForm(); renderCalc(); renderModelCard(); initMine();
  $("#tabs").onclick = e => { if (!e.target.dataset.tab) return; showTab(e.target.dataset.tab); if (e.target.dataset.tab === "mine") { $("#mineBody").innerHTML = '<p class="muted">Loading…</p>'; renderMine(); } };
  $("#fType").onclick = e => { if (!e.target.dataset.v) return; filterType = +e.target.dataset.v; [...e.currentTarget.children].forEach(b => b.classList.toggle("on", b === e.target)); renderBoard(); };
  $("#sort").onchange = renderBoard;
  $("#grid").onclick = e => {
    if (e.target.dataset.sponsor) openPay(e.target.dataset.sponsor);
    else if ("flip" in e.target.dataset) e.target.closest(".card").classList.toggle("flip");
  };
  initTilt();
  document.querySelector(".calc").oninput = renderCalc;
}).catch(e => { $("#grid").innerHTML = `<p class="muted">Could not load the model (${esc(e.message)}). Please reload.</p>`; });
