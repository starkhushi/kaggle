// A sandbox payment gateway. It behaves like a real one from the app's point of view: the app sends a charge,
// the gateway answers with a signed event, and the app only records a pledge after verifying that signature.
// It accepts published test card numbers only, so a real card can never be entered, and it never stores the number.
const crypto = require("crypto");

const TEST_CARDS = {
  "4242424242424242": { ok: true },
  "5555555555554444": { ok: true },
  "4000000000000002": { ok: false, code: "card_declined", message: "The card was declined." },
  "4000000000009995": { ok: false, code: "insufficient_funds", message: "The card has insufficient funds." },
  "4000000000000069": { ok: false, code: "expired_card", message: "The card has expired." },
};
const TOLERANCE_S = 300;

function secret() {
  return process.env.GATEWAY_SECRET || crypto.createHash("sha256").update("longstay-gateway:" + (process.env.DATABASE_URL || "local")).digest("hex");
}
function sign(payload, ts) {
  return crypto.createHmac("sha256", secret()).update(ts + "." + payload).digest("hex");
}

function charge({ intentId, amountSen, card }) {
  const number = String((card && card.number) || "").replace(/[\s-]/g, "");
  const exp = String((card && card.exp) || "").trim(), cvc = String((card && card.cvc) || "").trim();
  const fail = (code, message) => ({ ok: false, code, message });
  if (!/^\d{13,19}$/.test(number)) return fail("invalid_number", "Enter a card number.");
  const known = TEST_CARDS[number];
  if (!known) return fail("not_a_test_card", "This is a sandbox. Use the test card 4242 4242 4242 4242.");
  const m = /^(\d{2})\s*\/\s*(\d{2})$/.exec(exp);
  if (!m || +m[1] < 1 || +m[1] > 12) return fail("invalid_expiry", "Enter the expiry as MM/YY.");
  const now = new Date(), endOfMonth = new Date(2000 + +m[2], +m[1], 1);
  if (endOfMonth <= now) return fail("expired_card", "The card has expired.");
  if (!/^\d{3,4}$/.test(cvc)) return fail("invalid_cvc", "Enter the 3-digit security code.");
  if (!known.ok) return fail(known.code, known.message);
  const ts = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    id: "evt_" + crypto.randomBytes(10).toString("hex"), type: "payment.succeeded", created: ts,
    data: { intent: intentId, amount_sen: amountSen, currency: "MYR", last4: number.slice(-4) },
  });
  return { ok: true, payload, signature: `t=${ts},v1=${sign(payload, ts)}` };
}

// Returns the parsed event, or throws if the signature is missing, wrong or too old.
function verify(payload, signature) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(signature || ""));
  if (!m) throw new Error("bad signature format");
  if (Math.abs(Date.now() / 1000 - +m[1]) > TOLERANCE_S) throw new Error("signature too old");
  const want = Buffer.from(sign(payload, m[1]), "hex"), got = Buffer.from(m[2], "hex");
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new Error("signature mismatch");
  return JSON.parse(payload);
}

module.exports = { charge, verify, TEST_CARDS };
