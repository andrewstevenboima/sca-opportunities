/* Frozen banner: the page banner stays under the menu as a slim bar
   once you scroll past it, and opens out again at the top.
   The banner is position: sticky with a negative top, so only its
   bottom strip (--bar-h) stays on screen; --p (0 to 1) tells the CSS
   how far it has collapsed so the full text can fade into the bar. */
(function () {
  var banner = document.querySelector("[data-freeze]");
  var header = document.querySelector(".site-header");
  if (!banner) return;
  var top = 0, height = 0, bar = 84;

  function headerOffset() {
    return header && getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
  }
  function update() {
    var travel = height - bar;
    var moved = Math.min(Math.max(top - banner.getBoundingClientRect().top, 0), travel);
    var p = travel > 0 ? moved / travel : 0;
    banner.style.setProperty("--p", p.toFixed(3));
    banner.classList.toggle("is-collapsed", p > 0.98);
  }
  function measure() {
    bar = parseFloat(getComputedStyle(banner).getPropertyValue("--bar-h")) || 84;
    height = banner.offsetHeight;
    top = headerOffset();
    banner.style.top = top + bar - height + "px";
    banner.classList.add("is-frozen");
    update();
  }
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", measure);
  if ("ResizeObserver" in window) new ResizeObserver(measure).observe(banner);
  measure();
})();
