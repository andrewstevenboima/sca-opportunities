/* =============================================================
   SCA Opportunities — Frontend logic
   ============================================================= */

/* -------------------------------------------------------------
   CONFIG — replace with your deployed Apps Script Web App URL
   ------------------------------------------------------------- */
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbwKGV_1SxfLQmQNcNJihRi1FdSiS9mDGWBYdlVnbsiqYxXbUwIUPbVhU1bqOO7e3HdmVw/exec";

// Fallback: if the Apps Script URL is not set, load from local JSON
// so the site still works during initial setup.
const FALLBACK_JSON = "opportunities.json";

// TODO: auto-refresh hook — when you later add a GitHub Action or
// scheduled scraper that regenerates the Sheet, nothing needs to
// change here. The frontend always reads the latest rows.

// Opportunities are prioritized by how recently they were added to
// the platform. That relies on a "date_added" column existing in the
// Sheet (Code.gs passes any column through verbatim by header name —
// see getOpportunities() there) — accepts a couple of common aliases
// in case the column ends up named slightly differently. Rows without
// a parseable date sort after every dated row, in their original
// (Sheet) order, rather than being scattered randomly or crashing.
const RECENCY_FIELD_ALIASES = ["date_added", "posted_date", "date_posted", "added_at"];
function recencyTimestamp(o) {
  for (const field of RECENCY_FIELD_ALIASES) {
    if (o[field]) {
      const t = new Date(o[field]).getTime();
      if (!Number.isNaN(t)) return t;
    }
  }
  return -Infinity;
}
function sortByRecency(list) {
  // Array.prototype.sort is a stable sort in every modern engine, so
  // undated rows (all tied at -Infinity) keep their original relative
  // order instead of being shuffled.
  return [...list].sort((a, b) => recencyTimestamp(b) - recencyTimestamp(a));
}

/* -------------------------------------------------------------
   State
   ------------------------------------------------------------- */
const state = {
  all: [],              // full list of opportunities
  filtered: [],         // after filter/tab application
  category: "All",
  search: "",
  location: "",
  country: "",          // NEW: country substring filter (from marquee)
  suggestedCountry: "", // the student's profile country, offered as a filter
  year: "",
  remoteOnly: false,
  openOnly: true,       // closed opportunities are hidden unless asked for
  sort: "newest",       // newest | closing | az
  view: "list",         // list | cards (remembered per browser)
  page: 0,              // which page of `filtered` is showing (0-based)
  bookmarks: new Set(), // in-memory bookmarks for the session
};

// Opportunities are shown a page at a time: with hundreds of listings,
// rendering them all made the page tens of thousands of pixels tall.
const PAGE_SIZE = 10;
try {
  const savedView = localStorage.getItem("sca-opp-view");
  if (savedView === "list" || savedView === "cards") state.view = savedView;
} catch (_) { /* storage unavailable: keep the default */ }

/* -------------------------------------------------------------
   DOM refs
   ------------------------------------------------------------- */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const grid = $("#opp-grid");
const empty = $("#opp-empty");
const errorEl = $("#opp-error");
const resultsCount = $("#results-count");
const bookmarkChip = $("#bookmark-chip");
const bookmarkCount = $("#bookmark-count");
const statCount = $("#stat-count");
const statUpdated = $("#stat-updated");

/* -------------------------------------------------------------
   Init
   ------------------------------------------------------------- */
let currentUserId = null;

document.addEventListener("DOMContentLoaded", async () => {
  // Update footer year on all pages
  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  // Wire mobile nav (all pages)
  wireMobileNav();

  // Wire the header dropdowns: Explore, Community (all pages)
  wireNavDropdown();

  // Toggle "Log In" / "My Account" nav links (all pages)
  wireAuthNav();

  // Notification bell (all pages)
  wireNotifications();

  // Install-as-app prompt + offline support (all pages)
  registerServiceWorker();
  wireInstallPrompt();

  // Confirmation-link redirects can land on any page depending on the
  // Supabase project's configured Site URL, so this check (and the
  // flag it reads) has to run globally rather than on one page.
  if (window.SCA && window.SCA.justConfirmedEmail) {
    showToast("Email confirmed. You're all set, welcome to SCA Opportunities.");
    history.replaceState(null, "", window.location.pathname);
  }

  // Only wire opportunities logic if this page has the grid
  if (document.getElementById("opp-grid")) {
    await hydrateBookmarksFromAccount();
    await applyProfileCountryDefault();
    wireEvents();
    applyURLParams();
    loadOpportunities();
  }

  // Homepage-only, but harmless (no-ops) on every other page since
  // each checks for its own element before doing anything.
  wireAnnouncementBar();
  loadHomepagePreview();
  wireScrollReveal();
  wireScrollIndicator();
});

// A single-post teaser pointing new/signed-out visitors toward the
// Common Room. Dismissal is remembered per-post (in localStorage) so
// closing it doesn't hide the NEXT new post too.
async function wireAnnouncementBar() {
  const bar = document.getElementById("announcement-bar");
  const link = document.getElementById("announcement-link");
  const closeBtn = document.getElementById("announcement-close");
  if (!bar || !window.SCA || !window.SCA.ready) return;

  let post;
  try {
    post = await window.SCA.getLatestPostTeaser();
  } catch (err) {
    return;
  }
  if (!post) return;

  let dismissedId = null;
  try {
    dismissedId = localStorage.getItem("sca_announcement_dismissed");
  } catch (err) {
    // Non-fatal — worst case the bar just isn't dismissible this session.
  }
  if (dismissedId === post.id) return;

  link.textContent = `New in the Common Room: "${post.title}" — join the discussion →`;
  link.href = `community.html?post=${encodeURIComponent(post.id)}`;
  bar.hidden = false;

  closeBtn.addEventListener("click", () => {
    bar.hidden = true;
    try {
      localStorage.setItem("sca_announcement_dismissed", post.id);
    } catch (err) {
      // Non-fatal.
    }
  });
}

// Homepage "Live right now" strip — reuses the same opportunities
// feed and live-status filter as opportunities.html, just capped to
// a handful of picks.
async function loadHomepagePreview() {
  const section = document.getElementById("home-preview");
  const grid = document.getElementById("home-preview-grid");
  if (!section || !grid) return;

  try {
    let data;
    const url =
      typeof APPS_SCRIPT_URL !== "undefined" && APPS_SCRIPT_URL && !APPS_SCRIPT_URL.startsWith("REPLACE_")
        ? `${APPS_SCRIPT_URL}?action=opportunities`
        : "opportunities.json";
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (fetchErr) {
      const res = await fetch("opportunities.json");
      data = await res.json();
    }

    const list = sortByRecency(
      (Array.isArray(data) ? data : data.opportunities || []).filter(
        (o) => (o.status || "live").toLowerCase() === "live"
      )
    );
    const picks = list.slice(0, 4);
    if (!picks.length) return;

    grid.innerHTML = picks
      .map(
        (o) => `
      <article class="home-preview-card reveal">
        <span class="home-preview-cat">${escapeHTML(o.category || "Opportunity")}</span>
        <h3>${escapeHTML(o.title || "Untitled")}</h3>
        ${o.organization ? `<p>${escapeHTML(o.organization)}</p>` : ""}
        <a href="${safeHref(o.apply_link, "opportunities.html")}" target="_blank" rel="noopener" class="opp-apply">View details ↗</a>
      </article>
    `
      )
      .join("");
    section.hidden = false;
    wireScrollReveal();
  } catch (err) {
    // Non-fatal — the homepage works fine without this bonus section.
  }
}

// Fades/slides `.reveal` elements in as they scroll into view. Safe
// to call more than once (e.g. after the preview grid injects new
// `.reveal` cards) — already-observed elements just get skipped.
const revealObserver =
  "IntersectionObserver" in window
    ? new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              revealObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.15 }
      )
    : null;

function wireScrollReveal() {
  const items = document.querySelectorAll(".reveal:not(.is-visible)");
  if (!items.length) return;
  if (!revealObserver) {
    items.forEach((el) => el.classList.add("is-visible"));
    return;
  }
  items.forEach((el) => revealObserver.observe(el));
}

// A logged-in student's profile country is offered as a one-click
// filter ("Show only Rwanda"), never applied on its own: students see
// every opportunity until they choose to narrow it down.
async function applyProfileCountryDefault() {
  if (!currentUserId) return;
  try {
    const profile = await window.SCA.getProfile(currentUserId);
    const raw = String(profile?.country || "").trim().toLowerCase();
    const match = raw && COUNTRY_REGISTRY.find((c) =>
      c.name.toLowerCase() === raw || c.aliases.includes(raw));
    if (match) state.suggestedCountry = match.name;
  } catch (err) {
    // Not fatal: no suggestion if the profile fetch fails.
  }
}

// The "Show only <country>" button: shown when the student has a
// profile country that has opportunities and no country filter is on.
function updateNearMe() {
  const btn = document.getElementById("near-me");
  if (!btn) return;
  const c = state.suggestedCountry;
  const n = c ? (state.countryCounts || {})[c] || 0 : 0;
  const show = Boolean(c && n && !state.location && !state.country);
  btn.hidden = !show;
  if (show) btn.textContent = `Show only ${c} (${n})`;
}

// Show "My Account" instead of "Log In" once a Supabase session exists
function wireAuthNav() {
  const loginLink = document.getElementById("nav-login");
  const accountLink = document.getElementById("nav-account");
  const unreadBadge = document.getElementById("nav-unread-badge");
  if (!loginLink && !accountLink) return;
  if (!window.SCA || !window.SCA.ready) return; // Supabase not configured yet

  const paint = (session) => {
    const loggedIn = !!session;
    if (loginLink) loginLink.hidden = loggedIn;
    if (accountLink) accountLink.hidden = !loggedIn;
    if (unreadBadge && loggedIn) {
      window.SCA.unreadMessageCount(session.user.id)
        .then((count) => {
          unreadBadge.hidden = !count;
          unreadBadge.textContent = count > 9 ? "9+" : String(count);
        })
        .catch(() => {});
    } else if (unreadBadge) {
      unreadBadge.hidden = true;
    }
  };

  window.SCA.getSession().then(paint);
  window.SCA.onAuthChange(paint);
}

// Pull a logged-in student's saved opportunities from Supabase so
// their bookmark stars are correct on first render. Guests keep the
// existing session-only (in-memory) bookmark behaviour.
async function hydrateBookmarksFromAccount() {
  if (!window.SCA || !window.SCA.ready) return;
  const session = await window.SCA.getSession();
  if (!session) return;
  currentUserId = session.user.id;
  try {
    const bookmarks = await window.SCA.listBookmarks(currentUserId);
    bookmarks.forEach((b) => state.bookmarks.add(b.opportunity_id));
  } catch (err) {
    console.warn("[SCA] Couldn't load saved opportunities:", err.message);
  }
}

// Self-contained (inline-styled) so it renders correctly on any page
// regardless of which stylesheets that page happens to load.
function showToast(message) {
  const toast = document.createElement("div");
  toast.textContent = message;
  toast.setAttribute("role", "status");
  Object.assign(toast.style, {
    position: "fixed",
    bottom: "24px",
    left: "50%",
    transform: "translateX(-50%)",
    background: "#1A1A1A",
    color: "#FDFBF5",
    padding: "0.875rem 1.5rem",
    borderRadius: "999px",
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    fontSize: "0.9375rem",
    boxShadow: "0 12px 30px -12px rgba(0,0,0,0.4)",
    zIndex: "1000",
    maxWidth: "90vw",
    textAlign: "center",
  });
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 6000);
}

// Header dropdowns ("Explore", "Community"): click to open, click
// elsewhere or press Escape to close; opening one closes the others.
function wireNavDropdown() {
  const dropdowns = Array.from(document.querySelectorAll(".site-nav .nav-dropdown"));
  if (!dropdowns.length) return;
  const close = (d) => {
    d.classList.remove("is-open");
    const t = d.querySelector(".nav-dropdown-toggle");
    if (t) t.setAttribute("aria-expanded", "false");
  };

  dropdowns.forEach((dropdown) => {
    const toggle = dropdown.querySelector(".nav-dropdown-toggle");
    if (!toggle) return;
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      dropdowns.filter((d) => d !== dropdown).forEach(close);
      const isOpen = dropdown.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(isOpen));
    });
  });

  document.addEventListener("click", (e) => {
    dropdowns.forEach((d) => { if (!d.contains(e.target)) close(d); });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") dropdowns.forEach(close);
  });
}

// Share menu — used for profiles, posts, and comments. Tries the
// device's native share sheet first (WhatsApp, Messages, etc. all
// show up there automatically on mobile); falls back to a small
// custom menu with direct platform links + copy-link on browsers
// that don't support navigator.share (most desktop browsers).
function shareContent(trigger, { url, text }) {
  // Phones and tablets: the system share sheet (it has its own Copy).
  // Computers get our menu, so Copy link is always one click away; the
  // system sheet (AirDrop, Mail, ...) stays available under "More options".
  const touchFirst = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  if (navigator.share && touchFirst) {
    navigator.share({ text, url }).catch(() => {});
    return;
  }

  document.querySelectorAll(".share-menu").forEach((el) => el.remove());

  const menu = document.createElement("div");
  menu.className = "share-menu";
  const links = [
    { label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(text + " " + url)}` },
    { label: "X (Twitter)", href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}` },
    { label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
    { label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}` },
  ];
  menu.innerHTML =
    `<button type="button" class="share-menu-copy">Copy link</button>` +
    links.map((l) => `<a href="${l.href}" target="_blank" rel="noopener">${l.label}</a>`).join("") +
    (navigator.share ? `<button type="button" class="share-menu-more">More options…</button>` : "");

  document.body.appendChild(menu);
  const rect = trigger.getBoundingClientRect();
  // Open upwards when there isn't room below the button.
  const below = rect.bottom + 6;
  const fitsBelow = below + menu.offsetHeight <= window.innerHeight - 8;
  menu.style.top = `${fitsBelow ? below : Math.max(8, rect.top - menu.offsetHeight - 6)}px`;
  menu.style.left = `${Math.min(rect.left, window.innerWidth - 200)}px`;

  menu.querySelector(".share-menu-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied.");
    } catch (err) {
      showToast("Couldn't copy the link.");
    }
    menu.remove();
  });

  const more = menu.querySelector(".share-menu-more");
  if (more) more.addEventListener("click", () => {
    menu.remove();
    navigator.share({ text, url }).catch(() => {});
  });

  menu.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => menu.remove()));

  setTimeout(() => {
    document.addEventListener("click", function onDocClick(e) {
      if (!menu.contains(e.target) && e.target !== trigger) {
        menu.remove();
        document.removeEventListener("click", onDocClick);
      }
    });
  }, 0);
}

// Notification bell — @mentions from the Common Room. Runs on every
// page since a mention can happen while the recipient is anywhere
// on the site, not just on community.html.
function wireNotifications() {
  const bell = document.getElementById("notif-bell");
  const toggle = document.getElementById("notif-bell-toggle");
  const badge = document.getElementById("notif-unread-badge");
  const list = document.getElementById("notif-list");
  const empty = document.getElementById("notif-empty");
  const markAllBtn = document.getElementById("notif-mark-all-read");
  if (!bell || !window.SCA || !window.SCA.ready) return;

  const profileCache = new Map();
  async function getActor(userId) {
    if (profileCache.has(userId)) return profileCache.get(userId);
    try {
      const profile = await window.SCA.getPublicProfile(userId);
      profileCache.set(userId, profile);
      return profile;
    } catch (err) {
      return null;
    }
  }

  function messageFor(n, rawActorName) {
    // rawActorName is another student's full_name — free text they
    // chose at signup, not app-controlled — so it must be escaped
    // before landing in the innerHTML this feeds below, same as
    // every other rendering of a student's name in this app.
    const actorName = escapeHTML(rawActorName);
    switch (n.type) {
      case "mention_post":
        return `${actorName} mentioned you in a post`;
      case "mention_comment":
        return `${actorName} mentioned you in a comment`;
      case "mention_all_post":
        return `${actorName} mentioned everyone in a post`;
      case "mention_all_comment":
        return `${actorName} mentioned everyone in a comment`;
      case "companion_added":
        return `${actorName} added you as a Companion`;
      default:
        return `${actorName} mentioned you`;
    }
  }

  function formatNotifTime(iso) {
    const d = new Date(iso);
    return (
      d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) +
      " · " +
      d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    );
  }

  async function loadNotifications(userId) {
    let notifications;
    try {
      notifications = await window.SCA.listNotifications(userId);
    } catch (err) {
      list.innerHTML = "";
      empty.hidden = false;
      empty.textContent = "Couldn't load notifications.";
      return;
    }
    if (!notifications.length) {
      list.innerHTML = "";
      empty.hidden = false;
      empty.textContent = "No notifications yet.";
      return;
    }
    empty.hidden = true;
    list.innerHTML = "";
    for (const n of notifications) {
      const actor = await getActor(n.actor_id);
      const item = document.createElement("button");
      item.type = "button";
      item.className = "notif-item" + (n.read_at ? "" : " is-unread");
      item.innerHTML = `
        ${messageFor(n, actor?.full_name || "A student")}
        <span class="notif-item-time">${formatNotifTime(n.created_at)}</span>
      `;
      item.addEventListener("click", async () => {
        if (!n.read_at) {
          try {
            await window.SCA.markNotificationRead(n.id);
          } catch (err) {
            // Non-fatal — the notification still opens either way.
          }
        }
        if (n.type === "companion_added") {
          window.location.href = `member.html?id=${encodeURIComponent(n.actor_id)}`;
        } else {
          window.location.href = n.post_id
            ? `community.html?post=${encodeURIComponent(n.post_id)}`
            : "community.html";
        }
      });
      list.appendChild(item);
    }
  }

  async function refreshBadge(userId) {
    try {
      const count = await window.SCA.unreadNotificationCount(userId);
      badge.hidden = !count;
      badge.textContent = count > 9 ? "9+" : String(count);
    } catch (err) {
      // Non-fatal — leave the badge at its previous state.
    }
  }

  window.SCA.getSession().then((session) => {
    if (!session) return;
    bell.hidden = false;
    refreshBadge(session.user.id);

    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = bell.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) loadNotifications(session.user.id);
    });

    document.addEventListener("click", (e) => {
      if (!bell.contains(e.target)) {
        bell.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        bell.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      }
    });

    if (markAllBtn) {
      markAllBtn.addEventListener("click", async () => {
        try {
          await window.SCA.markAllNotificationsRead(session.user.id);
          list.querySelectorAll(".notif-item.is-unread").forEach((el) => el.classList.remove("is-unread"));
          refreshBadge(session.user.id);
        } catch (err) {
          alert("Couldn't mark notifications as read.");
        }
      });
    }
  });
}

/* -------------------------------------------------------------
   Install-as-app + offline support
   ------------------------------------------------------------- */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Non-fatal — the site still works fully without offline support.
    });
  });
}

const INSTALL_DISMISS_KEY = "sca-install-dismissed-at";
const INSTALL_DISMISS_COOLDOWN_DAYS = 14;

function isRunningStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true // iOS Safari's own flag
  );
}

function recentlyDismissedInstallPrompt() {
  try {
    const dismissedAt = Number(localStorage.getItem(INSTALL_DISMISS_KEY));
    if (!dismissedAt) return false;
    const daysSince = (Date.now() - dismissedAt) / (1000 * 60 * 60 * 24);
    return daysSince < INSTALL_DISMISS_COOLDOWN_DAYS;
  } catch (err) {
    return false;
  }
}

function markInstallPromptDismissed() {
  try {
    localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
  } catch (err) {
    // Non-fatal — worst case the banner just reappears next visit.
  }
}

function showInstallBanner({ title, sub, actionLabel, onAction }) {
  if (document.querySelector(".install-banner")) return; // already showing

  const banner = document.createElement("div");
  banner.className = "install-banner";
  banner.innerHTML = `
    <img src="assets/icon-192.png" alt="" class="install-banner-icon" />
    <div class="install-banner-body">
      <p class="install-banner-title">${escapeHTML(title)}</p>
      <p class="install-banner-sub">${escapeHTML(sub)}</p>
    </div>
    <div class="install-banner-actions">
      ${actionLabel ? `<button type="button" class="install-banner-btn">${escapeHTML(actionLabel)}</button>` : ""}
      <button type="button" class="install-banner-close" aria-label="Dismiss">✕</button>
    </div>
  `;
  document.body.appendChild(banner);

  if (actionLabel) {
    banner.querySelector(".install-banner-btn").addEventListener("click", onAction);
  }
  banner.querySelector(".install-banner-close").addEventListener("click", () => {
    markInstallPromptDismissed();
    banner.remove();
  });

  return banner;
}

// Chrome/Edge/Android (and desktop Chrome) fire beforeinstallprompt
// when their own installability heuristics are met; iOS never fires
// it at all — "Add to Home Screen" only exists as a manual step from
// the Share sheet — so it gets its own instructional banner below.
function wireInstallPrompt() {
  if (isRunningStandalone() || recentlyDismissedInstallPrompt()) return;

  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    showInstallBanner({
      title: "Install SCA Opportunities",
      sub: "Add it to your home screen for one-tap access, even offline.",
      actionLabel: "Install",
      onAction: async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice;
        deferredPrompt = null;
        document.querySelector(".install-banner")?.remove();
      },
    });
  });

  window.addEventListener("appinstalled", () => {
    document.querySelector(".install-banner")?.remove();
    markInstallPromptDismissed();
  });

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    showInstallBanner({
      title: "Install SCA Opportunities",
      sub: "Tap the Share icon below, then “Add to Home Screen.”",
      actionLabel: "Got it",
      onAction: () => {
        markInstallPromptDismissed();
        document.querySelector(".install-banner")?.remove();
      },
    });
  }
}

// Mobile hamburger toggle
function wireMobileNav() {
  const toggle = document.getElementById("nav-toggle");
  const nav = document.getElementById("site-nav");
  const backdrop = document.getElementById("nav-backdrop");
  const closeBtn = document.getElementById("nav-drawer-close");
  if (!toggle || !nav) return;

  function openDrawer() {
    nav.classList.add("is-open");
    toggle.setAttribute("aria-expanded", "true");
    if (backdrop) backdrop.classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeDrawer() {
    nav.classList.remove("is-open");
    toggle.setAttribute("aria-expanded", "false");
    if (backdrop) backdrop.classList.remove("is-open");
    document.body.style.overflow = "";
  }

  toggle.addEventListener("click", () => {
    if (nav.classList.contains("is-open")) closeDrawer();
    else openDrawer();
  });

  if (backdrop) backdrop.addEventListener("click", closeDrawer);
  if (closeBtn) closeBtn.addEventListener("click", closeDrawer);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });

  // Closing on link click matters here since the drawer is a fixed
  // overlay now, not an inline panel — without this it would still
  // be sitting open (mid-transition) during the page navigation.
  nav.querySelectorAll("a").forEach((a) => a.addEventListener("click", closeDrawer));
}

// Apply ?filter=X or ?country=X from URL on page load
function applyURLParams() {
  const params = new URLSearchParams(window.location.search);
  const filterParam = params.get("filter");
  const countryParam = params.get("country");
  const searchParam = params.get("search");

  if (filterParam) {
    state.category = filterParam;
    document.querySelectorAll(".tab").forEach((t) => {
      const active = t.dataset.category === filterParam;
      t.classList.toggle("is-active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  if (countryParam) {
    state.country = countryParam;
    const pillWrap = document.getElementById("country-pill-wrap");
    const pillName = document.getElementById("country-pill-name");
    if (pillWrap && pillName) {
      pillName.textContent = countryParam;
      pillWrap.hidden = false;
    }
  }

  if (searchParam) {
    const searchEl = document.getElementById("filter-search");
    if (searchEl) {
      searchEl.value = searchParam;
      state.search = searchParam;
    }
  }
}

/* -------------------------------------------------------------
   Data loading
   ------------------------------------------------------------- */
async function loadOpportunities() {
  try {
    let data = null;

    if (APPS_SCRIPT_URL && !APPS_SCRIPT_URL.startsWith("REPLACE_")) {
      // Live mode — try Apps Script first, gracefully fall back to local JSON
      try {
        const res = await fetch(`${APPS_SCRIPT_URL}?action=opportunities`, {
          method: "GET",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      } catch (fetchErr) {
        console.info("[SCA] Apps Script fetch failed, falling back to local JSON:", fetchErr.message);
        const res = await fetch(FALLBACK_JSON);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }
    } else {
      // Dev mode — load from local JSON
      const res = await fetch(FALLBACK_JSON);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    }

    // Accept either { opportunities: [...], updated: "..." } or a raw array
    const list = Array.isArray(data) ? data : data.opportunities || [];
    const updated = Array.isArray(data) ? null : data.updated;

    state.all = sortByRecency(list.filter((o) => (o.status || "live").toLowerCase() === "live"));

    // Update hero stats (only present on homepage — safe null-check)
    if (statCount) statCount.textContent = state.all.length;
    if (statUpdated) statUpdated.textContent = formatUpdated(updated);

    buildCountryIndex();
    paintLiveCounts(state.all.length);
    populateLocationFilter();

    applyFilters();
    showSharedOpportunity();
  } catch (err) {
    console.error("[SCA] Failed to load opportunities:", err);
    showError();
  }
}

function showError() {
  grid.setAttribute("aria-busy", "false");
  grid.hidden = true;
  empty.hidden = true;
  errorEl.hidden = false;
  resultsCount.textContent = "";
  statCount.textContent = "—";
}

/* -------------------------------------------------------------
   Filtering + rendering
   ------------------------------------------------------------- */

/* ============================================================
   MATCHING ENGINE  (v5)
   Country registry with aliases + word-boundary matching,
   and tokenised AND search across all meaningful fields.
   ============================================================ */

const COUNTRY_REGISTRY = [
  { name: "Rwanda",          flag: "\u{1F1F7}\u{1F1FC}", aliases: ["rwanda","rwandan","kigali","huye","musanze","butare"] },
  { name: "Sierra Leone",    flag: "\u{1F1F8}\u{1F1F1}", aliases: ["sierra leone","sierra leonean","freetown","kono","koidu","makeni","njala","bo district"] },
  { name: "Kenya",           flag: "\u{1F1F0}\u{1F1EA}", aliases: ["kenya","kenyan","nairobi","mombasa","kisumu","kwale"] },
  { name: "Nigeria",         flag: "\u{1F1F3}\u{1F1EC}", aliases: ["nigeria","nigerian","lagos","abuja","ibadan"] },
  { name: "Ghana",           flag: "\u{1F1EC}\u{1F1ED}", aliases: ["ghana","ghanaian","accra","kumasi","legon"] },
  { name: "South Africa",    flag: "\u{1F1FF}\u{1F1E6}", aliases: ["south africa","south african","johannesburg","pretoria","cape town","durban"] },
  { name: "Uganda",          flag: "\u{1F1FA}\u{1F1EC}", aliases: ["uganda","ugandan","kampala","makerere"] },
  { name: "Ethiopia",        flag: "\u{1F1EA}\u{1F1F9}", aliases: ["ethiopia","ethiopian","addis ababa"] },
  { name: "Egypt",           flag: "\u{1F1EA}\u{1F1EC}", aliases: ["egypt","egyptian","cairo"] },
  { name: "Morocco",         flag: "\u{1F1F2}\u{1F1E6}", aliases: ["morocco","moroccan","rabat","casablanca"] },
  { name: "Senegal",         flag: "\u{1F1F8}\u{1F1F3}", aliases: ["senegal","senegalese","dakar"] },
  { name: "Tanzania",        flag: "\u{1F1F9}\u{1F1FF}", aliases: ["tanzania","tanzanian","dar es salaam","zanzibar","dodoma"] },
  { name: "Cameroon",        flag: "\u{1F1E8}\u{1F1F2}", aliases: ["cameroon","cameroonian","yaound","douala"] },
  { name: "Côte d'Ivoire", flag: "\u{1F1E8}\u{1F1EE}", aliases: ["ivoire","ivory coast","ivorian","abidjan"] },
  { name: "Liberia",         flag: "\u{1F1F1}\u{1F1F7}", aliases: ["liberia","liberian","monrovia"] },
  { name: "Zambia",          flag: "\u{1F1FF}\u{1F1F2}", aliases: ["zambia","zambian","lusaka"] },
  { name: "Zimbabwe",        flag: "\u{1F1FF}\u{1F1FC}", aliases: ["zimbabwe","zimbabwean","harare"] },
  { name: "Botswana",        flag: "\u{1F1E7}\u{1F1FC}", aliases: ["botswana","gaborone"] },
  { name: "Togo",            flag: "\u{1F1F9}\u{1F1EC}", aliases: ["togo","togolese","lomé","lome"] },
  { name: "Mauritius",       flag: "\u{1F1F2}\u{1F1FA}", aliases: ["mauritius","mauritian","port louis"] },
  { name: "Mozambique",      flag: "\u{1F1F2}\u{1F1FF}", aliases: ["mozambique","mozambican","maputo"] },
  { name: "Malawi",          flag: "\u{1F1F2}\u{1F1FC}", aliases: ["malawi","malawian","lilongwe","blantyre"] },
  { name: "The Gambia",      flag: "\u{1F1EC}\u{1F1F2}", aliases: ["gambia","gambian","banjul"] },
  { name: "Burkina Faso",    flag: "\u{1F1E7}\u{1F1EB}", aliases: ["burkina","burkinab","ouagadougou","bobo-dioulasso"] },
  { name: "DR Congo",        flag: "\u{1F1E8}\u{1F1E9}", aliases: ["democratic republic of the congo","dr congo","drc","kinshasa","goma","bukavu","beni","lubumbashi"] },
  { name: "Burundi",         flag: "\u{1F1E7}\u{1F1EE}", aliases: ["burundi","burundian","bujumbura"] },
  { name: "Chad",           flag: "\u{1F1F9}\u{1F1E9}", aliases: ["chad","chadian","n'djamena","ndjamena"] },
  { name: "Libya",           flag: "\u{1F1F1}\u{1F1FE}", aliases: ["libya","libyan","tripoli"] },
  { name: "Sudan",           flag: "\u{1F1F8}\u{1F1E9}", aliases: ["sudan","sudanese","khartoum","kassala"] },
  { name: "South Sudan",     flag: "\u{1F1F8}\u{1F1F8}", aliases: ["south sudan","juba"] },
  { name: "Mauritania",      flag: "\u{1F1F2}\u{1F1F7}", aliases: ["mauritania","nouakchott"] },
  { name: "Namibia",         flag: "\u{1F1F3}\u{1F1E6}", aliases: ["namibia","namibian","windhoek"] },
  { name: "Benin",           flag: "\u{1F1E7}\u{1F1EF}", aliases: ["benin","cotonou","porto-novo"] },
  { name: "Mali",            flag: "\u{1F1F2}\u{1F1F1}", aliases: ["mali","malian","bamako"] },
  { name: "Guinea",          flag: "\u{1F1EC}\u{1F1F3}", aliases: ["guinea","conakry"] },
  { name: "Somalia",         flag: "\u{1F1F8}\u{1F1F4}", aliases: ["somalia","somali","mogadishu"] },
  { name: "Tunisia",         flag: "\u{1F1F9}\u{1F1F3}", aliases: ["tunisia","tunisian","tunis"] },
  { name: "Algeria",         flag: "\u{1F1E9}\u{1F1FF}", aliases: ["algeria","algerian","algiers"] },
];

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// Fields a country can legitimately appear in.
function countryHaystack(o) {
  return [o.location, o.eligibility_nationality, o.title, o.tags, o.organization]
    .filter(Boolean).join(" ").toLowerCase();
}

// Full-text haystack for search.
function searchHaystack(o) {
  return [o.title, o.organization, o.description, o.tags, o.field,
          o.location, o.eligibility_nationality, o.eligibility_year, o.category]
    .filter(Boolean).join(" ").toLowerCase();
}

// Which countries does this opportunity belong to?
function countriesFor(o) {
  let hay = countryHaystack(o);
  const found = new Set();

  // Disambiguate "South Sudan" before testing "Sudan".
  if (/\bsouth sudan\b/.test(hay)) {
    found.add("South Sudan");
    hay = hay.replace(/\bsouth sudan\b/g, " ");
  }

  COUNTRY_REGISTRY.forEach((c) => {
    if (c.name === "South Sudan") return;
    const hit = c.aliases.some((a) => new RegExp("\\b" + escapeRe(a), "i").test(hay));
    if (hit) found.add(c.name);
  });
  return [...found];
}

// Build once after data loads.
function buildCountryIndex() {
  state.countryCounts = {};
  state.all.forEach((o) => {
    o._countries = countriesFor(o);
    o._search = searchHaystack(o);
    o._countries.forEach((c) => {
      state.countryCounts[c] = (state.countryCounts[c] || 0) + 1;
    });
  });
}

// Tokenised AND search — every word must appear somewhere.
function matchesSearch(o, tokens) {
  const hay = o._search || searchHaystack(o);
  return tokens.every((t) => hay.includes(t));
}

function applyFilters() {
  updateNearMe();
  const q = state.search.trim().toLowerCase();

  // Every filter except the category tab, so each tab can show how many
  // opportunities it would have with the current search and filters.
  const base = state.all.filter((o) => {

    // Country dropdown and country ribbon share one index.
    if (state.location && !(o._countries || []).includes(state.location)) return false;

    if (state.country && !(o._countries || []).includes(state.country)) return false;

    if (state.year) {
      const eligs = (o.eligibility_year || "").split(/[,/]/).map((s) => s.trim());
      if (!eligs.includes(state.year) && !eligs.includes("Any")) return false;
    }

    if (state.remoteOnly) {
      const r = String(o.remote || "").toLowerCase();
      if (r !== "yes" && r !== "true" && r !== "1") return false;
    }

    if (state.openOnly) {
      if (isDeadlinePassed(o.deadline)) return false;
    }

    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      if (!matchesSearch(o, tokens)) return false;
    }

    return true;
  });
  state.base = base;
  state.filtered = base.filter((o) => state.category === "All" || o.category === state.category);

  sortFiltered();
  state.page = 0;
  renderGrid();
  updateTabCounts();
  updateFilterBadge();
}

function sortFiltered() {
  if (state.sort === "closing") {
    // Dated deadlines soonest first; rolling or undated ones after them.
    const key = (o) => {
      const d = parseDeadline(o.deadline);
      return d ? d.getTime() : Number.MAX_SAFE_INTEGER;
    };
    state.filtered.sort((a, b) => key(a) - key(b));
  } else if (state.sort === "az") {
    state.filtered.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  } else {
    state.filtered = sortByRecency(state.filtered);
  }
}

// How many filters beyond the defaults are on: shown on the mobile
// "Filters" button so a collapsed panel never hides an active filter.
function updateFilterBadge() {
  const badge = document.getElementById("filters-active-count");
  if (!badge) return;
  const n = [state.location, state.country, state.year, state.remoteOnly, !state.openOnly].filter(Boolean).length;
  badge.textContent = n ? String(n) : "";
  badge.hidden = n === 0;
}

// Compute count of opportunities per category and inject into tab labels
function updateTabCounts() {
  const pool = state.base || state.all;
  const counts = { All: pool.length };
  pool.forEach((o) => {
    const c = o.category || "Other";
    counts[c] = (counts[c] || 0) + 1;
  });

  $$(".tab").forEach((btn) => {
    const cat = btn.dataset.category;
    const count = counts[cat] || 0;
    // Reset content so we don't duplicate the count on re-renders
    const label = btn.dataset.label || btn.textContent.replace(/\s*\(\d+\)$/, "").trim();
    btn.dataset.label = label;
    btn.innerHTML = `${escapeHTML(label)} <span class="tab-count">${count}</span>`;
  });
}

function renderGrid() {
  grid.setAttribute("aria-busy", "false");
  errorEl.hidden = true;
  grid.classList.toggle("is-list", state.view === "list");

  const total = state.filtered.length;
  resultsCount.textContent = `${total} ${total === 1 ? "opportunity" : "opportunities"}`;

  if (total === 0) {
    grid.innerHTML = "";
    grid.hidden = true;
    empty.hidden = false;
    updatePager();
    return;
  }

  grid.hidden = false;
  empty.hidden = true;
  const pages = Math.ceil(total / PAGE_SIZE);
  state.page = Math.min(Math.max(state.page, 0), pages - 1);
  const from = state.page * PAGE_SIZE;
  grid.innerHTML = state.filtered.slice(from, from + PAGE_SIZE).map((o, i) => cardHTML(o, i)).join("");
  updatePager();
}

// Go to a page: 10 opportunities at a time (1-10, 11-20, ...), then back
// to the top of the results so the first one on the new page is in view.
function goToPage(page) {
  const pages = Math.ceil(state.filtered.length / PAGE_SIZE);
  const next = Math.min(Math.max(page, 0), pages - 1);
  if (next === state.page) return;
  state.page = next;
  renderGrid();
  const top = document.querySelector(".results-header") || grid;
  top.scrollIntoView({ behavior: "smooth", block: "start" });
  const first = grid.querySelector(".oc .oc-title");
  if (first) first.focus({ preventScroll: true });
}

// Page numbers to show: the first, the last, and the ones around the
// current page, with gaps ("…") between them.
function pageList(current, pages) {
  const keep = new Set([0, pages - 1, current - 1, current, current + 1]);
  const list = [];
  for (let i = 0; i < pages; i++) {
    if (keep.has(i)) list.push(i);
    else if (list[list.length - 1] !== "gap") list.push("gap");
  }
  return list;
}

function updatePager() {
  const wrap = document.getElementById("opp-more");
  if (!wrap) return;
  const total = state.filtered.length;
  const pages = Math.ceil(total / PAGE_SIZE);
  wrap.hidden = total === 0;
  if (!total) return;
  const from = state.page * PAGE_SIZE;
  const to = Math.min(from + PAGE_SIZE, total);
  const showing = document.getElementById("opp-showing");
  if (showing) showing.textContent = `Showing ${from + 1}–${to} of ${total}`;
  const nav = document.getElementById("opp-pager");
  if (!nav) return;
  nav.hidden = pages <= 1;
  if (pages <= 1) { nav.innerHTML = ""; return; }
  const atStart = state.page === 0;
  const atEnd = state.page === pages - 1;
  nav.innerHTML =
    `<button type="button" class="pager-btn pager-step" data-page="${state.page - 1}" ${atStart ? "disabled" : ""}>‹ Previous</button>` +
    `<span class="pager-pages">` +
    pageList(state.page, pages).map((p) =>
      p === "gap"
        ? `<span class="pager-gap" aria-hidden="true">…</span>`
        : `<button type="button" class="pager-btn pager-num${p === state.page ? " is-current" : ""}" data-page="${p}"` +
          `${p === state.page ? ' aria-current="page"' : ""} aria-label="Page ${p + 1}">${p + 1}</button>`
    ).join("") +
    `</span>` +
    `<button type="button" class="pager-btn pager-step" data-page="${state.page + 1}" ${atEnd ? "disabled" : ""}>Next ›</button>`;
}

/* -------------------------------------------------------------
   Share one opportunity: opportunities.html?o=<id>&t=<title> opens the
   list on the page that holds it and highlights it. The title is in the
   link too because a few opportunities share an id.
   ------------------------------------------------------------- */
function slugify(text) {
  return String(text || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

function opportunityLink(o, id) {
  const url = new URL("opportunities.html", window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("o", id);
  url.searchParams.set("t", slugify(o.title));
  return url.toString();
}

function shareOpportunity(btn) {
  const id = btn.dataset.shareId;
  const card = btn.closest(".oc");
  const title = card ? card.querySelector(".oc-title")?.textContent.trim() : "";
  const o = state.filtered.find((x, i) => String(x.id || `${x.title}-${i}`) === id && (!title || x.title === title))
    || state.all.find((x) => String(x.id || "") === id) || { title };
  const deadline = o.deadline && !/until|rolling|open/i.test(o.deadline) ? ` Deadline: ${o.deadline}.` : "";
  const text = `${o.title || "An opportunity"}${o.organization ? ` (${o.organization})` : ""}.${deadline} Found on SCA Opportunities:`;
  shareContent(btn, { url: opportunityLink(o, id), text });
}

function showSharedOpportunity() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("o");
  if (!id) return;
  const slug = params.get("t") || "";
  const matches = (o, i) => String(o.id || `${o.title}-${i}`) === id;
  let index = state.filtered.findIndex((o, i) => matches(o, i) && (!slug || slugify(o.title) === slug));
  if (index < 0) index = state.filtered.findIndex(matches);
  if (index < 0) {
    showToast("That opportunity is no longer listed. Here are the current ones.");
    return;
  }
  state.page = Math.floor(index / PAGE_SIZE);
  renderGrid();
  const card = grid.children[index % PAGE_SIZE];
  if (!card) return;
  card.classList.add("oc-shared");
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => card.classList.remove("oc-shared"), 4000);
}

// One listener for every card, present and future: save and share.
function wireGrid() {
  if (!grid || grid.dataset.wired) return;
  grid.dataset.wired = "1";
  grid.addEventListener("click", async (e) => {
    const share = e.target.closest(".oc-share");
    if (share) {
      e.preventDefault();
      shareOpportunity(share);
      return;
    }
    const bookmark = e.target.closest(".oc-save");
    if (bookmark) {
      e.preventDefault();
      await toggleBookmark(bookmark);
      return;
    }
  });
}

// Fade the scroll indicator out once the user scrolls past the section
function wireScrollIndicator() {
  const indicator = document.getElementById("scroll-indicator");
  if (!indicator) return;
  const section = indicator.closest("section");
  if (!section) return;
  if (window.scrollY > 60) { indicator.classList.add("is-hidden"); return; }
  const observer = new IntersectionObserver(
    ([entry]) => indicator.classList.toggle("is-hidden", !entry.isIntersecting),
    { threshold: 0.1 }
  );
  observer.observe(section);
}

function cardHTML(o, i) {
  const id = escapeAttr(o.id || `${o.title}-${i}`);
  const bookmarked = state.bookmarks.has(id);
  const date = dateBlock(o.deadline);
  const mode = detectMode(o);
  const where = [o.organization, shortLocation(o.location)].filter(Boolean).map(escapeHTML).join(" · ");
  const meta = [singular(o.category), mode, shortEligibility(o.eligibility_year)].filter(Boolean).map(escapeHTML).join(" · ");
  const summary = cleanSummary(o.description);
  const href = safeHref(o.apply_link, "");
  const source = sourceName(o.apply_link);
  const title = escapeHTML(o.title || "Untitled");

  // A short summary here; the full details, requirements and the
  // application itself are on the organisation's own website.
  return `
    <article class="oc" data-card-id="${id}">
      <div class="oc-date ${date.cls}"${date.title ? ` title="${escapeAttr(date.title)}"` : ""}>
        <span class="sr-only">Deadline: </span>
        <span class="oc-day">${date.day}</span>
        <span class="oc-mon">${date.month}</span>
        ${date.left ? `<span class="oc-left">${date.left}</span>` : ""}
      </div>

      <div class="oc-body">
        <h3 class="oc-heading">${href
          ? `<a class="oc-title" href="${href}" target="_blank" rel="noopener">${title}</a>`
          : `<span class="oc-title">${title}</span>`}</h3>
        ${where ? `<p class="oc-where">${where}</p>` : ""}
        ${meta ? `<p class="oc-meta">${meta}</p>` : ""}
        ${summary ? `<p class="oc-desc">${escapeHTML(summary)}</p>` : ""}
      </div>

      <div class="oc-side">
        <div class="oc-icons">
        <button class="oc-share" type="button" aria-label="Share ${escapeAttr(o.title || "this opportunity")}" title="Share" data-share-id="${id}">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>
        </button>
        <button class="oc-save" type="button" aria-pressed="${bookmarked}" aria-label="${bookmarked ? "Remove from saved" : "Save this opportunity"}" title="${bookmarked ? "Saved" : "Save"}" data-id="${id}">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.2a.3.3 0 0 1-.48.24L12 16l-6.02 4.44a.3.3 0 0 1-.48-.24V4a.5.5 0 0 1 .5-.5z" fill="${bookmarked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
        </button>
        </div>
        ${href ? `
        <a href="${href}" target="_blank" rel="noopener" class="oc-view"
           aria-label="View details of ${escapeAttr(o.title || "this opportunity")} on ${escapeAttr(source || "the organisation's website")} (opens in a new tab)">View details <span aria-hidden="true">↗</span></a>
        ${source ? `<span class="oc-source">${escapeHTML(source)}</span>` : ""}` : ""}
      </div>
    </article>
  `;
}

/** The deadline as a calendar-style block: "17 / Nov 2026 / 7 days left". */
function dateBlock(raw) {
  const full = String(raw || "").trim();
  const d = parseDeadline(full);
  if (!d) {
    const word = !full ? "Open" : /^rolling/i.test(full) ? "Rolling" : /^annual/i.test(full) ? "Annual" : "Open";
    return { day: word, month: "No fixed date", left: "", cls: "is-rolling", title: full };
  }
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
  const month = d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  let left = "", cls = "is-open";
  if (days < 0) { left = "Closed"; cls = "is-closed"; }
  else if (days === 0) { left = "Closes <span>today</span>"; cls = "is-soon"; }
  else if (days <= 14) { left = `${days} day${days === 1 ? "" : "s"} <span>left</span>`; cls = "is-soon"; }
  return { day: String(d.getDate()), month, left, cls, title: formatDeadline(full) };
}

const SINGULAR = { Internships: "Internship", Jobs: "Job", Fellowships: "Fellowship", Scholarships: "Scholarship", Competitions: "Competition", Volunteering: "Volunteering" };
function singular(cat) {
  const c = String(cat || "").trim();
  return SINGULAR[c] || c;
}

/** "Remote (must be based in one of 11 countries)" -> "Remote". */
function shortLocation(loc) {
  return String(loc || "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
}

/** "Year 3 / Year 4 / Final Year" -> "Year 3, Year 4, Final Year";
 *  sentences and "Not specified" are left out (the summary covers them). */
function shortEligibility(raw) {
  const s = String(raw || "").trim();
  if (!s || /not specified|^any$|^n\/?a$/i.test(s)) return "";
  const parts = s.split(/\s*[\/,;]\s*/).filter(Boolean);
  const joined = parts.join(", ");
  if (joined.length > 48 || parts.some((p) => p.split(" ").length > 3)) return "";
  return joined;
}

/** Summary without emoji or a repeated "DEADLINE 17 NOVEMBER — 11 days." lead-in. */
function cleanSummary(raw) {
  return String(raw || "")
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]️?/gu, "")
    .replace(/^\s*(deadline|closes|closing)\b[^.]*\.\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "unicef.org" from an apply link: where the details are. */
function sourceName(url) {
  try {
    const u = new URL(String(url || "").trim());
    if (!/^https?:$/.test(u.protocol)) return "";
    return u.hostname.replace(/^www\./, "");
  } catch (_) {
    return "";
  }
}

/** Deadline as a short, readable label with an urgency class. */
function deadlineInfo(raw) {
  if (!raw) return null;
  const d = parseDeadline(raw);
  if (!d) {
    // "Rolling (annual cycles by partner university)" -> "Rolling"; the
    // full text stays available on hover.
    const full = String(raw).trim();
    const short = /^rolling/i.test(full) ? "Rolling" : /^annual/i.test(full) ? "Annual" : full;
    return { label: escapeHTML(short), cls: "is-rolling", title: full };
  }
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000);
  const date = formatDeadline(raw);
  if (days < 0) return { label: `Closed ${date}`, cls: "is-closed" };
  if (days === 0) return { label: "Closes today", cls: "is-soon" };
  if (days <= 14) return { label: `Closes in ${days} day${days === 1 ? "" : "s"}`, cls: "is-soon" };
  return { label: `Closes ${date}`, cls: "is-open" };
}

// Detect Onsite/Remote/Hybrid from location or remote field
function detectMode(o) {
  const remoteField = String(o.remote || "").toLowerCase().trim();
  const loc = String(o.location || "").toLowerCase();

  if (remoteField === "yes" || remoteField === "true" || /remote|home-based|virtual|online/.test(loc)) {
    if (/hybrid|some remote|partial/.test(loc) || remoteField === "some") return "Hybrid";
    return "Remote";
  }
  if (remoteField === "some" || /hybrid/.test(loc)) return "Hybrid";
  return "Onsite";
}

async function toggleBookmark(btn) {
  const id = btn.dataset.id;
  const wasBookmarked = state.bookmarks.has(id);

  if (wasBookmarked) {
    state.bookmarks.delete(id);
  } else {
    state.bookmarks.add(id);
  }
  btn.setAttribute("aria-pressed", wasBookmarked ? "false" : "true");
  btn.setAttribute("aria-label", wasBookmarked ? "Save this opportunity" : "Remove from saved");
  btn.title = wasBookmarked ? "Save" : "Saved";
  const mark = btn.querySelector("path");
  if (mark) mark.setAttribute("fill", wasBookmarked ? "none" : "currentColor");
  updateBookmarkChip();

  // Guests keep session-only bookmarks (matches prior behaviour).
  // Logged-in students get theirs persisted to Supabase.
  if (!currentUserId) return;
  try {
    if (wasBookmarked) {
      await window.SCA.removeBookmark(currentUserId, id);
    } else {
      const opportunity = state.all.find((o) => String(o.id || "") === id) || {};
      await window.SCA.addBookmark(currentUserId, { id, ...opportunity });
    }
  } catch (err) {
    console.warn("[SCA] Couldn't sync saved opportunity:", err.message);
  }
}

function updateBookmarkChip() {
  const n = state.bookmarks.size;
  bookmarkCount.textContent = n;
  bookmarkChip.hidden = n === 0;
}

/* -------------------------------------------------------------
   Event wiring
   ------------------------------------------------------------- */
function wireEvents() {
  // Category tabs
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".tab").forEach((t) => {
        t.classList.remove("is-active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("is-active");
      tab.setAttribute("aria-selected", "true");
      state.category = tab.dataset.category;
      applyFilters();
    });
  });

  // Quick-start cards (only on homepage — safe null-forEach)
  $$(".quick-card").forEach((card) => {
    card.addEventListener("click", () => {
      const cat = card.dataset.quick;
      setCategory(cat);
      const oppSection = document.getElementById("opportunities");
      if (oppSection) oppSection.scrollIntoView({ behavior: "smooth" });
    });
  });

  // Filters (only exist on opportunities.html — guard each)
  const search = $("#filter-search");
  if (search) {
    search.addEventListener("input", debounce((e) => {
      state.search = e.target.value;
      applyFilters();
    }, 180));
  }

  const loc = $("#filter-location");
  if (loc) loc.addEventListener("change", (e) => { state.location = e.target.value; applyFilters(); });

  // "Show only <country>": sets the Country dropdown, so it can be
  // changed or cleared there like any other choice.
  const nearMe = $("#near-me");
  if (nearMe) nearMe.addEventListener("click", () => {
    const c = state.suggestedCountry;
    if (!c) return;
    state.location = c;
    if (loc) loc.value = c;
    applyFilters();
  });

  const yr = $("#filter-year");
  if (yr) yr.addEventListener("change", (e) => { state.year = e.target.value; applyFilters(); });

  const rem = $("#filter-remote");
  if (rem) rem.addEventListener("change", (e) => { state.remoteOnly = e.target.checked; applyFilters(); });

  const openO = $("#filter-open");
  if (openO) openO.addEventListener("change", (e) => { state.openOnly = e.target.checked; applyFilters(); });

  const reset = $("#filter-reset");
  if (reset) reset.addEventListener("click", resetFilters);

  const sortSel = $("#opp-sort");
  if (sortSel) sortSel.addEventListener("change", (e) => { state.sort = e.target.value; applyFilters(); });

  $$(".view-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", btn.dataset.view === state.view ? "true" : "false");
    btn.addEventListener("click", () => {
      state.view = btn.dataset.view;
      try { localStorage.setItem("sca-opp-view", state.view); } catch (_) { /* ignore */ }
      $$(".view-btn").forEach((b) => b.setAttribute("aria-pressed", b === btn ? "true" : "false"));
      if (grid) grid.classList.toggle("is-list", state.view === "list");
    });
  });

  const pager = $("#opp-pager");
  if (pager) pager.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-page]");
    if (btn && !btn.disabled) goToPage(Number(btn.dataset.page));
  });

  const filtersToggle = $("#filters-toggle");
  if (filtersToggle) {
    filtersToggle.addEventListener("click", () => {
      const panel = $("#filters-panel");
      const open = !panel.classList.contains("is-open");
      panel.classList.toggle("is-open", open);
      filtersToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  wireGrid();

  const emptyReset = $("#empty-reset");
  if (emptyReset) emptyReset.addEventListener("click", resetFilters);

  // Signup form (only on sources.html — guard)
  const signup = $("#signup-form");
  if (signup) signup.addEventListener("submit", handleSignup);

  // Country pill clear
  const pillClear = $("#country-pill-clear");
  if (pillClear) {
    pillClear.addEventListener("click", () => {
      clearCountryFilter();
    });
  }
}


function setCountryFilter(country) {
  state.country = country;
  const pillWrap = $("#country-pill-wrap");
  const pillName = $("#country-pill-name");
  if (pillWrap && pillName) {
    pillName.textContent = country;
    pillWrap.hidden = false;
  }
  applyFilters();
  // Scroll to opportunities section smoothly
  const opp = document.getElementById("opportunities");
  if (opp) opp.scrollIntoView({ behavior: "smooth" });
}

function clearCountryFilter() {
  state.country = "";
  const pillWrap = $("#country-pill-wrap");
  if (pillWrap) pillWrap.hidden = true;
  applyFilters();
}

function setCategory(cat) {
  state.category = cat;
  $$(".tab").forEach((t) => {
    const active = t.dataset.category === cat;
    t.classList.toggle("is-active", active);
    t.setAttribute("aria-selected", active ? "true" : "false");
  });
  applyFilters();
}

function resetFilters() {
  state.search = "";
  state.location = "";
  state.country = "";
  state.year = "";
  state.remoteOnly = false;
  state.openOnly = true;
  $("#filter-search").value = "";
  $("#filter-location").value = "";
  $("#filter-year").value = "";
  $("#filter-remote").checked = false;
  $("#filter-open").checked = true;
  const pillWrap = $("#country-pill-wrap");
  if (pillWrap) pillWrap.hidden = true;
  applyFilters();
}

function populateLocationFilter() {
  const select = $("#filter-location");
  if (!select) return;
  const counts = state.countryCounts || {};
  const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  select.innerHTML = '<option value="">All countries</option>';
  names.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = `${name} (${counts[name]})`;
    select.appendChild(opt);
  });
}


/* -------------------------------------------------------------
   Email signup
   ------------------------------------------------------------- */
async function handleSignup(e) {
  e.preventDefault();
  const email = $("#signup-email").value.trim();
  const consent = $("#signup-consent").checked;
  const msg = $("#signup-msg");
  const btn = $("#signup-btn");

  msg.className = "signup-msg";
  msg.textContent = "";

  if (!isValidEmail(email)) {
    msg.className = "signup-msg is-error";
    msg.textContent = "Please enter a valid email address.";
    return;
  }

  if (!consent) {
    msg.className = "signup-msg is-error";
    msg.textContent = "Please confirm consent to subscribe.";
    return;
  }

  btn.disabled = true;
  btn.textContent = "Subscribing…";

  try {
    if (APPS_SCRIPT_URL && !APPS_SCRIPT_URL.startsWith("REPLACE_")) {
      const formData = new FormData();
      formData.append("action", "subscribe");
      formData.append("email", email);
      formData.append("source_page", window.location.href);

      const res = await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const result = await res.json();
      if (result.status !== "success") throw new Error(result.message || "Unknown error");
    } else {
      // Dev mode — just simulate success
      await new Promise((r) => setTimeout(r, 600));
    }

    msg.className = "signup-msg is-success";
    msg.textContent = "You're in. Watch your inbox on Sunday.";
    $("#signup-form").reset();
  } catch (err) {
    console.error("[SCA] Signup error:", err);
    msg.className = "signup-msg is-error";
    msg.textContent = "Something went wrong. Please try again in a moment.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Subscribe";
  }
}

/* -------------------------------------------------------------
   Utilities
   ------------------------------------------------------------- */
function isValidEmail(e) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function escapeHTML(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(str) {
  return escapeHTML(str);
}

// Opportunity links come from the Sheet/JSON feed rather than being
// typed by the viewing student, but escapeAttr alone only neutralizes
// HTML metacharacters — it does nothing to stop a non-http(s) scheme
// like "javascript:" from landing in a real href and running when
// clicked. This is the actual gate on what's allowed there.
function safeHref(url, fallback) {
  if (typeof url === "string" && /^https?:\/\//i.test(url.trim())) {
    return escapeAttr(url);
  }
  return escapeAttr(fallback);
}

function isDeadlinePassed(deadline) {
  if (!deadline) return false;
  const d = parseDeadline(deadline);
  if (!d) return false;
  return d.getTime() < Date.now();
}

function parseDeadline(raw) {
  if (!raw) return null;
  // Accept ISO (YYYY-MM-DD), plus "Rolling", "Annual", etc.
  const s = String(raw).trim();
  if (/^rolling|annual|verify/i.test(s)) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function formatDeadline(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  if (/^rolling|annual|verify/i.test(s)) return s;
  const d = parseDeadline(raw);
  if (!d) return s;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function deadlineBadgeClass(raw) {
  const d = parseDeadline(raw);
  if (!d) return "";
  const daysLeft = Math.ceil((d.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) return "is-closed";
  if (daysLeft <= 14) return "is-soon";
  return "is-open";
}

function formatUpdated(raw) {
  if (!raw) {
    // Default to today if not provided
    return new Date().toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}


/* Write the true live opportunity count anywhere [data-live-count] appears. */
function paintLiveCounts(n) {
  document.querySelectorAll("[data-live-count]").forEach((el) => {
    el.textContent = n;
  });
}

/* Home/About/Sources have no grid but still show the number — fetch it. */
if (!document.getElementById("opp-grid") &&
    document.querySelector("[data-live-count]")) {
  (async () => {
    try {
      const url = (APPS_SCRIPT_URL && !APPS_SCRIPT_URL.startsWith("REPLACE_"))
        ? `${APPS_SCRIPT_URL}?action=opportunities` : FALLBACK_JSON;
      const res = await fetch(url);
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.opportunities || []);
      const n = list.filter((o) => String(o.status || "live").toLowerCase() === "live").length;
      if (n) paintLiveCounts(n);

    } catch (e) {
      document.querySelectorAll("[data-live-count]").forEach((el) => {
        if (el.textContent === "—") el.textContent = "80+";
      });
    }
  })();
}
