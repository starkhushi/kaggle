// Business rules for LongStay. Every function takes a db (see db.js) and plain inputs, and returns plain objects.
const crypto = require("crypto");
const LS = require("../app/shared.js");
const AFG = require("../app/scorer.js");
const MODEL = require("../app/model.json");
const gateway = require("./gateway.js");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
const rid = (p, n = 8) => p + crypto.randomBytes(n).toString("hex");
const SEN = 100;
const CATEGORIES = ["food", "vet", "supplies", "transport"];
const OPEN = ["pending", "live"];

function score(pet) {
  const s = AFG.score(MODEL, pet), plan = LS.carePlan(pet, s);
  return { risk: s.risk, goalSen: plan.goal * SEN };
}
// the 30 synthetic pets exist only in code; their starting progress is part of the demo data
const DEMO = new Map(LS.demoPets().map(p => {
  const { risk, goalSen } = score(p);
  return [p.id, { id: p.id, data: p, risk, goal_sen: goalSen, status: "live", rescuer_id: null, seed_sen: Math.round(p.raisedFrac * goalSen / SEN) * SEN }];
}));

const ipHash = ip => sha("longstay-ip:" + (process.env.IP_SALT || process.env.DATABASE_URL || "local") + ":" + (ip || "unknown")).slice(0, 32);

async function limit(db, ip, kind, max, windowSec, message) {
  const [{ n }] = await db.q("SELECT count(*)::int AS n FROM events WHERE ip_hash=$1 AND kind=$2 AND created_at > now() - make_interval(secs => $3::double precision)", [ip, kind, windowSec]);
  if (n >= max) bad(message, 429);
}
const mark = (db, ip, kind) => db.q("INSERT INTO events (ip_hash, kind) VALUES ($1,$2)", [ip, kind]);

async function rescuerBy(db, token) {
  if (!token || typeof token !== "string" || token.length < 20) return null;
  const r = await db.q("SELECT * FROM rescuers WHERE token_hash=$1", [sha(token)]);
  return r[0] || null;
}
async function getPet(db, id) {
  if (DEMO.has(id)) return DEMO.get(id);
  const r = await db.q("SELECT *, 0 AS seed_sen FROM pets WHERE id=$1", [String(id)]);
  return r[0] || null;
}

// money position of a set of pets, in sen
async function funds(db, ids) {
  const out = new Map(ids.map(id => [id, { gross: 0, net: 0, tin: 0, tout: 0, paid: 0, held: 0 }]));
  if (!ids.length) return out;
  const add = (rows, f) => rows.forEach(r => { const o = out.get(r.k); if (o) f(o, r); });
  add(await db.q("SELECT pet_id AS k, sum(amount_sen)::int AS a, sum(net_sen)::int AS n FROM pledges WHERE pet_id = ANY($1) GROUP BY 1", [ids]), (o, r) => { o.gross = r.a; o.net = r.n; });
  add(await db.q("SELECT to_pet AS k, sum(amount_sen)::int AS a FROM transfers WHERE to_pet = ANY($1) GROUP BY 1", [ids]), (o, r) => { o.tin = r.a; });
  add(await db.q("SELECT from_pet AS k, sum(amount_sen)::int AS a FROM transfers WHERE from_pet = ANY($1) GROUP BY 1", [ids]), (o, r) => { o.tout = r.a; });
  add(await db.q("SELECT pet_id AS k, status, sum(amount_sen)::int AS a FROM payouts WHERE pet_id = ANY($1) GROUP BY 1,2", [ids]), (o, r) => { o[r.status === "paid" ? "paid" : "held"] = r.a; });
  return out;
}
const available = f => f.net + f.tin - f.tout - f.paid - f.held;           // what can still be paid out
const raisedSen = (pet, f) => Math.min(pet.goal_sen, pet.seed_sen + f.gross + f.tin);   // progress shown against the goal

// ---------------------------------------------------------------- board
async function board(db, token) {
  const me = await rescuerBy(db, token);
  const rows = await db.q("SELECT *, 0 AS seed_sen FROM pets WHERE status='live' OR (rescuer_id=$1 AND status IN ('pending','adopted')) ORDER BY created_at DESC LIMIT 200", [me ? me.id : -1]);
  const all = [...rows, ...DEMO.values()];
  const f = await funds(db, all.map(p => p.id));
  return {
    pets: all.map(p => ({ ...p.data, id: p.id, raised: raisedSen(p, f.get(p.id)) / SEN, status: p.status, mine: !!me && p.rescuer_id === me.id })),
  };
}

// ---------------------------------------------------------------- listings
async function createPet(db, token, body, ip) {
  if (body && body.website) bad("Could not publish this listing.");
  await limit(db, ip, "listing", LS.LIMIT.listings, 86400, "Too many listings from this device today.");
  const data = LS.cleanPet(body || {});
  const { risk, goalSen } = score(data);
  let me = await rescuerBy(db, token), fresh = null;
  if (!me) {
    fresh = crypto.randomBytes(24).toString("hex");
    me = (await db.q("INSERT INTO rescuers (token_hash) VALUES ($1) RETURNING *", [sha(fresh)]))[0];
  }
  const [{ n }] = await db.q("SELECT count(*)::int AS n FROM pets WHERE rescuer_id=$1 AND status = ANY($2)", [me.id, OPEN]);
  if (n >= 10) bad("You already have 10 open listings.");
  const id = rid("p_");
  await db.tx(async t => {
    await t.q("INSERT INTO pets (id, rescuer_id, data, risk, goal_sen) VALUES ($1,$2,$3,$4,$5)", [id, me.id, JSON.stringify(data), risk, goalSen]);
    const [r] = await t.q("SELECT carry_sen FROM rescuers WHERE id=$1 FOR UPDATE", [me.id]);
    if (r.carry_sen > 0) {       // money left over from an earlier adoption follows the rescuer to this pet
      await t.q("INSERT INTO transfers (from_pet, to_pet, rescuer_id, amount_sen) VALUES ('carry',$1,$2,$3)", [id, me.id, r.carry_sen]);
      await t.q("UPDATE rescuers SET carry_sen=0 WHERE id=$1", [me.id]);
    }
  });
  await mark(db, ip, "listing");
  return { id, token: fresh, status: "pending", goal: goalSen / SEN, risk };
}

// ---------------------------------------------------------------- checkout
async function openCheckout(db, body, ip) {
  const pet = await getPet(db, body && body.petId);
  if (!pet || !OPEN.includes(pet.status)) bad("This pet is not open for sponsorship.", 404);
  await limit(db, ip, "intent", 30, 600, "Too many checkout attempts. Please try again in a few minutes.");
  const f = (await funds(db, [pet.id])).get(pet.id);
  if (raisedSen(pet, f) >= pet.goal_sen) bad("This pet is already fully funded.", 409);
  const id = rid("pi_", 10), secret = crypto.randomBytes(16).toString("hex");
  await db.q("INSERT INTO intents (id, secret, pet_id, ip_hash) VALUES ($1,$2,$3,$4)", [id, secret, pet.id, ip]);
  await mark(db, ip, "intent");
  return { intentId: id, secret };
}

async function confirmCheckout(db, body, ip) {
  body = body || {};
  if (body.hp) bad("Could not process this pledge.");
  const [intent] = await db.q("SELECT *, extract(epoch from now() - created_at) AS age FROM intents WHERE id=$1", [String(body.intentId || "")]);
  if (!intent || intent.secret !== body.secret) bad("Checkout session not found.", 404);
  if (intent.status === "succeeded") bad("This checkout was already completed.", 409);
  if (intent.age * 1000 < LS.LIMIT.minDwellMs) bad("Please take a moment to review before confirming.", 429);
  if (intent.age > 1800) bad("This checkout expired. Please start again.", 410);
  const amount = Math.floor(Number(body.amount));
  if (!(amount >= 1 && amount <= LS.LIMIT.maxAmount)) bad(`Enter an amount between RM1 and RM${LS.LIMIT.maxAmount}.`);
  await limit(db, ip, "pledge", LS.LIMIT.pledges, LS.LIMIT.windowMs / 1000, "Too many pledges from this device. Please try again in a few minutes.");

  const pet = await getPet(db, intent.pet_id);
  const f = (await funds(db, [pet.id])).get(pet.id);
  const gap = pet.goal_sen - raisedSen(pet, f);
  if (gap <= 0) bad("This pet is already fully funded.", 409);
  const amountSen = Math.min(amount * SEN, gap);

  const res = gateway.charge({ intentId: intent.id, amountSen, card: body.card });
  if (!res.ok) throw Object.assign(new HttpError(402, res.message), { code: res.code });
  // the gateway's answer is handled exactly like a webhook delivery: verify the signature, then record
  const pledge = await recordPayment(db, res.payload, res.signature, !!body.monthly);
  await mark(db, ip, "pledge");
  return pledge;
}

async function recordPayment(db, payload, signature, monthly) {
  let event;
  try { event = gateway.verify(payload, signature); } catch (e) { bad("Payment could not be verified.", 400); }
  if (event.type !== "payment.succeeded") bad("Unsupported event.");
  const { intent: intentId, amount_sen: amountSen } = event.data;
  return db.tx(async t => {
    const [intent] = await t.q("SELECT * FROM intents WHERE id=$1 FOR UPDATE", [intentId]);
    if (!intent) bad("Unknown payment.", 404);
    if (intent.status === "succeeded") {         // a repeated delivery must not create a second pledge
      const [p] = await t.q("SELECT * FROM pledges WHERE intent_id=$1", [intentId]);
      return { receiptNo: intent.receipt_no, amount: p.amount_sen / SEN, toRescuer: p.net_sen / SEN, monthly: p.monthly, duplicate: true };
    }
    const s = LS.split(amountSen), receiptNo = "LS-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    await t.q("INSERT INTO pledges (intent_id, pet_id, amount_sen, net_sen, platform_sen, gateway_sen, monthly) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [intentId, intent.pet_id, amountSen, s.net, s.platform, s.gateway, monthly]);
    await t.q("UPDATE intents SET status='succeeded', receipt_no=$2 WHERE id=$1", [intentId, receiptNo]);
    return { receiptNo, amount: amountSen / SEN, toRescuer: s.net / SEN, platform: s.platform / SEN, gateway: s.gateway / SEN, monthly, petId: intent.pet_id };
  });
}

// ---------------------------------------------------------------- rescuer dashboard
async function manage(db, token) {
  const me = await rescuerBy(db, token);
  if (!me) return { known: false, pets: [] };
  const pets = await db.q("SELECT *, 0 AS seed_sen FROM pets WHERE rescuer_id=$1 ORDER BY created_at DESC", [me.id]);
  const f = await funds(db, pets.map(p => p.id));
  const receipts = await db.q("SELECT r.id, r.pet_id, r.amount_sen, r.category, r.note, r.status, r.created_at, p.amount_sen AS payout_sen, p.status AS payout_status FROM receipts r LEFT JOIN payouts p ON p.receipt_id=r.id WHERE r.rescuer_id=$1 ORDER BY r.id DESC", [me.id]);
  return {
    known: true, verified: me.verified, carry: me.carry_sen / SEN,
    pets: pets.map(p => {
      const x = f.get(p.id);
      return { id: p.id, name: p.data.name, type: p.data.type, status: p.status, goal: p.goal_sen / SEN, raised: raisedSen(p, x) / SEN,
        received: (x.net + x.tin) / SEN, paid: x.paid / SEN, held: x.held / SEN, movedOut: x.tout / SEN, available: Math.max(0, available(x)) / SEN,
        receipts: receipts.filter(r => r.pet_id === p.id).map(r => ({ id: r.id, amount: r.amount_sen / SEN, category: r.category, note: r.note, status: r.status,
          payout: r.payout_sen == null ? null : r.payout_sen / SEN, payoutStatus: r.payout_status })) };
    }),
  };
}

async function addReceipt(db, token, body, ip) {
  const me = await rescuerBy(db, token);
  if (!me) bad("List a pet first.", 401);
  body = body || {};
  const [pet] = await db.q("SELECT * FROM pets WHERE id=$1 AND rescuer_id=$2", [String(body.petId || ""), me.id]);
  if (!pet) bad("Pet not found.", 404);
  if (pet.status === "rejected") bad("This listing was not approved.");
  const amount = Math.round(Number(body.amount) * SEN);
  if (!(amount >= 100 && amount <= 500000)) bad("Enter a receipt amount between RM1 and RM5,000.");
  if (!CATEGORIES.includes(body.category)) bad("Choose what the receipt is for.");
  const note = String(body.note || "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);
  let image = null;
  if (body.image) {
    if (typeof body.image !== "string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.image) || body.image.length > 280000) bad("The receipt photo must be a JPEG, PNG or WebP under 200 KB.");
    image = body.image;
  }
  const [{ n }] = await db.q("SELECT count(*)::int AS n FROM receipts WHERE rescuer_id=$1 AND status='pending'", [me.id]);
  if (n >= LS.LIMIT.receipts) bad("You have too many receipts waiting for review.", 429);
  await limit(db, ip, "receipt", 20, 86400, "Too many receipts from this device today.");
  const [r] = await db.q("INSERT INTO receipts (pet_id, rescuer_id, amount_sen, category, note, image) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [pet.id, me.id, amount, body.category, note, image]);
  await mark(db, ip, "receipt");
  return { id: r.id, status: "pending" };
}

// When a pet is adopted, money that was never claimed moves to the same rescuer's neediest open pet.
async function markAdopted(db, token, body) {
  const me = await rescuerBy(db, token);
  if (!me) bad("Not signed in as a rescuer.", 401);
  return db.tx(async t => {
    const [pet] = await t.q("SELECT * FROM pets WHERE id=$1 AND rescuer_id=$2 FOR UPDATE", [String((body || {}).petId || ""), me.id]);
    if (!pet) bad("Pet not found.", 404);
    if (!OPEN.includes(pet.status)) bad("This listing is already closed.", 409);
    const [{ n }] = await t.q("SELECT count(*)::int AS n FROM receipts WHERE pet_id=$1 AND status='pending'", [pet.id]);
    if (n) bad("Wait for your pending receipts to be reviewed before closing this listing.", 409);
    const unspent = Math.max(0, available((await funds(t, [pet.id])).get(pet.id)));
    await t.q("UPDATE pets SET status='adopted' WHERE id=$1", [pet.id]);
    let to = null;
    if (unspent > 0) {
      const [next] = await t.q("SELECT id, data FROM pets WHERE rescuer_id=$1 AND status = ANY($2) AND id<>$3 ORDER BY risk DESC LIMIT 1", [me.id, OPEN, pet.id]);
      if (next) { to = { id: next.id, name: next.data.name }; await t.q("INSERT INTO transfers (from_pet, to_pet, rescuer_id, amount_sen) VALUES ($1,$2,$3,$4)", [pet.id, next.id, me.id, unspent]); }
      else {
        await t.q("INSERT INTO transfers (from_pet, to_pet, rescuer_id, amount_sen) VALUES ($1,NULL,$2,$3)", [pet.id, me.id, unspent]);
        await t.q("UPDATE rescuers SET carry_sen = carry_sen + $2 WHERE id=$1", [me.id, unspent]);
      }
    }
    return { adopted: pet.id, moved: unspent / SEN, to };
  });
}

// ---------------------------------------------------------------- staff
function requireStaff(key) {
  const want = process.env.ADMIN_KEY;
  if (!want) bad("Staff access is not configured.", 503);
  const a = Buffer.from(sha(String(key || ""))), b = Buffer.from(sha(want));
  if (!crypto.timingSafeEqual(a, b)) bad("Wrong staff key.", 401);
}

async function staffQueue(db) {
  const pets = await db.q("SELECT p.id, p.data, p.risk, p.goal_sen, p.created_at, r.verified, (SELECT count(*)::int FROM pets x WHERE x.rescuer_id=p.rescuer_id) AS listings FROM pets p JOIN rescuers r ON r.id=p.rescuer_id WHERE p.status='pending' ORDER BY p.created_at LIMIT 100");
  const receipts = await db.q("SELECT r.*, p.data->>'name' AS pet_name, p.status AS pet_status, x.verified FROM receipts r JOIN pets p ON p.id=r.pet_id JOIN rescuers x ON x.id=r.rescuer_id WHERE r.status='pending' ORDER BY r.id LIMIT 100");
  const f = await funds(db, [...new Set(receipts.map(r => r.pet_id))]);
  const [tot] = await db.q("SELECT coalesce(sum(amount_sen),0)::int AS gross, coalesce(sum(net_sen),0)::int AS net, coalesce(sum(platform_sen),0)::int AS platform, coalesce(sum(gateway_sen),0)::int AS gateway, count(*)::int AS n FROM pledges");
  const [po] = await db.q("SELECT coalesce(sum(amount_sen) FILTER (WHERE status='paid'),0)::int AS paid, coalesce(sum(amount_sen) FILTER (WHERE status='held'),0)::int AS held FROM payouts");
  return {
    listings: pets.map(p => ({ id: p.id, ...p.data, risk: p.risk, goal: p.goal_sen / SEN, rescuerVerified: p.verified, rescuerListings: p.listings })),
    receipts: receipts.map(r => ({ id: r.id, petId: r.pet_id, petName: r.pet_name, petStatus: r.pet_status, amount: r.amount_sen / SEN, category: r.category, note: r.note, image: r.image,
      rescuerVerified: r.verified, available: Math.max(0, available(f.get(r.pet_id))) / SEN })),
    totals: { pledges: tot.n, gross: tot.gross / SEN, toRescuers: tot.net / SEN, platform: tot.platform / SEN, gateway: tot.gateway / SEN, paidOut: po.paid / SEN, held: po.held / SEN },
  };
}

async function staffListing(db, body) {
  const approve = !!(body || {}).approve;
  return db.tx(async t => {
    const [pet] = await t.q("SELECT * FROM pets WHERE id=$1 FOR UPDATE", [String((body || {}).petId || "")]);
    if (!pet) bad("Listing not found.", 404);
    if (pet.status !== "pending") bad("This listing was already reviewed.", 409);
    await t.q("UPDATE pets SET status=$2 WHERE id=$1", [pet.id, approve ? "live" : "rejected"]);
    let released = 0;
    if (approve) {      // the rescuer is now verified, so payouts that were waiting on that are released
      await t.q("UPDATE rescuers SET verified=TRUE WHERE id=$1", [pet.rescuer_id]);
      const rows = await t.q("UPDATE payouts SET status='paid' WHERE rescuer_id=$1 AND status='held' RETURNING amount_sen", [pet.rescuer_id]);
      released = rows.reduce((a, r) => a + r.amount_sen, 0);
    }
    return { id: pet.id, status: approve ? "live" : "rejected", released: released / SEN };
  });
}

async function staffReceipt(db, body) {
  const approve = !!(body || {}).approve;
  return db.tx(async t => {
    const [r] = await t.q("SELECT * FROM receipts WHERE id=$1 FOR UPDATE", [Math.floor(Number((body || {}).id)) || 0]);
    if (!r) bad("Receipt not found.", 404);
    if (r.status !== "pending") bad("This receipt was already reviewed.", 409);
    await t.q("UPDATE receipts SET status=$2, decided_at=now() WHERE id=$1", [r.id, approve ? "approved" : "rejected"]);
    if (!approve) return { id: r.id, status: "rejected" };
    await t.q("SELECT id FROM pets WHERE id=$1 FOR UPDATE", [r.pet_id]);      // one payout decision per pet at a time
    const [me] = await t.q("SELECT verified FROM rescuers WHERE id=$1", [r.rescuer_id]);
    const pay = Math.min(r.amount_sen, Math.max(0, available((await funds(t, [r.pet_id])).get(r.pet_id))));
    const status = me.verified ? "paid" : "held";
    await t.q("INSERT INTO payouts (receipt_id, pet_id, rescuer_id, amount_sen, status) VALUES ($1,$2,$3,$4,$5)", [r.id, r.pet_id, r.rescuer_id, pay, status]);
    return { id: r.id, status: "approved", payout: pay / SEN, payoutStatus: status, short: (r.amount_sen - pay) / SEN };
  });
}

module.exports = { HttpError, ipHash, board, createPet, openCheckout, confirmCheckout, recordPayment, manage, addReceipt, markAdopted,
  requireStaff, staffQueue, staffListing, staffReceipt, _funds: funds, _available: available };
