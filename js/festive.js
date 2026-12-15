/* Festive touch: a string of small twinkling lights along the top of the
   page and a small greeting that can be closed. Removes itself after
   31 January 2027 (Kigali time). No libraries, no network requests. */
(function () {
  var END = Date.parse("2027-01-31T22:00:00Z"); // 1 Feb 2027 00:00 in Kigali
  if (Date.now() >= END || window.__scFestive) return; // run once, even if the page loads the script again
  window.__scFestive = true;
  var KEY = "sc_festive_greeting_closed_2027";
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var COLOURS = ["#C8102E", "#D4AF37", "#2F7D4A", "#1F6FB2", "#E07A1F"];

  var css = [
    ".scf-lights{position:fixed;top:0;left:0;right:0;height:16px;pointer-events:none;z-index:2147483000;overflow:hidden}",
    ".scf-lights svg{position:absolute;inset:0;width:100%;height:100%}",
    ".scf-bulb{position:absolute;top:0;width:5px;height:8px;border-radius:50% 50% 45% 45%;transform:translateX(-50%);box-shadow:0 0 5px 1px currentColor;background:currentColor}",
    ".scf-bulb::before{content:'';position:absolute;top:-2px;left:1px;width:3px;height:2px;border-radius:1px;background:#6b6b6b}",
    "@keyframes scf-tw{0%,100%{opacity:1}50%{opacity:.35}}",
    ".scf-anim .scf-bulb{animation:scf-tw 2.4s ease-in-out infinite}",
    ".scf-greet{position:fixed;box-sizing:border-box;border-radius:999px!important;left:16px;bottom:16px;z-index:2147483000;display:flex;align-items:center;gap:10px;max-width:calc(100vw - 32px);padding:10px 12px 10px 14px;border-radius:999px;background:#fff;color:#1a1a1a;border:1px solid rgba(0,0,0,.08);box-shadow:0 10px 30px -12px rgba(0,0,0,.35);font:500 13px/1.3 Inter,system-ui,sans-serif}",
    ".scf-greet b{font-weight:600}",
    ".scf-greet button{flex:none;width:24px;height:24px;border:0;border-radius:50%;background:transparent;color:#6b6b6b;font-size:16px;line-height:1;cursor:pointer}",
    ".scf-greet button:hover{background:rgba(0,0,0,.06)}",
    "@media (max-width:600px){.scf-greet{bottom:84px}}", // phones: sit above the chat button
    "@media (prefers-color-scheme:dark){.scf-greet{background:#1f1f1f;color:#f2f2f2;border-color:rgba(255,255,255,.12)}}"
  ].join("");

  function build() {
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    var wrap = document.createElement("div");
    wrap.className = "scf-lights" + (reduce ? "" : " scf-anim");
    wrap.setAttribute("aria-hidden", "true");
    document.body.appendChild(wrap);

    function draw() {
      var w = window.innerWidth, gap = w < 600 ? 34 : 44, n = Math.ceil(w / gap) + 1, sag = 3, path = "M0 2";
      wrap.innerHTML = "";
      for (var s = 0; s < n; s++) path += " Q " + (s * gap + gap / 2) + " " + (2 + sag * 2) + " " + ((s + 1) * gap) + " 2";
      wrap.innerHTML = '<svg viewBox="0 0 ' + w + ' 16" preserveAspectRatio="none"><path d="' + path + '" fill="none" stroke="#7a7a7a" stroke-width="1" opacity=".55"/></svg>';
      for (var i = 0; i < n; i++) {
        var b = document.createElement("span");
        b.className = "scf-bulb";
        b.style.left = (i * gap + gap / 2) + "px";
        b.style.top = (2 + sag) + "px";
        b.style.color = COLOURS[i % COLOURS.length];
        b.style.animationDelay = ((i * 0.37) % 2.4).toFixed(2) + "s";
        wrap.appendChild(b);
      }
    }
    draw();
    var t; window.addEventListener("resize", function () { clearTimeout(t); t = setTimeout(draw, 150); });

    var closed = false;
    try { closed = localStorage.getItem(KEY) === "1"; } catch (e) {}
    if (!closed) {
      var g = document.createElement("div");
      g.className = "scf-greet";
      g.setAttribute("role", "note");
      g.innerHTML = '<span aria-hidden="true">✨</span><span><b>Happy holidays</b> and a bright 2027 from Student Companion</span><button type="button" aria-label="Close greeting">×</button>';
      g.querySelector("button").onclick = function () {
        g.remove();
        try { localStorage.setItem(KEY, "1"); } catch (e) {}
      };
      document.body.appendChild(g);
    }
    // Take it down at the end date for a tab left open that long (timers cap at ~24 days).
    var left = END - Date.now();
    if (left < 2147483647) setTimeout(function () { wrap.remove(); var x = document.querySelector(".scf-greet"); if (x) x.remove(); }, left);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build); else build();
})();
