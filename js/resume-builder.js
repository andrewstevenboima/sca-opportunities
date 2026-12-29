/* =============================================================
   Resume Builder (resume.html)

   A student uploads their current CV or fills in the form; the CV is laid
   out in the SCA CV template, previewed, and downloaded as a PDF.

   - Reading a CV: the file is read in the browser (PDF, Word or text) and
     only its text is sent to Student Companion AI's backend
     (/api/career/resume/extract), which returns the fields. The student
     checks and edits everything before previewing.
   - "Improve": one bullet, the profile or the headline is rewritten by the
     backend (/api/career/resume/improve); the student chooses to use it.
   - Everything typed (and the photo and logos) is kept in this browser
     only (localStorage), so the CV is still there next time.
   - Download PDF: the browser's print dialog, "Save as PDF", so the text in
     the PDF stays real text that application systems can read.
   ============================================================= */
(() => {
  "use strict";

  const API = "https://api.studentcompanionai.rw/api/career/resume";
  const BILLING = "https://api.studentcompanionai.rw/api/career/billing";
  const STORE = "sca-resume-v1";
  const PAGE_W = 794;

  const empty = () => ({
    name: "", headline: "", tagline: "", photo: "", summary: "",
    contact: { email: "", phones: [""], location: "", website: "", linkedin: "" },
    highlights: [], experience: [], education: [], research: [], leadership: [], projects: [],
    awards: [], certifications: [], recommendations: [], skills: [], languages: [],
  });

  // The list sections of the form, in the order shown.
  const SECTIONS = [
    { key: "highlights", label: "Headline numbers", noun: "number", max: 4,
      hint: "Up to 4 numbers that show your impact, e.g. 141 · public sector fellows.",
      fields: [["value", "Number"], ["label", "What it counts"]] },
    { key: "experience", label: "Experience", noun: "role", logo: true, bullets: true,
      fields: [["title", "Job title"], ["org", "Organisation"], ["start", "Start (e.g. Jan 2025)"],
               ["end", "End (or Present)"], ["location", "Location", "wide"]] },
    { key: "education", label: "Education", noun: "qualification", logo: true,
      fields: [["degree", "Degree / qualification", "wide"], ["institution", "Institution", "wide"],
               ["details", "Details (e.g. First Class Honours)", "wide"], ["start", "Start"], ["end", "End"],
               ["location", "Location", "wide"]] },
    { key: "research", label: "Research", noun: "research project", logo: true,
      fields: [["title", "Title", "wide"], ["org", "Institution"], ["year", "Year"],
               ["description", "Description", "wide", "textarea"]] },
    { key: "leadership", label: "Leadership & volunteering", noun: "role", logo: true,
      fields: [["role", "Role"], ["org", "Organisation"], ["start", "Start"], ["end", "End"],
               ["description", "Description", "wide", "textarea"]] },
    { key: "projects", label: "Projects", noun: "project",
      fields: [["name", "Project name"], ["role", "Your role"], ["period", "Period"], ["link", "Link"],
               ["description", "Description", "wide", "textarea"]] },
    { key: "awards", label: "Honours & awards", noun: "award", logo: true,
      fields: [["title", "Award", "wide"], ["issuer", "Given by"], ["date", "Date"]] },
    { key: "certifications", label: "Certifications", noun: "certificate", logo: true,
      fields: [["name", "Certificate", "wide"], ["issuer", "Issuer"], ["year", "Year"]] },
    { key: "recommendations", label: "Recommendations", noun: "recommendation", max: 3,
      fields: [["quote", "What they said", "wide", "textarea"], ["name", "Name"], ["role", "Their role"]] },
    { key: "skills", label: "Skills", noun: "skill group", max: 6,
      hint: "Group your skills, e.g. Tools: Python, Excel, Canva. Separate skills with commas.",
      fields: [["group", "Group name"], ["items", "Skills (comma separated)", "wide"]] },
    { key: "languages", label: "Languages", noun: "language",
      fields: [["name", "Language"], ["level", "Level (e.g. professional)"]] },
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Bold, italic and underline in the student's own text: **bold**,
  // *italic*, __underline__ (the markers the B / I / U buttons insert).
  // Escaped first, so only these three tags can ever come out.
  const rich = (s) => esc(s)
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)([\s\S]*?\S)__/g, "<u>$1</u>")
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, "$1<em>$2</em>");
  const plain = (s) => String(s ?? "").replace(/\*\*|__/g, "").replace(/(^|[^*\w])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, "$1$2");
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
    }
    kids.flat().forEach((c) => c != null && n.append(c));
    return n;
  };

  // ---------- State ----------
  function normalise(data) {
    const base = empty();
    const out = Object.assign(base, data || {});
    out.contact = Object.assign(empty().contact, (data && data.contact) || {});
    if (!Array.isArray(out.contact.phones) || !out.contact.phones.length) out.contact.phones = [""];
    for (const s of SECTIONS) if (!Array.isArray(out[s.key])) out[s.key] = [];
    out.skills = out.skills.map((g) => ({ group: g.group || "", items: Array.isArray(g.items) ? g.items.join(", ") : (g.items || "") }));
    out.experience = out.experience.map((x) => Object.assign({ bullets: [] }, x));
    return out;
  }
  function load() {
    try { const raw = localStorage.getItem(STORE); return raw ? normalise(JSON.parse(raw)) : null; } catch { return null; }
  }
  let cv = load() || empty();
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORE, JSON.stringify(cv));
        setSaved("Saved in this browser");
      } catch {
        setSaved("Couldn't save in this browser (storage full). Remove some logos or the photo.");
      }
    }, 400);
  }
  function setSaved(t) { const s = $("#rb-saved"); if (s) s.textContent = t; }

  // ---------- Signed-in user ----------
  // Building and previewing need no account. The AI helper and downloads do,
  // because their limits and the CV pass belong to an account.
  const LOGIN_FIRST = "Log in or create a free account (any email works) to use this. You can still fill in the form yourself.";
  async function token() {
    const session = window.SCA && window.SCA.ready ? await window.SCA.getSession() : null;
    return session && session.access_token;
  }
  async function api(path, body) {
    const t = await token();
    if (!t) throw new Error(LOGIN_FIRST);
    let r;
    try {
      r = await fetch(`${API}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Couldn't reach the AI helper. Check your connection, or fill in the form yourself.");
    }
    const data = await r.json().catch(() => ({}));
    if (r.status === 404) throw new Error("The AI helper isn't available yet. You can fill in the form yourself.");
    if (!r.ok) throw new Error(errorText(data, "Something went wrong. Please try again."));
    return data;
  }

  // ---------- AI uses left today ----------
  const AI_LEFT_TEXT = {
    extract: (n, of) => `AI CV reads left today: <strong>${n} of ${of}</strong>`,
    improve: (n, of) => `✨ Improve left today: <strong>${n} of ${of}</strong>`,
  };
  /** Shows the counts from the server (hidden if it doesn't send them). */
  function showAiLeft(left) {
    document.querySelectorAll("[data-ai-left]").forEach((p) => {
      const kind = p.dataset.aiLeft;
      const k = left && left[kind];
      if (!k || typeof k.left !== "number") { p.hidden = true; return; }
      let html = AI_LEFT_TEXT[kind](k.left, k.limit) + ". Resets tomorrow.";
      const more = left.pass_limits && left.pass_limits[kind];
      if (!left.pass && more > k.limit) html += ` A CV pass gives you ${more} a day.`;
      p.innerHTML = html;
      p.classList.toggle("is-out", k.left === 0);
      p.hidden = false;
    });
  }
  async function loadAiLeft() {
    try {
      const t = await token();
      if (!t) return;
      const r = await fetch(`${API}/limits`, { headers: { Authorization: `Bearer ${t}` } });
      if (r.ok) showAiLeft((await r.json()).ai_left);
    } catch { /* the counts are a nice-to-have */ }
  }

  /** The server's message, or a plain one for its form-check errors. */
  function errorText(data, fallback) {
    if (data && typeof data.detail === "string") return data.detail;
    if (data && Array.isArray(data.detail)) {
      const field = String((data.detail[0] && data.detail[0].loc || []).slice(-1)[0] || "");
      if (field === "reference") return "That transaction ID doesn't look right. Copy the number after \"Financial Transaction Id\" (or \"TxId\") in your MoMo SMS.";
      if (field === "phone") return "Enter the MoMo number you paid from, like 078 123 4567.";
      return "Please check what you entered and try again.";
    }
    return fallback;
  }

  // ---------- Reading a CV file (same readers as the CV Checker) ----------
  async function readFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".txt")) return await file.text();
    if (name.endsWith(".pdf")) {
      const buf = await file.arrayBuffer();
      // isEvalSupported: false — CVE-2024-4367: a crafted PDF must not be able to run code.
      const pdf = await window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
      let out = "";
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        out += content.items.map((it) => it.str).join(" ") + "\n";
      }
      return out;
    }
    if (name.endsWith(".docx")) {
      const res = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      return res.value;
    }
    throw new Error("Use a PDF, Word (.docx) or text file.");
  }

  function status(msg, kind = "") {
    const s = $("#rb-status");
    s.textContent = msg;
    s.className = "rb-status" + (kind ? ` is-${kind}` : "");
  }

  async function readCv(text) {
    if (hasContent() && !confirm("Replace what you've already entered with the details from this CV?")) return;
    status("Reading your CV… this takes about 20 seconds.");
    $("#rb-upload-btn").disabled = true;
    try {
      const { resume, ai_left } = await api("extract", { text });
      showAiLeft(ai_left);
      const keepPhoto = cv.photo;
      cv = normalise(resume);
      cv.photo = keepPhoto;
      showReview(resume.needs_review || []);
      renderForm(true);
      save();
      status("Done. Check every section below, then press Preview.", "ok");
      $("#rb-form").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      status(e.message, "error");
      loadAiLeft();
    } finally {
      $("#rb-upload-btn").disabled = false;
    }
  }
  function hasContent() {
    return Boolean(cv.name || cv.summary || cv.experience.length || cv.education.length);
  }
  function showReview(notes) {
    const box = $("#rb-review");
    if (!notes.length) { box.hidden = true; return; }
    box.hidden = false;
    box.replaceChildren(el("strong", { text: "Please check:" }), el("ul", {}, notes.map((n) => el("li", { text: n }))));
  }

  // ---------- Images (photo, logos), resized in the browser ----------
  function resizeImage(file, size, round) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error("Choose an image (JPG or PNG)."));
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = c.height = size;
        const ctx = c.getContext("2d");
        const s = Math.min(img.width, img.height);
        if (round) {
          ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
          resolve(c.toDataURL("image/jpeg", 0.85));
        } else {
          const scale = Math.min(size / img.width, size / img.height);
          const w = img.width * scale, h = img.height * scale;
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          resolve(c.toDataURL("image/png"));
        }
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error("That image couldn't be read."));
      img.src = URL.createObjectURL(file);
    });
  }
  function imageField(label, value, onSet, round) {
    const thumb = el("span", { class: "rb-img-thumb" + (round ? " is-round" : "") });
    if (value) thumb.style.backgroundImage = `url("${value}")`;
    const input = el("input", { type: "file", accept: "image/*", "aria-label": label });
    input.addEventListener("change", async () => {
      const f = input.files[0];
      if (!f) return;
      try {
        const data = await resizeImage(f, round ? 320 : 96, round);
        onSet(data);
        thumb.style.backgroundImage = `url("${data}")`;
        save();
      } catch (e) { alert(e.message); }
    });
    const remove = el("button", { type: "button", class: "rb-add", text: "Remove", onclick: () => {
      onSet(""); thumb.style.backgroundImage = ""; save();
    } });
    return el("div", { class: "rb-field rb-wide" }, el("label", { text: label }),
      el("div", { class: "rb-img-field" }, thumb,
        el("label", { class: "btn btn-ghost rb-file" }, el("span", { text: "Choose image" }), input), remove));
  }

  // ---------- Form ----------
  function field(label, value, onInput, opts = {}) {
    const input = opts.textarea
      ? el("textarea", { rows: opts.rows || 4 })
      : el("input", { type: opts.type || "text", autocomplete: opts.autocomplete || "off" });
    input.value = value || "";
    input.addEventListener("input", () => { onInput(input.value); save(); if (opts.onChange) opts.onChange(); });
    const id = "f" + Math.random().toString(36).slice(2, 9);
    input.id = id;
    const lab = el("label", { for: id, text: label });
    if (opts.rich) input.dataset.rich = "1";
    return el("div", { class: "rb-field" + (opts.wide ? " rb-wide" : "") },
      opts.rich ? el("div", { class: "rb-label-row" }, lab, formatBar(() => input)) : lab, input);
  }

  // ---------- Bold, italic, underline ----------
  const FORMATS = [["**", "B", "Bold (Ctrl+B)", "font-weight:700"], ["*", "I", "Italic (Ctrl+I)", "font-style:italic"],
    ["__", "U", "Underline (Ctrl+U)", "text-decoration:underline"]];
  /** B / I / U buttons for the text box getTarget() returns. */
  function formatBar(getTarget) {
    return el("div", { class: "rb-fmt", role: "toolbar", "aria-label": "Text formatting" },
      FORMATS.map(([marker, label, title, style]) => {
        const b = el("button", { type: "button", class: "rb-fmt-btn", title, "aria-label": title.replace(/ \(.*/, ""), style, text: label });
        b.addEventListener("mousedown", (e) => e.preventDefault());  // keep the selection in the text box
        b.addEventListener("click", () => { const t = getTarget(); if (t) wrapSelection(t, marker); });
        return b;
      }));
  }
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !t || !t.dataset || !t.dataset.rich) return;
    const marker = { b: "**", i: "*", u: "__" }[e.key.toLowerCase()];
    if (!marker) return;
    e.preventDefault();
    wrapSelection(t, marker);
  });

  function improveButton(kind, getText, setText, context, after) {
    const btn = el("button", { type: "button", class: "rb-improve", text: "✨ Improve" });
    btn.addEventListener("click", async () => {
      const text = getText();
      if (!text.trim()) return;
      btn.disabled = true; btn.textContent = "Improving…";
      try {
        const r = await api("improve", { kind, text, context: context() });
        showAiLeft(r.ai_left);
        const box = el("div", { class: "rb-suggest" },
          el("p", { text: r.text }),
          r.tip ? el("p", { class: "rb-tip", text: "Tip: " + r.tip }) : null,
          el("div", { class: "rb-row" },
            el("button", { type: "button", class: "btn btn-primary", text: "Use this", onclick: () => {
              setText(r.text); save(); box.remove(); renderForm(); } }),
            el("button", { type: "button", class: "btn btn-ghost", text: "Keep mine", onclick: () => box.remove() })));
        after(box);
      } catch (e) {
        alert(e.message);
        loadAiLeft();
      } finally {
        btn.disabled = false; btn.textContent = "✨ Improve";
      }
    });
    return btn;
  }


  // Each form section: a card with a bold, numbered title and one line on what goes in it.
  const SECTION_INFO = {
    about: "Your name, the title you want employers to see, and a photo.",
    contact: "How employers reach you.",
    profile: "A short summary at the top of your CV.",
    highlights: "Numbers that show your impact at a glance.",
    experience: "Jobs, internships and fellowships, most recent first.",
    education: "Degrees, diplomas and programmes.",
    research: "Research you led or took part in.",
    leadership: "Clubs, student leadership and volunteering.",
    projects: "Things you built, organised or delivered.",
    awards: "Scholarships, prizes and recognition.",
    certifications: "Courses and certificates you completed.",
    recommendations: "Short quotes from people you worked with.",
    skills: "Tools and abilities, grouped.",
    languages: "Languages you speak and how well.",
  };
  function sectionHead(key, label, count) {
    return el("summary", {},
      el("span", { class: "rb-sec-title" },
        el("strong", { class: "rb-sec-name", text: label }),
        count ? el("span", { class: "rb-count", text: String(count) }) : "",
        SECTION_INFO[key] ? el("span", { class: "rb-sec-info", text: SECTION_INFO[key] }) : ""));
  }

  function itemTitle(s, item, i) {
    const f = s.fields[0][0];
    const second = s.fields[1] ? item[s.fields[1][0]] : "";
    return [plain(item[f]), plain(second)].filter(Boolean).join(" · ") || `${s.noun[0].toUpperCase()}${s.noun.slice(1)} ${i + 1}`;
  }

  function renderList(s) {
    const list = cv[s.key];
    const details = el("details", { class: "rb-section", open: list.length ? true : false },
      sectionHead(s.key, s.label, list.length));
    if (s.hint) details.append(el("p", { class: "rb-small", text: s.hint }));
    list.forEach((item, i) => {
      const box = el("div", { class: "rb-item" });
      const title = el("span", { class: "rb-item-title", text: itemTitle(s, item, i) });
      const move = (d) => { const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; save(); renderForm(); };
      box.append(el("div", { class: "rb-item-head" }, title, el("div", { class: "rb-tools" },
        el("button", { type: "button", class: "rb-icon", title: "Move up", "aria-label": "Move up", text: "↑", onclick: () => move(-1) }),
        el("button", { type: "button", class: "rb-icon", title: "Move down", "aria-label": "Move down", text: "↓", onclick: () => move(1) }),
        el("button", { type: "button", class: "rb-icon", title: "Remove", "aria-label": "Remove", text: "✕", onclick: () => {
          if (confirm(`Remove this ${s.noun}?`)) { list.splice(i, 1); save(); renderForm(); } } }))));
      const grid = el("div", { class: "rb-grid" });
      for (const [k, label, wide, kind] of s.fields) {
        grid.append(field(label, item[k], (v) => { item[k] = v; }, { wide: wide === "wide", textarea: kind === "textarea", rich: kind === "textarea",
          onChange: () => { title.textContent = itemTitle(s, item, i); } }));
      }
      if (s.logo) grid.append(imageField("Logo (optional)", item.logo, (v) => { item.logo = v; }));
      box.append(grid);
      if (s.bullets) {
        item.bullets = item.bullets || [];
        let lastPoint = null;
        const bl = el("div", { class: "rb-field rb-wide", style: "margin-top:10px" },
          el("div", { class: "rb-label-row" }, el("label", { text: "What you did (one point per line)" }),
            formatBar(() => lastPoint || bl.querySelector("input[data-rich]"))));
        item.bullets.forEach((b, bi) => {
          const input = el("input", { type: "text", "aria-label": `Point ${bi + 1}`, "data-rich": "1",
            placeholder: bi === 0 ? "e.g. Led a team of 5 to launch a peer-tutoring programme for 120 students, raising pass rates by 18%" : null });
          input.addEventListener("focus", () => { lastPoint = input; });
          input.value = b;
          input.addEventListener("input", () => { item.bullets[bi] = input.value; save(); });
          const row = el("div", { class: "rb-bullet" }, input,
            improveButton("bullet", () => item.bullets[bi], (v) => { item.bullets[bi] = v; },
              () => `${item.title || ""} at ${item.org || ""}`, (box2) => row.after(box2)),
            el("button", { type: "button", class: "rb-icon", "aria-label": "Remove point", text: "✕", onclick: () => {
              item.bullets.splice(bi, 1); save(); renderForm(); } }));
          bl.append(row);
        });
        if (item.bullets.length < 6) bl.append(el("button", { type: "button", class: "rb-add", text: "+ Add a point", onclick: () => {
          item.bullets.push(""); save(); renderForm(); } }));
        box.append(bl);
      }
      details.append(box);
    });
    if (!s.max || list.length < s.max) {
      details.append(el("button", { type: "button", class: "rb-add", text: `+ Add ${s.noun}`, onclick: () => {
        const blank = Object.fromEntries(s.fields.map(([k]) => [k, ""]));
        if (s.bullets) blank.bullets = [""];
        list.push(blank); save(); renderForm(); } }));
    }
    return details;
  }

  // fresh: open the sections that have content (after a CV is read in);
  // otherwise keep each section open or closed as the student left it.
  function renderForm(fresh = false) {
    const form = $("#rb-form");
    const openState = fresh ? [] : Array.from(form.querySelectorAll("details")).map((d) => d.open);
    const c = cv.contact;
    const about = el("details", { class: "rb-section", open: true }, sectionHead("about", "About you"));
    const headlineBox = field("Headline (e.g. Software Engineering Student · Data Enthusiast)", cv.headline,
      (v) => { cv.headline = v; }, { wide: true });
    headlineBox.append(improveButton("headline", () => cv.headline, (v) => { cv.headline = v; }, () => "", (b) => headlineBox.append(b)));
    const grid = el("div", { class: "rb-grid" },
      field("Full name", cv.name, (v) => { cv.name = v; }, { wide: true, autocomplete: "name" }),
      headlineBox,
      field("One-line tagline (optional)", cv.tagline, (v) => { cv.tagline = v; }, { wide: true }),
      imageField("Photo (optional)", cv.photo, (v) => { cv.photo = v; }, true));
    about.append(grid);

    const contact = el("details", { class: "rb-section", open: true }, sectionHead("contact", "Contact"),
      el("div", { class: "rb-grid" },
        field("Email", c.email, (v) => { c.email = v; }, { type: "email", autocomplete: "email" }),
        field("Location (City, Country)", c.location, (v) => { c.location = v; }),
        field("Phone", c.phones[0], (v) => { c.phones[0] = v; }, { type: "tel" }),
        field("Second phone (optional)", c.phones[1], (v) => { c.phones[1] = v; }, { type: "tel" }),
        field("Website (optional)", c.website, (v) => { c.website = v; }),
        field("LinkedIn (optional)", c.linkedin, (v) => { c.linkedin = v; })));

    const summaryField = field("Profile: 2-4 sentences about you", cv.summary, (v) => { cv.summary = v; }, { wide: true, textarea: true, rows: 5, rich: true });
    summaryField.append(improveButton("summary", () => cv.summary, (v) => { cv.summary = v; }, () => cv.headline,
      (b) => summaryField.append(b)));
    const profile = el("details", { class: "rb-section", open: true }, sectionHead("profile", "Profile"),
      el("p", { class: "rb-small", text: "Tip: select some words and press B, I or U (or Ctrl+B, Ctrl+I, Ctrl+U) to make them bold, italic or underlined. Choose the font and text size in Preview." }),
      summaryField);

    form.replaceChildren(about, contact, profile, ...SECTIONS.map(renderList));
    form.querySelectorAll("details").forEach((d, i) => { if (openState[i] !== undefined) d.open = openState[i]; });
  }

  // ---------- The SCA template ----------
  const ICONS = {
    mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 014 0v4M12 10v7"/></svg>',
  };
  const initials = (s) => (s || "").split(/[\s,.&()-]+/).filter((w) => w && /[A-Za-z]/.test(w[0])).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "•";
  const logo = (img, name) => simple() ? "" : img
    ? `<span class="cv-logo" style="background-image:url('${img}')"></span>`
    : `<span class="cv-logo">${esc(initials(name))}</span>`;
  const range = (a, b) => [a, b].filter(Boolean).join(" – ");
  const dot = (...parts) => parts.filter(Boolean).map(esc).join(" · ");
  const cleanUrl = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const href = (u) => (/^https?:\/\//.test(u) ? u : `https://${u}`);
  const head = (title, cont) => `<div class="cv-h">${esc(title)}${cont ? ' <span class="cv-cont">(continued)</span>' : ""}</div>`;

  // A column is a list of units: {sec, html} or {sec, head: true}.
  function sideUnits() {
    const u = [];
    const c = cv.contact;
    const rows = [
      c.email && ["mail", esc(c.email)],
      c.phones.some(Boolean) && ["phone", c.phones.filter(Boolean).map(esc).join("<br>")],
      c.location && ["pin", esc(c.location)],
      c.website && ["globe", esc(cleanUrl(c.website))],
      c.linkedin && ["linkedin", esc(cleanUrl(c.linkedin))],
    ].filter(Boolean);
    if (rows.length) {
      u.push({ sec: "Contact", head: true });
      u.push({ sec: "Contact", html: `<div class="cv-block">${rows.map(([i, t]) => `<div class="cv-contact">${ICONS[i]}<span>${t}</span></div>`).join("")}</div>` });
    }
    const list = (sec, items, render) => {
      if (!items.length) return;
      u.push({ sec, head: true });
      items.forEach((x) => u.push({ sec, html: render(x) }));
      u.push({ sec, html: '<div class="cv-gap"></div>' });
    };
    list("Education", cv.education, (e) => `<div class="cv-entry">${logo(e.logo, e.institution)}<div>
      <div class="cv-e-title">${esc(e.degree)}</div><div class="cv-e-org">${esc(e.institution)}</div>
      <div class="cv-e-meta">${dot(e.details, range(e.start, e.end), e.location)}</div></div></div>`);
    list("Honours & Awards", cv.awards, (a) => `<div class="cv-entry">${logo(a.logo, a.issuer || a.title)}<div>
      <div class="cv-e-title">${esc(a.title)}</div><div class="cv-e-meta">${dot(a.issuer, a.date)}</div></div></div>`);
    list("Recommendations", cv.recommendations, (r) => `<div class="cv-quote"><q>${rich(r.quote)}</q>
      <b>${esc(r.name)}</b><span>${esc(r.role)}</span></div>`);
    list("Certifications", cv.certifications, (x) => `<div class="cv-entry">${logo(x.logo, x.issuer || x.name)}<div>
      <div class="cv-e-title">${esc(x.name)}</div><div class="cv-e-meta">${dot(x.issuer, x.year)}</div></div></div>`);
    const groups = cv.skills.map((g) => ({ group: g.group, items: String(g.items || "").split(",").map((s) => s.trim()).filter(Boolean) }))
      .filter((g) => g.items.length);
    const langs = cv.languages.filter((l) => l.name).map((l) => (l.level ? `${l.name} (${l.level})` : l.name));
    if (langs.length) groups.push({ group: "Languages", items: langs });
    if (groups.length) {
      u.push({ sec: "Skills", head: true });
      groups.forEach((g) => u.push({ sec: "Skills", html: simple()
        ? `<p class="cv-skill-line"><b>${esc(g.group)}:</b> ${g.items.map(esc).join(", ")}</p>`
        : `<div class="cv-skill-group">${esc(g.group)}</div>
        <div class="cv-chips">${g.items.map((i) => `<span class="cv-chip">${esc(i)}</span>`).join("")}</div>` }));
    }
    return u;
  }

  function mainUnits() {
    const u = [];
    if (cv.summary || cv.highlights.length) {
      u.push({ sec: "Profile", head: true });
      if (cv.summary) u.push({ sec: "Profile", html: `<p class="cv-summary">${rich(cv.summary)}</p>` });
      const stats = cv.highlights.filter((h) => h.value || h.label);
      if (stats.length && simple()) u.push({ sec: "Profile", html: `<ul class="cv-bullets">${stats
        .map((h) => `<li><b>${esc(h.value)}</b> ${esc(h.label)}</li>`).join("")}</ul>` });
      else if (stats.length) u.push({ sec: "Profile", html: `<div class="cv-stats" style="grid-template-columns:repeat(${stats.length},1fr)">${stats
        .map((h) => `<div class="cv-stat"><b>${esc(h.value)}</b><span>${esc(h.label)}</span></div>`).join("")}</div>` });
    }
    const list = (sec, items, render) => {
      if (!items.length) return;
      u.push({ sec, head: true });
      items.forEach((x) => u.push({ sec, html: render(x) }));
      u.push({ sec, html: '<div class="cv-gap"></div>' });
    };
    list("Experience", cv.experience, (e) => `<div class="cv-entry">${logo(e.logo, e.org)}<div style="flex:1;min-width:0">
      <div class="cv-e-title">${esc(e.title)}</div><div class="cv-e-org">${esc(e.org)}</div>
      <div class="cv-e-dates">${dot(range(e.start, e.end), e.location)}</div>
      ${(e.bullets || []).filter(Boolean).length ? `<ul class="cv-bullets">${e.bullets.filter(Boolean).map((b) => `<li>${rich(b)}</li>`).join("")}</ul>` : ""}
      </div></div>`);
    list("Research", cv.research, (r) => `<div class="cv-entry">${logo(r.logo, r.org)}<div>
      <div class="cv-e-title">${esc(r.title)}</div><div class="cv-e-org">${dot(r.org, r.year)}</div>
      ${r.description ? `<p class="cv-e-text">${rich(r.description)}</p>` : ""}</div></div>`);
    list("Leadership & Volunteering", cv.leadership, (l) => `<div class="cv-entry">${logo(l.logo, l.org)}<div>
      <div class="cv-e-title">${esc(l.role)}</div><div class="cv-e-org">${esc(l.org)}</div>
      <div class="cv-e-dates">${esc(range(l.start, l.end))}</div>
      ${l.description ? `<p class="cv-e-text">${rich(l.description)}</p>` : ""}</div></div>`);
    if (cv.projects.length) {
      u.push({ sec: "Projects", head: true });
      for (let i = 0; i < cv.projects.length; i += 2) {
        u.push({ sec: "Projects", html: `<div class="cv-projects" style="margin-bottom:12px">${cv.projects.slice(i, i + 2).map((p) => `
          <div class="cv-project"><b>${esc(p.name)}</b><span class="cv-e-meta">${dot(p.role, p.period)}</span>
          ${p.description ? `<p>${rich(p.description)}</p>` : ""}
          ${p.link ? `<a href="${esc(href(p.link))}">${esc(cleanUrl(p.link))}</a>` : ""}</div>`).join("")}</div>` });
      }
    }
    return u;
  }

  // The simple layout, for online applications: one column, no photo or
  // logos, contact details as plain text, sections in the order CV-reading
  // software (applicant tracking systems) expects.
  function simpleUnits() {
    const main = mainUnits();
    const side = sideUnits().filter((x) => x.sec !== "Contact");
    const take = (list, secs) => list.filter((x) => secs.includes(x.sec));
    return [
      ...take(main, ["Profile", "Experience"]), ...take(side, ["Education", "Skills"]),
      ...take(main, ["Projects", "Research", "Leadership & Volunteering"]),
      ...take(side, ["Certifications", "Honours & Awards", "Recommendations"]),
    ];
  }

  function simpleShell(index) {
    const name = cv.name || "Your Name";
    const c = cv.contact;
    const contact = [c.email, ...c.phones.filter(Boolean), c.location, cleanUrl(c.linkedin), cleanUrl(c.website)]
      .filter(Boolean).map(esc).join(" | ");
    const header = index === 0
      ? `<header class="cv-s-head"><h1 class="cv-s-name">${esc(name)}</h1>
          ${cv.headline ? `<p class="cv-s-headline">${esc(cv.headline)}</p>` : ""}
          ${contact ? `<p class="cv-s-contact">${contact}</p>` : ""}
          ${cv.tagline ? `<p class="cv-s-tagline">${esc(cv.tagline)}</p>` : ""}</header>`
      : "";
    const page = el("div", { class: "cv-page cv-simple" });
    page.innerHTML = `${header}<div class="cv-body"><section class="cv-main"><div class="cv-col" data-col="main"></div></section></div>
      <footer class="cv-foot"><span>${esc(name)}</span><span class="cv-page-no"></span></footer>`;
    return page;
  }

  function pageShell(index) {
    if (simple()) return simpleShell(index);
    const name = cv.name || "Your Name";
    const words = name.trim().split(/\s+/);
    const last = words.length > 1 ? words.pop() : "";
    const header = index === 0
      ? `<header class="cv-head">
          ${cv.photo ? `<div class="cv-photo" style="background-image:url('${cv.photo}')"></div>`
                     : `<div class="cv-photo cv-photo-initials">${esc(initials(name))}</div>`}
          <div><h1 class="cv-name">${esc(words.join(" "))}${last ? ` <span class="cv-last">${esc(last)}</span>` : ""}</h1>
          ${cv.headline ? `<p class="cv-headline">${esc(cv.headline)}</p>` : ""}
          ${cv.tagline ? `<p class="cv-tagline">${esc(cv.tagline)}</p>` : ""}</div></header>`
      : `<header class="cv-head-mini"><span class="cv-mini-name">${esc(name)}</span>
          <span class="cv-mini-contact">${dot(cv.contact.email, cleanUrl(cv.contact.website))}</span></header>`;
    const page = el("div", { class: "cv-page" });
    page.innerHTML = `${header}<div class="cv-body"><aside class="cv-side"><div class="cv-col" data-col="side"></div></aside>
      <section class="cv-main"><div class="cv-col" data-col="main"></div></section></div>
      <footer class="cv-foot"><span>${esc(name)} · Curriculum Vitae</span><span class="cv-page-no"></span></footer>`;
    return page;
  }

  // Lays the units out page by page: a section heading never ends a page on
  // its own, and a section that carries on gets a "(continued)" heading.
  async function buildPages() {
    if (document.fonts && document.fonts.ready) {
      await Promise.all([
        document.fonts.load('700 34px "CV Serif"'), document.fonts.load('400 13px "CV Sans"'),
        document.fonts.load('600 13px "CV Sans"'), document.fonts.load('700 13px "CV Sans"'),
        document.fonts.load(`400 13px ${fontFor().body}`), document.fonts.load(`700 13px ${fontFor().body}`),
        document.fonts.load(`700 34px ${fontFor().display}`),
      ]).catch(() => {});
    }
    const stage = $("#rb-stage");
    stage.replaceChildren();
    const pages = [];
    const page = (i) => {
      while (pages.length <= i) { const p = pageShell(pages.length); stage.append(p); pages.push(p); }
      return pages[i];
    };
    page(0);
    const columns = simple() ? [["main", simpleUnits()]] : [["main", mainUnits()], ["side", sideUnits()]];
    for (const [col, units] of columns) {
      let p = 0;
      let lastHead = null;
      for (const unit of units) {
        const box = page(p).querySelector(`[data-col="${col}"]`);
        const node = document.createElement("div");
        node.innerHTML = unit.head ? head(unit.sec) : unit.html;
        box.append(node);
        const host = box.parentElement;
        if (host.scrollHeight > host.clientHeight + 1 && box.childElementCount > 1) {
          node.remove();
          const carry = [node];
          if (lastHead && lastHead.parentElement === box && box.lastElementChild === lastHead) {
            lastHead.remove();
            carry.unshift(lastHead);
          }
          p += 1;
          const next = page(p).querySelector(`[data-col="${col}"]`);
          if (!unit.head && carry.length === 1) {
            const cont = document.createElement("div");
            cont.innerHTML = head(unit.sec, true);
            next.append(cont);
          }
          carry.forEach((n) => next.append(n));
        }
        lastHead = unit.head ? node : null;
      }
    }
    pages.forEach((pg, i) => { pg.querySelector(".cv-page-no").textContent = `Page ${i + 1} of ${pages.length}`; });
    return pages;
  }

  // ---------- Preview and download ----------
  function problems() {
    const out = [];
    if (!cv.name.trim()) out.push("your name");
    if (!cv.contact.email.trim()) out.push("your email");
    if (!cv.experience.length && !cv.education.length) out.push("at least one experience or education entry");
    return out;
  }

  // ---------- Colours (same palettes as the backend's resume_docx.py) ----------
  // head: header + headings, org: organisation names, accent: dates, bullets
  // and lines, hi: highlighted last name, side: side column, soft: header text.
  const THEMES = [
    ["classic", "Classic", "1C2B4A", "24396B", "B3141F", "F0A5AA", "F2F0ED", "D5DBE8"],
    ["midnight", "Midnight", "0B1736", "1B2D5C", "2368B8", "9CC7F5", "EFF2F8", "C9D3EA"],
    ["royal", "Royal", "14357F", "1A47A6", "9C6512", "FFD983", "EEF2FA", "D2DCF0"],
    ["ocean", "Ocean", "0F3D4C", "155E70", "C2571A", "F6C59C", "EDF4F5", "CFE3E8"],
    ["teal", "Teal", "0B4D4A", "0F6460", "B8492F", "F4B6A4", "ECF5F4", "CCE5E3"],
    ["forest", "Forest", "1E3A2A", "2B5A3D", "9A6B12", "E6CF7E", "EFF3EC", "D3E2D6"],
    ["olive", "Olive", "3D4220", "555C2C", "A0522D", "E3C9A0", "F3F3EC", "DADCC6"],
    ["plum", "Plum", "3A1D4A", "5A2F72", "B0305C", "F2A7C3", "F4EFF5", "E0D3E8"],
    ["burgundy", "Burgundy", "5C1A2B", "7A2438", "9E6F1F", "F0C987", "F6EFEF", "E8D0D5"],
    ["espresso", "Espresso", "3B2A20", "5A4030", "A9561F", "EBC39D", "F6F1EC", "E0D2C5"],
    ["slate", "Slate", "334155", "475569", "0E7490", "99D6E6", "F1F5F9", "CBD5E1"],
    ["charcoal", "Charcoal", "2A2A2A", "3D3D3D", "1F7A70", "9ED8CF", "F2F2F2", "D9D9D9"],
  ].map(([id, label, head, org, accent, hi, side, soft]) => ({ id, label, head, org, accent, hi, side, soft }));

  // The student's own colours: shades adjusted so the text stays readable.
  const chans = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => chans(a).map((x, i) => Math.round(x + (chans(b)[i] - x) * t).toString(16).padStart(2, "0")).join("").toUpperCase();
  function luminance(h) {
    const [r, g, b] = chans(h).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function darkenForWhite(h, ratio) {
    for (let i = 0; i < 20 && 1.05 / (luminance(h) + 0.05) < ratio; i++) h = mix(h, "000000", 0.08);
    return h;
  }
  function customTheme(main, accent) {
    main = main.toUpperCase(); accent = accent.toUpperCase();
    const head = darkenForWhite(main, 7);
    return { id: `custom:#${main}:#${accent}`, label: "Your own", head, org: head, accent: darkenForWhite(accent, 3.6),
      hi: mix(accent, "FFFFFF", 0.55), side: mix(head, "FFFFFF", 0.93), soft: mix(head, "FFFFFF", 0.78) };
  }
  function themeFor(id) {
    const m = /^custom:#([0-9A-Fa-f]{6}):#([0-9A-Fa-f]{6})$/.exec(id || "");
    if (m) return customTheme(m[1], m[2]);
    return THEMES.find((t) => t.id === id) || THEMES[0];
  }

  const THEME_KEY = "sca-resume-theme";
  let theme = "classic";
  try { theme = themeFor(localStorage.getItem(THEME_KEY)).id; } catch { /* ignore */ }

  // ---------- Font and text size ----------
  // [id, label, body text, name and headings]
  const FONTS = [
    ["standard", "Standard", '"CV Sans", Arial, sans-serif', '"CV Serif", Georgia, serif'],
    ["modern", "Modern", "Inter, Arial, sans-serif", "Inter, Arial, sans-serif"],
    ["elegant", "Elegant", "Inter, Arial, sans-serif", "Fraunces, Georgia, serif"],
    ["georgia", "Georgia", 'Georgia, "Times New Roman", serif', 'Georgia, "Times New Roman", serif'],
    ["times", "Times New Roman", '"Times New Roman", Times, serif', '"Times New Roman", Times, serif'],
    ["arial", "Arial", "Arial, Helvetica, sans-serif", "Arial, Helvetica, sans-serif"],
  ].map(([id, label, body, display]) => ({ id, label, body, display }));
  const SIZES = [["xs", "Smaller", 0.9], ["s", "Small", 0.95], ["m", "Normal", 1], ["l", "Large", 1.05], ["xl", "Larger", 1.1]]
    .map(([id, label, scale]) => ({ id, label, scale }));
  const FONT_KEY = "sca-resume-font";
  const SIZE_KEY = "sca-resume-size";
  let font = "standard";
  let size = "m";
  try {
    const f = localStorage.getItem(FONT_KEY); if (FONTS.some((x) => x.id === f)) font = f;
    const z = localStorage.getItem(SIZE_KEY); if (SIZES.some((x) => x.id === z)) size = z;
  } catch { /* ignore */ }
  const fontFor = () => FONTS.find((x) => x.id === font) || FONTS[0];
  const sizeFor = () => SIZES.find((x) => x.id === size) || SIZES[2];

  async function setFont(value) {
    font = FONTS.some((x) => x.id === value) ? value : "standard";
    try { localStorage.setItem(FONT_KEY, font); } catch { /* ignore */ }
    applyTheme();
    if (!$("#rb-preview").hidden) await renderPreview();   // the pages re-flow
  }
  async function setSize(value) {
    size = SIZES.some((x) => x.id === value) ? value : "m";
    try { localStorage.setItem(SIZE_KEY, size); } catch { /* ignore */ }
    applyTheme();
    if (!$("#rb-preview").hidden) await renderPreview();
  }
  function renderTextControls() {
    const f = $("#rb-font"), z = $("#rb-size");
    if (f && !f.options.length) FONTS.forEach((x) => f.append(el("option", { value: x.id, text: x.label, style: `font-family:${x.display}` })));
    if (z && !z.options.length) SIZES.forEach((x) => z.append(el("option", { value: x.id, text: x.label })));
    if (f) f.value = font;
    if (z) z.value = size;
  }

  const LAYOUT_KEY = "sca-resume-layout";
  let layout = "designed";
  try { if (localStorage.getItem(LAYOUT_KEY) === "simple") layout = "simple"; } catch { /* ignore */ }
  function simple() { return layout === "simple"; }

  async function setLayout(value) {
    layout = value === "simple" ? "simple" : "designed";
    try { localStorage.setItem(LAYOUT_KEY, layout); } catch { /* ignore */ }
    if (!$("#rb-preview").hidden) await renderPreview();
  }

  function setTheme(id) {
    theme = themeFor(id).id;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
    applyTheme();
  }

  function applyTheme() {
    const t = themeFor(theme);
    let style = $("#rb-theme-style");
    if (!style) { style = el("style", { id: "rb-theme-style" }); document.head.append(style); }
    const f = fontFor();
    style.textContent = `.cv-page{--cv-navy:#${t.head};--cv-navy-text:#${t.org};--cv-red:#${t.accent};` +
      `--cv-rose:#${t.hi};--cv-side:#${t.side};--cv-head-soft:#${t.soft};font-family:${f.body}}` +
      `.cv-page .cv-name,.cv-page .cv-s-name,.cv-page .cv-serif{font-family:${f.display}}` +
      `.cv-page .cv-col{zoom:${sizeFor().scale}}`;
    document.querySelectorAll(".rb-theme").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.theme === theme)));
    const own = theme.startsWith("custom:");
    const btn = $("#rb-colours-btn");
    if (btn) {
      btn.querySelector("i").style.cssText = `--a:#${t.head};--b:#${t.accent}`;
      btn.querySelector("b").textContent = t.label;
    }
    const ownBox = $("#rb-own");
    if (ownBox) ownBox.classList.toggle("is-on", own);
    // Start "your own" from the colours picked last.
    if (!own && $("#rb-own-main")) { $("#rb-own-main").value = "#" + t.head.toLowerCase(); $("#rb-own-accent").value = "#" + t.accent.toLowerCase(); }
  }

  /** A small picture of the CV in these colours. */
  function thumb(t) {
    return el("span", { class: "rb-thumb", "aria-hidden": "true", style:
      `--h:#${t.head};--a:#${t.accent};--hi:#${t.hi};--s:#${t.side}` },
      el("span", { class: "rb-thumb-head" }, el("span"), el("span")),
      el("span", { class: "rb-thumb-body" }, el("span", { class: "rb-thumb-side" }), el("span", { class: "rb-thumb-main" }, el("span"), el("span"), el("span"))));
  }

  function renderColours() {
    const panel = $("#rb-colours");
    if (!panel || panel.childElementCount) return;
    const grid = el("div", { class: "rb-theme-grid", role: "group", "aria-label": "Ready-made colours" },
      THEMES.map((t) => el("button", { type: "button", class: "rb-theme", "data-theme": t.id, "aria-pressed": "false",
        onclick: () => { setTheme(t.id); toggleColours(false); $("#rb-colours-btn").focus(); } }, thumb(t), el("span", { text: t.label }))));
    const current = themeFor(theme);
    const main = el("input", { type: "color", id: "rb-own-main", value: "#" + (theme.startsWith("custom:") ? theme.slice(8, 14) : current.head) });
    const accent = el("input", { type: "color", id: "rb-own-accent", value: "#" + (theme.startsWith("custom:") ? theme.slice(16, 22) : current.accent) });
    const useOwn = () => setTheme(`custom:${main.value}:${accent.value}`);
    main.addEventListener("input", useOwn);
    accent.addEventListener("input", useOwn);
    panel.append(
      el("div", { class: "rb-colours-top" },
        el("strong", { text: "Choose your CV colours" }),
        el("button", { type: "button", class: "btn btn-ghost rb-colours-done", text: "Done", onclick: () => toggleColours(false) })),
      grid,
      el("div", { class: "rb-own", id: "rb-own" },
        el("strong", { text: "Your own colours" }),
        el("label", {}, main, " Main"),
        el("label", {}, accent, " Accent"),
        el("span", { class: "rb-small", text: "We adjust the shade if needed so your text stays easy to read." })));
    applyTheme();
  }

  function toggleColours(open) {
    const panel = $("#rb-colours");
    const btn = $("#rb-colours-btn");
    if (!panel) return;
    if (open === undefined) open = panel.hidden;
    if (open) renderColours();
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) (panel.querySelector('.rb-theme[aria-pressed="true"]') || panel.querySelector(".rb-theme")).focus();
  }

  // Close the colours dropdown on a click outside it, or Esc (before Esc
  // closes the whole preview).
  document.addEventListener("click", (e) => {
    const panel = $("#rb-colours");
    if (panel && !panel.hidden && !e.target.closest(".rb-colours-wrap")) toggleColours(false);
  });
  document.addEventListener("keydown", (e) => {
    const panel = $("#rb-colours");
    if (e.key === "Escape" && panel && !panel.hidden) {
      e.stopImmediatePropagation();
      toggleColours(false);
      $("#rb-colours-btn").focus();
    }
  }, true);

  async function openPreview() {
    const missing = problems();
    if (missing.length) { alert("Please add " + missing.join(", ") + " first."); return; }
    const overlay = $("#rb-preview");
    overlay.hidden = false;
    document.body.classList.add("no-chat-bubble");
    loadPass();
    applyTheme();
    toggleColours(false);
    document.body.style.overflow = "hidden";
    await renderPreview();
    $("#rb-download").focus();
  }

  async function renderPreview() {
    const select = $("#rb-layout");
    if (select) select.value = layout;
    renderTextControls();
    const holder = $("#rb-preview-pages");
    holder.replaceChildren(el("p", { style: "color:#fff;text-align:center", text: "Laying out your CV…" }));
    const pages = await buildPages();
    const avail = Math.min(holder.clientWidth - 24, PAGE_W);
    const scale = avail / PAGE_W;
    holder.replaceChildren(...pages.map((pg) => {
      pg.style.transform = `scale(${scale})`;
      return el("div", { class: "rb-page-frame", style: `width:${PAGE_W * scale}px;height:${1123 * scale}px` }, pg);
    }));
    $("#rb-preview-count").textContent = `${pages.length} page${pages.length > 1 ? "s" : ""}`;
  }
  function closePreview() {
    $("#rb-preview").hidden = true;
    document.body.classList.remove("no-chat-bubble");
    document.body.style.overflow = "";
  }
  // ---------- CV pass (paid downloads) ----------
  // Building and previewing are free; downloading needs a pass. The PDF is
  // printed by the browser, so the print copy is only laid out once the
  // server says the pass is active.
  let pass = null;
  async function billing(path, body) {
    const t = await token();
    if (!t) throw new Error("Please log in again.");
    let r;
    try {
      r = await fetch(`${BILLING}/${path}`, body
        ? { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` }, body: JSON.stringify(body) }
        : { headers: { Authorization: `Bearer ${t}` } });
    } catch {
      throw new Error("Couldn't reach the server. Check your connection and try again.");
    }
    const data = await r.json().catch(() => ({}));
    if (r.status === 404) return { active: true, paywall: false };   // not switched on yet
    if (!r.ok) throw new Error(errorText(data, "Something went wrong. Please try again."));
    return data;
  }
  const dateText = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const rwf = (n) => `RWF ${Number(n || 0).toLocaleString("en-US")}`;

  async function loadPass() {
    try { pass = await billing("status"); } catch { pass = null; }
    const line = $("#rb-pass-line");
    if (!line) return pass;
    line.replaceChildren();
    if (pass && pass.paywall && pass.active && pass.paid_until)
      line.textContent = `CV pass active until ${dateText(pass.paid_until)}` + (pass.cv_name ? `, for ${pass.cv_name}'s CV.` : ".");
    else if (pass && pass.pending) line.textContent = "We're checking your payment. Downloads switch on as soon as it's approved.";
    return pass;
  }

  /** True if this student may download; otherwise opens the pass dialog. */
  async function ensurePass() {
    try { pass = await billing("status"); } catch (err) { showPass(err.message); return false; }
    if (!pass.paywall || pass.active) return true;
    showPass();
    return false;
  }

  function showPass(error) {
    const body = $("#rb-pass-body");
    $("#rb-pass").hidden = false;
    if (!pass) {
      body.replaceChildren(el("p", { class: "rb-pass-msg is-error", text: error || "Couldn't load the payment details." }));
      return;
    }
    $("#rb-pass-price").textContent = rwf(pass.price);
    $("#rb-pass-days").textContent = pass.days;
    if (pass.pending) {
      body.replaceChildren(
        el("div", { class: "rb-pass-box" },
          el("p", { style: "margin:0 0 4px" }, el("strong", { text: "We're checking your payment" })),
          el("p", { class: "rb-small", style: "margin:0" ,
            text: `Transaction ID ${pass.pending.reference}, sent ${dateText(pass.pending.sent_at)}. We check payments by hand for now, usually within a few hours. Your CV stays saved here meanwhile.` })),
        el("button", { type: "button", class: "btn btn-primary", text: "Check again", onclick: async () => {
          if (await ensurePass()) { closePass(); loadPass(); }
        } }),
        el("p", { class: "rb-small", style: "margin:12px 0 0" , text: "Questions? info@studentcompanionai.rw" }));
      return;
    }
    const to = pass.pay_to || {};
    const msg = el("p", { class: "rb-pass-msg", role: "status" });
    const phone = el("input", { type: "tel", id: "rb-pay-phone", autocomplete: "tel", inputmode: "tel", placeholder: "078 123 4567" });
    const ref = el("input", { type: "text", id: "rb-pay-ref", autocomplete: "off", placeholder: "The ID, or paste the whole SMS" });
    const send = el("button", { type: "submit", class: "btn btn-primary", text: "I've paid" });
    const form = el("form", {},
      el("div", { class: "rb-field" }, el("label", { for: "rb-pay-phone", text: "The MoMo number you paid from" }), phone),
      el("div", { class: "rb-field" }, el("label", { for: "rb-pay-ref", text: "Transaction ID (from the MoMo SMS)" }), ref,
        el("p", { class: "rb-small", style: "margin:4px 0 0", text: "It's the number after \"Financial Transaction Id\" or \"TxId\". Not the date or time." })),
      send, msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      send.disabled = true;
      msg.className = "rb-pass-msg";
      msg.textContent = "Sending…";
      try {
        pass = await billing("claim", { phone: phone.value, reference: ref.value });
        showPass();
        loadPass();
      } catch (err) {
        msg.className = "rb-pass-msg is-error";
        msg.textContent = err.message;
        send.disabled = false;
      }
    });
    body.replaceChildren(
      pass.last_rejected
        ? el("p", { class: "rb-pass-msg is-error",
            text: `We couldn't confirm payment ${pass.last_rejected.reference}${pass.last_rejected.note ? `: ${pass.last_rejected.note}` : ""}. Check the SMS and try again.` })
        : "",
      el("ol", { class: "rb-pass-steps" },
        el("li", {},
          `Send ${rwf(pass.price)} by Mobile Money to `, el("strong", { text: to.number || "" }),
          to.name ? ` (${to.name}).` : ".",
          el("br"), el("span", { class: "rb-small", text: "MTN MoMo: dial " }),
          el("a", { class: "rb-pass-dial", href: `tel:${(to.ussd || "").replace(/#/g, "%23")}` },
            el("span", { class: "rb-pass-code", text: to.ussd || "" }),
            el("span", { class: "rb-pass-dial-hint", text: "Tap to dial" })),
          el("span", { class: "rb-small", text: "Or use Send Money in the MoMo app. Check the name before you confirm." })),
        el("li", { text: "Enter the number you paid from and the transaction ID from the confirmation SMS." }),
        el("li", { text: "We check it and switch on downloads, usually within a few hours." })),
      form);
  }
  function closePass() { $("#rb-pass").hidden = true; }

  // Draws a badge's initials on a canvas, which prints as a picture: CV-
  // reading software would otherwise read "AU" or "EL" as words in the CV.
  function initialsToPicture(node) {
    const text = node.textContent.trim();
    if (!text) return;
    const cs = getComputedStyle(node);
    const w = node.clientWidth || parseFloat(cs.width);
    const h = node.clientHeight || parseFloat(cs.height);
    const ratio = 3;
    const canvas = el("canvas", { width: Math.round(w * ratio), height: Math.round(h * ratio), "aria-hidden": "true" });
    canvas.style.cssText = `width:${w}px;height:${h}px;display:block`;
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.fillStyle = cs.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 1);
    node.replaceChildren(canvas);
  }

  /** One pass, one person's CV: the server checks the CV's name against the
      one this pass is for, and asks before using the one free name change. */
  async function checkName() {
    if (!pass || !pass.paywall) return true;
    const name = (cv.name || "").trim();
    if (!name) { alert("Add your full name at the top of the CV before downloading."); return false; }
    try {
      let r = await billing("download", { name });
      if (r.confirm) {
        const ok = confirm(`Your CV pass is for ${r.name}. Change it to ${name}?\n\n` +
          "A CV pass covers one person's CV. You can change the name once per pass, so only do this if it's your own name.");
        if (!ok) return false;
        r = await billing("download", { name, confirm: true });
      }
      if (r.ok === false) { alert(r.message || "This CV pass is for another name."); return false; }
    } catch (e) { alert(e.message); return false; }
    loadPass();
    return true;
  }

  /** Downloads need an account (the CV pass is tied to it). The CV is kept
   *  in this browser, so it is still here after logging in. */
  function showLogin() {
    $("#rb-pass").hidden = false;
    $("#rb-pass-body").replaceChildren(
      el("p", { style: "margin:0 0 12px", text: "To download, log in or create a free account. Any email address works. Your CV stays saved in this browser." }),
      el("a", { class: "btn btn-primary", href: "login.html?next=" + encodeURIComponent("resume.html?download=1"), text: "Log in or create an account" }));
  }

  async function download() {
    if (!(await token())) { showLogin(); return; }
    if (!(await ensurePass())) return;
    if (!(await checkName())) return;
    const pages = await buildPages();
    pages.forEach((pg) => pg.querySelectorAll(".cv-logo:not([style]), .cv-photo-initials").forEach(initialsToPicture));
    const print = $("#rb-print");
    print.replaceChildren(...pages.map((p) => { p.style.transform = ""; return p; }));
    const title = document.title;
    document.title = `${cv.name || "CV"} - CV`;
    const restore = () => { document.title = title; print.replaceChildren(); window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    setTimeout(() => window.print(), 50);
  }

  // ---------- Start ----------
  async function start() {
    // Open to everyone: no account needed to build or preview.
    const session = window.SCA && window.SCA.ready ? await window.SCA.getSession() : null;
    $("#rb-actions").hidden = false;
    $("#rb-signin").hidden = !!session;
    $("#rb-app").hidden = false;
    if (session && !cv.contact.email && session.user && session.user.email) cv.contact.email = session.user.email;
    renderForm();
    if (hasContent()) setSaved("Your last CV was restored from this browser");
    loadAiLeft();

    $("#rb-file").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        status(`Reading ${f.name}…`);
        const text = await readFile(f);
        if (text.trim().length < 80) throw new Error("We couldn't find text in that file (is it a scanned image?). Paste the text instead, or fill in the form.");
        await readCv(text);
      } catch (err) { status(err.message, "error"); }
    });
    $("#rb-paste-btn").addEventListener("click", () => readCv($("#rb-paste").value));
    $("#rb-preview-btn").addEventListener("click", openPreview);
    $("#rb-preview-btn-2").addEventListener("click", openPreview);
    $("#rb-close").addEventListener("click", closePreview);
    $("#rb-download").addEventListener("click", download);
    $("#rb-layout").addEventListener("change", (e) => setLayout(e.target.value));
    $("#rb-font").addEventListener("change", (e) => setFont(e.target.value));
    $("#rb-size").addEventListener("change", (e) => setSize(e.target.value));
    $("#rb-colours-btn").addEventListener("click", () => toggleColours());
    $("#rb-pass-close").addEventListener("click", closePass);
    $("#rb-pass").addEventListener("click", (e) => { if (e.target.id === "rb-pass") closePass(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#rb-pass").hidden) closePass(); });
    loadPass();
    $("#rb-reset").addEventListener("click", () => {
      if (!confirm("Start over? This clears everything you've entered on this device.")) return;
      cv = empty();
      try { localStorage.removeItem(STORE); } catch { /* ignore */ }
      showReview([]);
      renderForm(true);
      setSaved("");
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#rb-preview").hidden) closePreview(); });
    openFromEmail();
  }

  /** The "Download your CV" button in our emails links to ?download=1:
   *  open the preview, ready to download, if a CV is saved in this browser. */
  function openFromEmail() {
    const url = new URL(location.href);
    if (url.searchParams.get("download") !== "1") return;
    url.searchParams.delete("download");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    if (problems().length) {
      status("Your CV is saved in the browser where you built it. Open this link there, or build it here, then press Preview and download.", "");
      return;
    }
    openPreview();
  }

  // For tests: the layout and data helpers.
  window.ResumeBuilder = { buildPages, normalise, rich, plain, setFont, setSize, get cv() { return cv; }, set cv(v) { cv = normalise(v); } };
  document.addEventListener("DOMContentLoaded", start);
})();
