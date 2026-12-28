"use strict";
const $ = s => document.querySelector(s), rm = LS.rm;
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CATS = { food: "Food and litter", vet: "Vet", supplies: "Supplies", transport: "Transport" };
let key = sessionStorage.getItem("longstay_staff") || "";

async function api(method, path, body) {
  const r = await fetch("/api/" + path, { method, headers: { "content-type": "application/json", "x-staff-key": key }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Request failed."), { status: r.status });
  return j;
}
const safeImage = s => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);

async function load() {
  let q;
  try { q = await api("GET", "staff"); } catch (e) {
    $("#queues").hidden = true; $("#gate").hidden = false; sessionStorage.removeItem("longstay_staff");
    if (key) $("#gateErr").textContent = e.message; return;
  }
  sessionStorage.setItem("longstay_staff", key); $("#gate").hidden = true; $("#queues").hidden = false;
  const t = q.totals;
  $("#totals").innerHTML = [[t.pledges, "pledges"], [rm(t.gross), "pledged"], [rm(t.toRescuers), "for rescuers"], [rm(t.platform), "platform share"], [rm(t.gateway), "gateway fees"], [rm(t.paidOut), "paid out"], [rm(t.held), "held"]]
    .map(([v, l]) => `<div><b>${esc(v)}</b><span>${l}</span></div>`).join("");
  $("#listings").innerHTML = q.listings.length ? `<table><tr><th>Pet</th><th>Description</th><th>Model</th><th></th></tr>${q.listings.map(l => `<tr>
      <td><b>${esc(l.name || "No name")}</b><br>${l.type === 1 ? "Dog" : "Cat"}, ${l.age} mo, ${l.photos} photo${l.photos === 1 ? "" : "s"}<br><span class="muted">${l.rescuerVerified ? "Verified rescuer" : "New rescuer"}</span></td>
      <td>${esc(l.description).slice(0, 400)}</td><td>${Math.round(l.risk * 100)}% long-stay<br>goal ${rm(l.goal)}</td>
      <td><button class="primary" data-listing="${esc(l.id)}" data-ok="1">Approve</button><button class="ghost" data-listing="${esc(l.id)}" data-ok="0">Reject</button></td></tr>`).join("")}</table>` : '<p class="muted">Nothing waiting.</p>';
  $("#receipts").innerHTML = q.receipts.length ? `<table><tr><th>Pet</th><th>Receipt</th><th>Photo</th><th></th></tr>${q.receipts.map(r => `<tr>
      <td><b>${esc(r.petName || "No name")}</b><br><span class="muted">${r.rescuerVerified ? "Verified rescuer" : "Not verified: payout will be held"}</span></td>
      <td>${rm(r.amount)} · ${CATS[r.category] || esc(r.category)}<br>${esc(r.note)}<br><span class="muted">Unclaimed balance ${rm(r.available)}</span></td>
      <td>${safeImage(r.image) ? `<img src="${r.image}" alt="Receipt photo">` : '<span class="muted">No photo</span>'}</td>
      <td><button class="primary" data-receipt="${r.id}" data-ok="1">Approve</button><button class="ghost" data-receipt="${r.id}" data-ok="0">Reject</button></td></tr>`).join("")}</table>` : '<p class="muted">Nothing waiting.</p>';
}

$("#keyForm").addEventListener("submit", e => { e.preventDefault(); key = $("#key").value; $("#gateErr").textContent = ""; load(); });
$("#queues").addEventListener("click", async e => {
  const d = e.target.dataset;
  if (!d.listing && !d.receipt) return;
  e.target.disabled = true; $("#queueErr").textContent = "";
  try {
    if (d.listing) await api("POST", "staff/listing", { petId: d.listing, approve: d.ok === "1" });
    else await api("POST", "staff/receipt", { id: +d.receipt, approve: d.ok === "1" });
  } catch (x) { $("#queueErr").textContent = x.message; }
  load();
});
if (key) load();
