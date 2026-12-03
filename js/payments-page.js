/*
 * Payments page (payments.html): the Student Companion team checks CV pass
 * payments (MoMo transaction IDs students typed in) and approves or rejects
 * them. Only emails the backend lists as admins can load the list; for
 * everyone else the backend answers 403 and this page says so.
 */
(function () {
  "use strict";
  const API = "https://api.studentcompanionai.rw/api/career/billing/admin/payments";
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v != null) n.setAttribute(k, v);
    }
    kids.flat().forEach((c) => c != null && n.append(c));
    return n;
  };
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  let state = "pending";

  async function call(url, body) {
    const session = window.SCA && window.SCA.ready ? await window.SCA.getSession() : null;
    if (!session) {
      location.href = "login.html?next=payments.html";
      return null;
    }
    const opts = { headers: { Authorization: `Bearer ${session.access_token}` } };
    if (body) {
      opts.method = "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    let r;
    try { r = await fetch(url, opts); } catch { throw new Error("Couldn't reach the server."); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof data.detail === "string" ? data.detail : `Error ${r.status}`);
    return data;
  }

  function say(t, kind) {
    const s = $("#pay-status");
    s.textContent = t;
    s.className = "rb-status" + (kind ? ` is-${kind}` : "");
  }

  async function decide(p, approve, row) {
    let note = "";
    if (!approve) {
      note = prompt("Why? The student sees this (e.g. 'No payment with this ID', 'Amount was less than RWF 1,000').", "No payment with this transaction ID");
      if (note === null) return;
    } else if (!confirm(`Approve ${p.reference} from ${p.phone}? Check the MoMo SMS first.`)) return;
    row.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try {
      const out = await call(`${API}/${p.id}`, { approve, note });
      row.remove();
      say(approve ? `Approved. Pass runs until ${when(out.paid_until)}.` : "Rejected.", "ok");
      if (!$("#pay-list").children.length) $("#pay-list").append(el("p", { class: "rb-lead", text: "Nothing to check." }));
    } catch (err) {
      say(err.message, "error");
      row.querySelectorAll("button").forEach((b) => { b.disabled = false; });
    }
  }

  async function load() {
    document.querySelectorAll("[data-state]").forEach((b) => {
      b.className = "btn " + (b.dataset.state === state ? "btn-primary" : "btn-ghost");
    });
    const list = $("#pay-list");
    list.replaceChildren();
    say("Loading…");
    let data;
    try {
      data = await call(`${API}?status=${state}`);
      if (!data) return;
    } catch (err) {
      say(err.message, "error");
      return;
    }
    say("");
    if (!data.payments.length) {
      list.append(el("p", { class: "rb-lead", text: state === "pending" ? "Nothing to check." : "None yet." }));
      return;
    }
    for (const p of data.payments) {
      const row = el("div", { class: "rb-pass-box" },
        el("p", { style: "margin:0 0 4px" },
          el("strong", { text: `RWF ${Number(p.amount).toLocaleString("en-US")} · ${p.reference}` })),
        el("p", { class: "rb-small", style: "margin:0 0 8px",
          text: `From ${p.phone} · ${p.email || "no email"} · sent ${when(p.created_at)}` +
            (p.decided_at ? ` · ${p.status} ${when(p.decided_at)} by ${p.decided_by || "?"}` : "") +
            (p.paid_until ? ` · pass until ${when(p.paid_until)}` : "") +
            (p.note ? ` · "${p.note}"` : "") }));
      if (state === "pending") {
        row.append(el("div", { class: "rb-row" },
          el("button", { type: "button", class: "btn btn-primary", text: "Approve", onclick: () => decide(p, true, row) }),
          el("button", { type: "button", class: "btn btn-ghost", text: "Reject", onclick: () => decide(p, false, row) })));
      }
      list.append(row);
    }
  }

  document.querySelectorAll("[data-state]").forEach((b) => b.addEventListener("click", () => { state = b.dataset.state; load(); }));
  load();
})();
