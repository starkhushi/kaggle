// End-to-end tests of the API against an in-memory Postgres. Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { start } = require("../dev.js");
const core = require("../server/core.js");
const gateway = require("../server/gateway.js");
const { getDb } = require("../server/db.js");

let base, server;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CARD = { number: "4242 4242 4242 4242", exp: "12/39", cvc: "123" };
const STAFF = { "x-staff-key": "dev-staff-key" };

async function call(method, path, { body, ip = "10.0.0.1", headers = {} } = {}) {
  const r = await fetch(base + "/api/" + path, { method, headers: { "content-type": "application/json", "x-forwarded-for": ip, ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}
async function pledge(petId, amount, ip, extra = {}) {
  const o = await call("POST", "checkout", { body: { petId }, ip });
  assert.equal(o.status, 201, JSON.stringify(o.json));
  await sleep(2100);
  return call("POST", "checkout/confirm", { body: { ...o.json, amount, card: CARD, ...extra }, ip });
}
const pet = (over = {}) => ({ name: "Bruno", type: 1, age: 30, gender: 1, quantity: 1, breed1: 307, breed2: 0, color1: 1, color2: 0, color3: 0, size: 2, fur: 1, health: 1,
  vaccinated: 2, dewormed: 2, sterilized: 2, state: 41326, fee: 0, photos: 1, videos: 0, rescuerListings: 1, description: "Friendly adult dog.", ...over });

test.before(async () => { server = await start(0); base = "http://127.0.0.1:" + server.address().port; });
test.after(() => server.close());

test("board lists the 30 demo pets with shared totals", async () => {
  const r = await call("GET", "board");
  assert.equal(r.status, 200);
  assert.equal(r.json.pets.length, 30);
  assert.ok(r.json.pets.every(p => typeof p.raised === "number" && p.status === "live"));
});

test("checkout enforces dwell time, test cards and idempotency on the server", async () => {
  const before = (await call("GET", "board")).json.pets.find(p => p.id === "demo5").raised;
  const o = await call("POST", "checkout", { body: { petId: "demo5" }, ip: "10.0.1.1" });
  const fast = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: CARD }, ip: "10.0.1.1" });
  assert.equal(fast.status, 429);
  await sleep(2100);
  const wrongSecret = await call("POST", "checkout/confirm", { body: { intentId: o.json.intentId, secret: "x", amount: 50, card: CARD }, ip: "10.0.1.1" });
  assert.equal(wrongSecret.status, 404);
  const real = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: { ...CARD, number: "4111111111111111" } }, ip: "10.0.1.1" });
  assert.equal(real.status, 402); assert.equal(real.json.code, "not_a_test_card");
  const declined = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: { ...CARD, number: "4000000000000002" } }, ip: "10.0.1.1" });
  assert.equal(declined.status, 402); assert.equal(declined.json.code, "card_declined");
  const bot = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: CARD, hp: "http://spam" }, ip: "10.0.1.1" });
  assert.equal(bot.status, 400);
  const ok = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: CARD, monthly: true }, ip: "10.0.1.1" });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.amount, 50); assert.equal(ok.json.toRescuer, 46); assert.equal(ok.json.platform, 2.5); assert.equal(ok.json.gateway, 1.5);
  assert.match(ok.json.receiptNo, /^LS-[0-9A-F]{8}$/);
  const again = await call("POST", "checkout/confirm", { body: { ...o.json, amount: 50, card: CARD }, ip: "10.0.1.1" });
  assert.equal(again.status, 409);
  const after = (await call("GET", "board", { ip: "10.9.9.9" })).json.pets.find(p => p.id === "demo5").raised;
  assert.equal(after, before + 50, "another visitor sees the new total");
});

test("a pledge is only recorded for a correctly signed gateway event, and only once", async () => {
  const db = await getDb();
  const o = await call("POST", "checkout", { body: { petId: "demo6" }, ip: "10.0.2.1" });
  const res = gateway.charge({ intentId: o.json.intentId, amountSen: 2500, card: CARD });
  await assert.rejects(core.recordPayment(db, res.payload.replace("2500", "250000"), res.signature, false), /verified/);
  await assert.rejects(core.recordPayment(db, res.payload, "t=1,v1=" + "0".repeat(64), false), /verified/);
  const first = await core.recordPayment(db, res.payload, res.signature, false);
  const second = await core.recordPayment(db, res.payload, res.signature, false);
  assert.equal(first.amount, 25); assert.equal(second.duplicate, true); assert.equal(second.receiptNo, first.receiptNo);
  const [{ n }] = await db.q("SELECT count(*)::int AS n FROM pledges WHERE intent_id=$1", [o.json.intentId]);
  assert.equal(n, 1);
});

test("pledges are rate limited per device and capped at the funding gap", async () => {
  const ip = "10.0.3.1", opens = [];
  for (let i = 0; i < 6; i++) opens.push((await call("POST", "checkout", { body: { petId: "demo" + (10 + i) }, ip })).json);
  await sleep(2100);
  const codes = [];
  for (const o of opens) codes.push((await call("POST", "checkout/confirm", { body: { ...o, amount: 10, card: CARD }, ip })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);

  const p = (await call("GET", "board")).json.pets.find(x => x.id === "demo20");
  const big = await pledge("demo20", 2000, "10.0.3.2");
  assert.equal(big.status, 200);
  const now = (await call("GET", "board")).json.pets.find(x => x.id === "demo20");
  assert.ok(big.json.amount < 2000 && now.raised > p.raised, "charged only what was still needed");
  const full = await call("POST", "checkout", { body: { petId: "demo20" }, ip: "10.0.3.3" });
  assert.equal(full.status, 409);
});

test("cross-site posts and bad staff keys are refused", async () => {
  const x = await call("POST", "checkout", { body: { petId: "demo1" }, headers: { origin: "https://evil.example" } });
  assert.equal(x.status, 403);
  assert.equal((await call("GET", "staff", { headers: { "x-staff-key": "nope" } })).status, 401);
  assert.equal((await call("GET", "staff")).status, 401);
});

test("listing, review, receipts, held payouts and rollover", async () => {
  const ip = "10.0.4.1";
  // a new listing is scored on the server; anything the client claims about the goal is ignored
  const made = await call("POST", "pets", { body: { ...pet(), goal: 1, risk: 0, raised: 99999, status: "live" }, ip });
  assert.equal(made.status, 201); assert.ok(made.json.token.length >= 40); assert.equal(made.json.status, "pending"); assert.ok(made.json.goal > 300);
  const me = { "x-rescuer-token": made.json.token }, A = made.json.id;
  assert.equal((await call("POST", "pets", { body: { ...pet(), website: "x" }, ip })).status, 400, "honeypot");

  // until staff review, only the owner can see it
  assert.ok(!(await call("GET", "board")).json.pets.some(p => p.id === A));
  const mine = (await call("GET", "board", { headers: me })).json.pets.find(p => p.id === A);
  assert.ok(mine && mine.mine && mine.status === "pending" && mine.raised === 0);

  // RM100 pledged -> RM92 for the rescuer
  assert.equal((await pledge(A, 100, "10.0.4.2")).status, 200);
  assert.equal((await call("POST", "receipts", { body: { petId: A, amount: 60, category: "vet", note: "vaccination" } })).status, 401, "receipts need the rescuer token");
  assert.equal((await call("POST", "receipts", { body: { petId: A, amount: 60, category: "toys" }, headers: me, ip })).status, 400);
  assert.equal((await call("POST", "receipts", { body: { petId: A, amount: 60, category: "vet", image: "data:text/html;base64,AAAA" }, headers: me, ip })).status, 400);
  const r1 = await call("POST", "receipts", { body: { petId: A, amount: 60, category: "vet", note: "vaccination", image: "data:image/png;base64,iVBORw0KGgo=" }, headers: me, ip });
  assert.equal(r1.status, 201);

  // approved before the rescuer is verified: the payout is held
  let q = (await call("GET", "staff", { headers: STAFF })).json;
  assert.ok(q.listings.some(l => l.id === A)); assert.equal(q.receipts.find(r => r.id === r1.json.id).available, 92);
  const a1 = await call("POST", "staff/receipt", { body: { id: r1.json.id, approve: true }, headers: STAFF });
  assert.deepEqual([a1.json.payout, a1.json.payoutStatus], [60, "held"]);
  assert.equal((await call("POST", "staff/receipt", { body: { id: r1.json.id, approve: true }, headers: STAFF })).status, 409, "no double approval");

  // verifying the listing releases it and makes the pet public
  const v = await call("POST", "staff/listing", { body: { petId: A, approve: true }, headers: STAFF });
  assert.deepEqual([v.json.status, v.json.released], ["live", 60]);
  assert.ok((await call("GET", "board")).json.pets.some(p => p.id === A));
  let m = (await call("GET", "manage", { headers: me })).json;
  assert.equal(m.verified, true);
  assert.deepEqual([m.pets[0].received, m.pets[0].paid, m.pets[0].held, m.pets[0].available], [92, 60, 0, 32]);

  // a receipt larger than the balance is paid only up to the balance
  const r2 = await call("POST", "receipts", { body: { petId: A, amount: 100, category: "food" }, headers: me, ip });
  const a2 = await call("POST", "staff/receipt", { body: { id: r2.json.id, approve: true }, headers: STAFF });
  assert.deepEqual([a2.json.payout, a2.json.payoutStatus, a2.json.short], [32, "paid", 68]);

  // adoption: unspent money moves to the same rescuer's other open pet
  const B = (await call("POST", "pets", { body: pet({ name: "Kiki", type: 2, age: 4, breed1: 266 }), headers: me, ip })).json.id;
  assert.equal((await pledge(A, 50, "10.0.4.3")).status, 200);           // RM46 net, unclaimed
  const r3 = await call("POST", "receipts", { body: { petId: A, amount: 5, category: "food" }, headers: me, ip });
  assert.equal((await call("POST", "adopted", { body: { petId: A }, headers: me })).status, 409, "pending receipts block closing");
  await call("POST", "staff/receipt", { body: { id: r3.json.id, approve: false }, headers: STAFF });
  const ad = await call("POST", "adopted", { body: { petId: A }, headers: me });
  assert.deepEqual([ad.json.moved, ad.json.to.id], [46, B]);
  assert.equal((await call("POST", "adopted", { body: { petId: A }, headers: me })).status, 409);
  assert.equal((await call("POST", "checkout", { body: { petId: A }, ip: "10.0.4.4" })).status, 404, "adopted pets take no more pledges");
  m = (await call("GET", "manage", { headers: me })).json;
  assert.equal(m.pets.find(p => p.id === B).available, 46);
  assert.equal(m.pets.find(p => p.id === A).available, 0);

  // with no other open pet the money waits for the rescuer's next listing
  const ad2 = await call("POST", "adopted", { body: { petId: B }, headers: me });
  assert.deepEqual([ad2.json.moved, ad2.json.to], [46, null]);
  assert.equal((await call("GET", "manage", { headers: me })).json.carry, 46);
  const C = (await call("POST", "pets", { body: pet({ name: "Rocky" }), headers: me, ip })).json.id;
  m = (await call("GET", "manage", { headers: me })).json;
  assert.deepEqual([m.carry, m.pets.find(p => p.id === C).available], [0, 46]);

  // another rescuer cannot touch these pets
  const other = (await call("POST", "pets", { body: pet({ name: "Other" }), ip: "10.0.4.9" })).json;
  assert.equal((await call("POST", "adopted", { body: { petId: C }, headers: { "x-rescuer-token": other.token } })).status, 404);
  assert.equal((await call("POST", "receipts", { body: { petId: C, amount: 10, category: "food" }, headers: { "x-rescuer-token": other.token }, ip: "10.0.4.9" })).status, 404);

  // the books balance: nothing is paid out that was not received
  const t = (await call("GET", "staff", { headers: STAFF })).json.totals;
  assert.ok(t.paidOut + t.held <= t.toRescuers);
  assert.equal(Math.round((t.toRescuers + t.platform + t.gateway) * 100), Math.round(t.gross * 100));
});
