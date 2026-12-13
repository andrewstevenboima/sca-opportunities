/*
 * Home page monitor: plays the chat app the way a student meets it, the same
 * story as the monitor on studentcompanionai.rw. First the app's loading intro
 * (Imigongo diamonds, the book's pages, the logo and "Welcome to Student
 * Companion AI"), then a question about scholarships typed, sent and answered
 * step by step. The answer and the side panel list the scholarships closing
 * soonest, read live from the same feed as the opportunities page (the Sheet,
 * or opportunities.json when it can't be reached), so they never go stale.
 *
 * It plays only while the monitor is on screen. Visitors who ask for less
 * motion see the finished answer, still. Times are ms from the loop start.
 */
(function () {
  var stage = document.getElementById("ask-monitor-stage");
  if (!stage) return;

  var APP_WIDTH = 1040;
  var QUESTION = "Which scholarships can I apply for right now?";
  var T = { splashHide: 6800, splashGone: 7400, typeStart: 7900, perChar: 45 };
  T.sent = T.typeStart + QUESTION.length * T.perChar + 400;
  var ANSWER_START = T.sent + 1400;
  var STEPS = [0, 450, 850, 1250, 1750, 2250].map(function (d) { return ANSWER_START + d; });
  var LOOP = STEPS[5] + 6000;

  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  // The loading intro, as in the chat app's index.html.
  function splashHTML() {
    var words = "Welcome to Student Companion AI".split(" ");
    var n = 0;
    var welcome = words.map(function (w, wi) {
      var letters = w.split("").map(function (ch) {
        return '<i class="' + (wi === words.length - 1 ? "g" : "") + '" style="--n:' + n++ + '">' + esc(ch) + "</i>";
      }).join("");
      var space = wi < words.length - 1 ? '<i style="--n:' + n++ + '"> </i>' : "";
      return '<span class="w">' + letters + "</span>" + space;
    }).join("");
    var leaves = [
      ["a", "from your <em>university</em>", "Courses &amp; deadlines"],
      ["b", "Policies &amp; handbooks", "Campus life"],
      ["c", "Opportunities", "Careers &amp; scholarships"],
      ["d", "Your next step", "In <em>seconds.</em>"],
    ].map(function (l) {
      return '<div class="pcs-leaf ' + l[0] + '"><div class="f"><span class="pcs-txt">' + l[1] +
        '</span></div><div class="b"><span class="pcs-txt">' + l[2] + "</span></div></div>";
    }).join("");
    return '<div class="pcs-stage">' +
      [5, 4, 3, 2, 1].map(function (d) { return '<div class="pcs-dia d' + d + '"></div>'; }).join("") +
      '<div class="pcs-book">' +
      '<div class="pcs-page l"><span class="pcs-txt">Every answer</span></div>' +
      '<div class="pcs-page r"><span class="pcs-txt">Always <em>with you.</em></span></div>' +
      '<div class="pcs-spine"></div>' + leaves + "</div></div>" +
      '<div class="pcs-end"><img src="assets/splash-mark.png" alt="" /><p class="pcs-welcome">' + welcome + "</p></div>";
  }

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

  // "2027-01-08" (or a full ISO time, or "8 January 2027") -> {y, m, d}, else null.
  function dateParts(raw) {
    var s = String(raw || "").trim();
    var iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return { y: +iso[1], m: +iso[2] - 1, d: +iso[3] };
    if (/^rolling|annual|verify|until/i.test(s)) return null;
    var t = new Date(s);
    return isNaN(t.getTime()) ? null : { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
  }
  function key(p) { return p.y * 10000 + (p.m + 1) * 100 + p.d; }

  // Open listings with a deadline from today on, closest first.
  function upcoming(list) {
    var now = new Date();
    var today = key({ y: now.getFullYear(), m: now.getMonth(), d: now.getDate() });
    return list
      .filter(function (o) { return (o.status || "live").toLowerCase() === "live" && o.title; })
      .map(function (o) { return { o: o, p: dateParts(o.deadline) }; })
      .filter(function (x) { return x.p && key(x.p) >= today; })
      .sort(function (a, b) { return key(a.p) - key(b.p); });
  }
  // Shorter titles for the small screen: no "(…)" extras or " – " subtitles.
  function short(t) {
    var s = String(t).replace(/\s*\([^)]*\)/g, "").split(/\s+[–—]\s+/)[0].trim();
    return s || String(t);
  }
  function isScholarship(o) { return /scholar/i.test(o.category || ""); }
  function kind(o) { return String(o.category || "Opportunity").replace(/s$/, ""); }

  function fill(list) {
    var all = upcoming(list);
    var sch = all.filter(function (x) { return isScholarship(x.o); });
    var top = sch.slice(0, 3);
    // The panel: the next scholarships, then other open listings closing soon.
    var rest = sch.slice(3).concat(all.filter(function (x) { return !isScholarship(x.o); }));
    rest.sort(function (a, b) { return key(a.p) - key(b.p); });
    var side = rest.slice(0, 3);
    if (!top.length) return false;

    var words = ["", "This one is", "These two are", "These three are"];
    var items = top.map(function (x, i) {
      return '<li data-s="' + (i + 2) + '"><b>' + (i + 1) + "</b><span><strong>" + esc(short(x.o.title)) +
        "</strong>, closes " + x.p.d + " " + MONTHS[x.p.m] + ".</span></li>";
    }).join("");
    $("intro").textContent = words[top.length] + " open now, closest deadline first:";
    $("list").innerHTML = items;
    $("panel").innerHTML = side.map(function (x) {
      return '<div class="oi"><div class="dt">' + x.p.d + "<small>" + MONTHS[x.p.m].slice(0, 3).toUpperCase() +
        "</small></div><div><b>" + esc(short(x.o.title)) + "</b><p>" + esc(x.o.organization || "") +
        (x.o.organization ? " · " : "") + esc(kind(x.o)) + '</p><span class="vd">View details ↗</span></div></div>';
    }).join("");
    parts = Array.prototype.slice.call(stage.querySelectorAll("[data-s]"));
    return true;
  }

  // The same feed as the opportunities page: the Sheet, else the JSON copy.
  function load() {
    var live = typeof APPS_SCRIPT_URL === "string" && APPS_SCRIPT_URL && APPS_SCRIPT_URL.indexOf("REPLACE_") !== 0;
    function get(url) {
      return fetch(url).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (d) { return Array.isArray(d) ? d : (d && d.opportunities) || []; });
    }
    var json = function () { return get("opportunities.json"); };
    return (live ? get(APPS_SCRIPT_URL + "?action=opportunities").catch(json) : json())
      .then(function (list) { return fill(list) || json().then(fill); })
      .catch(function () { return false; });
  }

  var send = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';

  stage.innerHTML =
    '<i style="--s:140%;--b:16px;--c:var(--m-gold)"></i>' +
    '<i style="--s:112%;--b:9px;--c:var(--m-paper)"></i>' +
    '<i style="--s:86%;--b:18px;--c:var(--m-terracotta)"></i>' +
    '<div class="pc"><div class="pc-bezel"><div class="pc-screen"><div class="pc-app" style="visibility:hidden">' +
    '<div class="pcs" hidden></div>' +
    '<div class="top"><div class="tl"><img src="assets/logo.png" alt="" />Student Companion</div>' +
    '<div class="tt" data-m="title">Scholarships open now</div><div class="tr">Opportunities</div></div>' +
    '<div class="pc-band"></div>' +
    '<div class="body"><div class="sb">' +
    '<span class="newc">+ New chat</span><span class="lab">Recent</span>' +
    '<span class="it on" data-m="recent">Scholarships open now</span>' +
    '<span class="it" data-m="recent2">Internship CV feedback</span><span class="it">Fees deadline</span>' +
    '<span class="lab">Services</span>' +
    '<span class="sv" style="background:#E1E6EE;color:#23395B"><b>Careers</b> · opportunities</span>' +
    '<span class="sv" style="background:#F2DED6;color:#7E2F1E"><b>Resume builder</b> · write your CV</span>' +
    '<span class="sv" style="background:#F3E4C6;color:#7A4F0E"><b>KigaliHouz</b> · housing</span>' +
    '<span class="sv" style="background:#E0E8D6;color:#2F5428"><b>Itike</b> · travel</span>' +
    '<span class="grow"></span><span class="it">Settings</span>' +
    '<span class="me"><i>AK</i><span>Amina K.<small>Student</small></span></span></div>' +
    '<div class="mn"><div class="conv">' +
    '<div class="pc-hello" data-m="hello"><b>Good afternoon.</b><span>Ask about courses, deadlines, campus services or opportunities.</span></div>' +
    '<div class="q" data-m="q">' + esc(QUESTION) + "</div>" +
    '<div class="a" data-m="a"><img src="assets/logo.png" alt="" />' +
    '<div class="pc-dots" data-m="dots"><i></i><i></i><i></i></div>' +
    '<div data-m="ans">' +
    '<p data-s="1" data-m="intro"></p><ol data-m="list"></ol>' +
    '<div class="src" data-s="5"><span>SCA Opportunities</span><span>Verified listings</span></div>' +
    '<div class="human" data-s="6"><b>See every open scholarship</b>on career.studentcompanionai.rw</div>' +
    "</div></div></div>" +
    '<div class="comp"><span data-m="input">Ask a question...</span><span class="send" data-m="send">' + send + "</span></div>" +
    '<p class="disc">Answers can be wrong. Check important details with the relevant office.</p></div>' +
    '<div class="op"><div class="tabs"><b>Latest</b><span>Saved</span></div>' +
    '<div class="chips"><b>All</b><span>Scholarship</span><span>Internship</span><span>Job</span></div>' +
    '<div data-m="panel"></div>' +
    "</div></div></div></div></div>" +
    '<div class="pc-neck"></div><div class="pc-base"></div></div>';

  var screen = stage.querySelector(".pc-screen");
  var app = stage.querySelector(".pc-app");
  var splash = stage.querySelector(".pcs");
  var $ = function (k) { return stage.querySelector('[data-m="' + k + '"]'); };
  var parts = Array.prototype.slice.call(stage.querySelectorAll("[data-s]"));

  function fit() {
    app.style.transform = "scale(" + screen.clientWidth / APP_WIDTH + ")";
    app.style.visibility = "visible";
  }
  fit();
  if (window.ResizeObserver) new ResizeObserver(fit).observe(screen);

  function show(el, on) { el.style.display = on ? "" : "none"; }
  function appear(el, on) {
    if (on && !el.classList.contains("pc-in")) { el.classList.remove("pc-wait"); el.classList.add("pc-in"); }
    if (!on) { el.classList.remove("pc-in"); el.classList.add("pc-wait"); }
  }

  var lastSplash = -1;
  function render(t, loop) {
    // Intro: rebuilt each loop so its animations start again.
    if (t < T.splashGone) {
      if (lastSplash !== loop) { splash.innerHTML = splashHTML(); lastSplash = loop; }
      splash.hidden = false;
      splash.classList.toggle("pcs-hide", t >= T.splashHide);
    } else if (!splash.hidden) {
      splash.hidden = true;
      splash.innerHTML = "";
    }
    var sent = t >= T.sent;
    var typed = t < T.typeStart ? "" : QUESTION.slice(0, Math.floor((t - T.typeStart) / T.perChar));
    var step = STEPS.filter(function (s) { return t >= s; }).length;

    $("title").textContent = sent ? "Scholarships open now" : "New conversation";
    show($("recent"), sent);
    $("recent2").classList.toggle("on", !sent);
    show($("hello"), !sent);
    show($("q"), sent); appear($("q"), sent);
    show($("a"), sent); appear($("a"), sent);
    show($("dots"), sent && step === 0);
    show($("ans"), step > 0);
    parts.forEach(function (el) { appear(el, step >= +el.getAttribute("data-s")); });

    var input = $("input");
    var typing = typed && !sent;
    input.className = typing ? "pc-typed" : "";
    input.innerHTML = typing ? esc(typed) + '<i class="pc-caret"></i>' : "Ask a question...";
    $("send").classList.toggle("pc-ready", typed.length === QUESTION.length && !sent);
  }

  // Before it plays (and for less motion): the finished answer, once the
  // listings are in. With no open scholarship deadlines, the section hides.
  var section = stage.closest("section") || stage;
  load().then(function (ok) {
    if (!ok) { section.hidden = true; return; }
    render(LOOP - 1, -1);
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    play();
  });

  function play() {

  var timer = null, start = 0, loop = 0;
  function run() {
    start = performance.now();
    loop++;
    var shown = 0;
    timer = setInterval(function () {
      var e = performance.now() - start;
      var k = Math.floor(e / LOOP);
      if (k !== shown) { shown = k; loop++; }
      render(e % LOOP, loop);
    }, 50);
  }
  if (!window.IntersectionObserver) { run(); return; }
  new IntersectionObserver(function (entries) {
    var on = entries[0].isIntersecting;
    if (on && !timer) run();
    if (!on && timer) { clearInterval(timer); timer = null; }
  }, { threshold: 0.25 }).observe(screen);
  }
})();
