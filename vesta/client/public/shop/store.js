"use strict";

const byId = id => document.getElementById(id);
const form = byId("search"), query = byId("query"), results = byId("results");
const statusLine = byId("status"), hint = byId("hint"), products = byId("products");
const filters = byId("filters"), size = byId("size"), price = byId("price"), sort = byId("sort");
const retry = byId("retry"), money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
let items = [], current = "", defaultSize = "", reason = "", broader = "", pending;

function secure(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

function label(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

const viewer = byId("viewer"), fullPhoto = byId("piece-image"), angles = byId("angles");

function preview(item, offer, photos, fit, save) {
  // The previous dialog's close event may still be queued.
  angles.replaceChildren();
  byId("piece-name").textContent = item.name;
  const shop = byId("piece-store");
  shop.href = item.url;
  shop.textContent = offer + " · " + (item.store || new URL(item.url).hostname) + " ↗";
  fullPhoto.alt = item.name;
  function unavailable(url) {
    if (!viewer.open || !photos.urls.includes(url)) return;
    photos.failed(url);
    for (const button of Array.from(angles.children)) {
      if (button.firstChild.getAttribute("src") === url) button.remove();
    }
    angles.hidden = angles.childElementCount < 2;
    if (!photos.urls.length) viewer.close();
    else if (fullPhoto.getAttribute("src") === url) angles.firstElementChild?.click();
  }
  fullPhoto.onerror = () => unavailable(fullPhoto.getAttribute("src"));
  fullPhoto.src = photos.urls[0];
  angles.hidden = photos.urls.length < 2;
  if (!angles.hidden) {
    photos.urls.forEach((url, index) => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", "Photo " + (index + 1) + " of " + photos.urls.length);
      button.setAttribute("aria-pressed", String(index === 0));
      const thumb = new Image();
      thumb.alt = "";
      thumb.referrerPolicy = "no-referrer";
      thumb.onerror = () => {
        if (button.parentNode === angles) unavailable(url);
      };
      thumb.src = url;
      button.append(thumb);
      button.onclick = () => {
        fullPhoto.src = url;
        for (const choice of angles.children) choice.setAttribute("aria-pressed", String(choice === button));
      };
      angles.append(button);
    });
  }
  // Use the card controls so the chosen size, seller and workspace checks stay identical.
  function choose(button) {
    viewer.close();
    if (button.disabled || !button.isConnected) return;
    button.focus({ preventScroll: true });
    button.click();
  }
  byId("piece-try").onclick = () => choose(fit);
  byId("piece-save").onclick = () => choose(save);
  viewer.showModal();
}

// A phone can turn a tap in a gap into a click on the nearest action or thumbnail.
viewer.addEventListener("touchend", event => {
  if (!event.cancelable || event.changedTouches.length !== 1 || event.touches.length) return;
  const { clientX, clientY } = event.changedTouches[0];
  const hit = document.elementFromPoint(clientX, clientY);
  if (!hit?.closest("#viewer button, #viewer a")) event.preventDefault();
}, { passive: false });

viewer.addEventListener("close", () => {
  if (viewer.open) return;
  byId("piece-try").onclick = byId("piece-save").onclick = null;
  fullPhoto.onerror = null;
  fullPhoto.removeAttribute("src");
  angles.replaceChildren();
});

function card(item, sizeLabel) {
  const article = document.createElement("article");
  const link = document.createElement("a");
  // WebKit's default keyboard navigation can skip links without an explicit tab stop.
  link.tabIndex = 0;
  link.href = item.url;
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  const frame = document.createElement("button");
  frame.className = "inspect";
  frame.setAttribute("aria-haspopup", "dialog");
  frame.setAttribute("aria-label", "See photos of " + item.name);
  const image = document.createElement("img");
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  // The card and dialog share this offer's remaining angles. A failed URL must
  // also leave the copy that goes to the fitting room or Saved.
  const photos = {
    urls: [...new Set([item.image, ...(item.images || [])].filter(secure))],
    failed(url) {
      const index = this.urls.indexOf(url);
      if (index < 0) return;
      this.urls.splice(index, 1);
      if (!index) nextPhoto();
    },
  };
  item.images = photos.urls;
  function nextPhoto() {
    frame.disabled = fit.disabled = save.disabled = true;
    if (photos.urls.length) {
      item.image = photos.urls[0];
      image.src = item.image;
    } else {
      frame.removeAttribute("aria-haspopup");
      frame.removeAttribute("aria-label");
      frame.replaceChildren(label("span", "Photo unavailable"));
    }
  }
  image.addEventListener("error", () => photos.failed(image.getAttribute("src")));
  image.addEventListener("load", () => { frame.disabled = fit.disabled = save.disabled = false; });
  frame.append(image);
  const details = label("span", "");
  details.className = "offer";
  details.append(label("strong", money.format(item.priceCents / 100)));
  if (sizeLabel) details.append(" ", label("span", "Size " + sizeLabel));
  if (item.listedColor) details.append(" ", label("span", "Color " + item.listedColor));
  const seller = item.store || new URL(item.url).hostname;
  const store = document.createElement("small");
  store.append(label("span", "Shop at " + seller + "\u00a0↗"));
  link.append(details, label("h3", item.name), store);
  const save = label("button", "Save item"), issue = label("p", "");
  save.className = "save";
  save.setAttribute("aria-label", "Save item");
  save.setAttribute("aria-description", [item.name, details.textContent, item.store].filter(Boolean).join(", "));
  issue.hidden = true;
  issue.setAttribute("role", "alert");
  save.addEventListener("click", () => enter(save, item, issue, "save", details.textContent));
  const fit = label("button", "Try it on");
  fit.className = "try";
  fit.setAttribute("aria-description", save.getAttribute("aria-description"));
  fit.addEventListener("click", () => enter(fit, item, issue, "try", details.textContent));
  nextPhoto();
  frame.addEventListener("click", () => {
    // WebKit doesn't focus tapped buttons. Give the native dialog a return target.
    frame.focus({ preventScroll: true });
    preview(item, details.textContent, photos, fit, save);
  });
  article.append(frame, link, fit, save, issue);
  return article;
}

// A browser can snap a missed tap to a button or even a different product.
// Check the physical point before that click, including the gaps between cards.
products.addEventListener("touchend", event => {
  if (!event.cancelable || event.changedTouches.length !== 1 || event.touches.length) return;
  const { clientX, clientY } = event.changedTouches[0];
  const hit = document.elementFromPoint(clientX, clientY);
  if (hit === products || hit?.matches("#products > article")) event.preventDefault();
}, { passive: false });

// A seller may reuse the same landing page, price or photo for several variants.
// Old results lack IDs. Only accept a consistent match across all available fields.
function sameOffer(item, offer) {
  return item.url === offer.url && item.priceCents === offer.priceCents &&
    item.image === offer.image && item.store === offer.store &&
    item.listedColor === offer.listedColor &&
    item.variantId === offer.variantId && item.sellerId === offer.sellerId;
}

// Count a recovery only if that exact filter change can display a valid
// seller offer. The query, result order and other filter stay intact.
function offersFor(chosenSize, ceiling) {
  const visible = [];
  const matchesSize = label => !chosenSize || label.toLowerCase() === chosenSize.toLowerCase();
  for (const { sizeOffers, featuredSize, ...item } of items) {
    if (chosenSize && !item.sizes.some(matchesSize)) continue;
    let sizeLabel = "";
    let knownSize = featuredSize;
    if (sizeOffers && (chosenSize || item.priceCents > ceiling)) {
      const offer = sizeOffers.find(o => matchesSize(o.size) && o.priceCents <= ceiling);
      if (!offer || !secure(offer.url) || !secure(offer.image) || !(offer.priceCents > 0)) continue;
      // The card, seller link and private save all use this same offer.
      const featured = sameOffer(item, offer) && (featuredSize === undefined || featuredSize === offer.size);
      if (chosenSize) sizeLabel = offer.size;
      else knownSize = undefined; // A price filter did not choose a size.
      Object.assign(item, { priceCents: offer.priceCents, url: offer.url, store: offer.store,
        listedColor: offer.listedColor,
        variantId: offer.variantId, sellerId: offer.sellerId, image: offer.image, images: featured ? item.images : [offer.image] });
    }
    if (item.priceCents <= ceiling) {
      // A size list alone cannot identify the linked variant.
      if (sizeOffers) {
        // An explicitly unlabelled featured listing stays unlabelled until a size is chosen.
        const sizes = sizeOffers.filter(o => sameOffer(item, o) &&
          (knownSize === undefined || knownSize === o.size)).map(o => o.size);
        if (!sizeLabel && sizes.length === 1) sizeLabel = sizes[0];
        item.sizes = sizeLabel ? [sizeLabel] : sizes;
        // The product gallery may include another variant's lead photo.
        const other = new Set(sizeOffers.filter(o => o.image !== item.image).map(o => o.image));
        item.images = (item.images || []).filter(url => !other.has(url));
      }
      // Older handoffs could copy an unrelated single size into Saved. Record only a resolved label.
      if (sizeLabel) item.listedSize = sizeLabel;
      visible.push({ item, sizeLabel });
    }
  }
  return visible;
}

function render() {
  const ceiling = price.value ? Number(price.value) * 100 : Infinity;
  const visible = offersFor(size.value, ceiling);
  if (sort.value) visible.sort((a, b) => (sort.value === "low" ? 1 : -1) * (a.item.priceCents - b.item.priceCents));
  statusLine.textContent = visible.length ? visible.length + (visible.length === 1 ? " result" : " results") : "No matches";
  hint.textContent = visible.length ? (reason || "Prices per item. Check stock in store.") :
    items.length ? "Try another size or reset the filters." : (reason || "Try a broader search, like “boots” or “linen shirt”.");
  if (!items.length && broader) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Search without the size";
    button.onclick = () => search(broader);
    hint.append(" ", button);
  } else if (!items.length && !reason) {
    // Only offer a broader search for plain descriptions. Keep budgets, sizes,
    // exclusions, brands and multi-piece requests intact.
    const category = current.match(/^(?:(?:black|brown|tan|white|red|blue|navy|grey|gray|green|pink|beige|leather|suede|cotton|linen|denim|silk|wool|ankle|knee-high) +){1,3}(boots?|sneakers?|sandals?|jackets?|coats?|dresses|dress|shirts?|t-shirts?|jeans|skirts?|sweaters?|hoodies?)$/i);
    if (category) {
      const term = category[1].toLowerCase();
      hint.textContent = "Try a broader search, then check the details in store.";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Search " + term;
      button.onclick = () => search(term);
      hint.append(button);
    }
  }
  if (!visible.length && items.length) {
    const relax = (field, label, count) => {
      if (!count) return;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = () => {
        stopEntry();
        field.value = "";
        render();
        field.focus();
      };
      hint.append(button);
    };
    hint.textContent = "Try another size or price.";
    if (size.value) relax(size, "Show all sizes", offersFor("", ceiling).length);
    if (price.value) relax(price, "Remove price limit", offersFor(size.value, Infinity).length);
  }
  byId("reset").hidden = !(price.value || size.value !== defaultSize || sort.value);
  products.replaceChildren(...visible.map(({ item, sizeLabel }) => card(item, sizeLabel)));
}

function reset() {
  if (document.activeElement === byId("reset")) (size.hidden ? price : size).focus();
  size.value = defaultSize;
  price.value = sort.value = "";
  render();
}

function showResults() {
  results.hidden = false;
  document.body.classList.add("shopping");
  window.scrollTo(0, 0);
  statusLine.focus({ preventScroll: true });
}

function showList(view) {
  // Sellers can spell the same size "M" or "m". Keep the displayed label on each offer.
  const sizes = new Map();
  for (const label of items.flatMap(item => item.sizes)) {
    if (label && !sizes.has(label.toLowerCase())) sizes.set(label.toLowerCase(), label);
  }
  defaultSize = sizes.get(defaultSize.toLowerCase()) ?? defaultSize;
  if (defaultSize) sizes.set(defaultSize.toLowerCase(), defaultSize);
  size.replaceChildren(new Option("All sizes", ""), ...Array.from(sizes.values(), value => new Option(value, value)));
  size.hidden = !sizes.size;
  filters.hidden = !items.length;
  size.value = view?.size ?? defaultSize;
  price.value = view?.price || "";
  sort.value = view?.sort || "";
  render();
}

// Keep search words, offers and filters in this document only. Browser history gets two numbers.
const visit = performance.timeOrigin, views = [];
const intro = document.querySelector(".sub");
// Keep the invitation's visibility and identity when returning from results.
const welcomeCopy = [...intro.childNodes];
function explainExpiredSearch() {
  // A rebuilt page no longer has the offers. Do not replay a private search.
  home();
  intro.textContent = "Your previous search stayed on the old page. Enter it again to see current prices.";
}
const returning = history.state?.position > 0 && performance.getEntriesByType("navigation")[0]?.type === "back_forward";
let position = 0;
history.replaceState({ visit, position }, "");
history.scrollRestoration = "manual";

function leaveView() {
  stopEntry();
  if (viewer.open) viewer.close();
  if (byId("apple-help").open) byId("apple-help").close();
  if (access.open) access.close();
  if (pending) {
    pending.abort();
    pending = undefined;
    products.removeAttribute("aria-busy");
    statusLine.textContent = "Search interrupted";
    hint.textContent = "Try again to search stores.";
    retry.hidden = false;
  }
  views[position] = { current, items, defaultSize, reason, broader, size: size.value, price: price.value, sort: sort.value,
    emptyResults: statusLine.textContent === "No matches", status: statusLine.textContent, hint: hint.textContent, retry: !retry.hidden, y: window.scrollY };
}

function nextView() {
  leaveView();
  try {
    history.pushState({ visit, position: position + 1 }, "");
    views.length = ++position; // Discard the old Forward branch.
  } catch { /* Browsers can limit rapid history writes. Keep search usable. */ }
}

window.addEventListener("pagehide", leaveView);
window.addEventListener("popstate", ({ state }) => {
  if (state?.visit !== visit) {
    if (typeof state?.visit === 'number') {
      leaveView();
      explainExpiredSearch();
    }
    return;
  }
  leaveView();
  position = state.position;
  const view = views[position];
  if (!view?.current) return home();
  query.setCustomValidity("");
  query.value = current = view.current;
  items = view.items;
  defaultSize = view.defaultSize;
  // The reason belongs to its own search. Going back must not show another search's words.
  reason = view.reason ?? "";
  broader = view.broader ?? "";
  retry.hidden = !view.retry;
  showResults();
  showList(view);
  if (!items.length && !view.emptyResults) {
    statusLine.textContent = view.status;
    hint.textContent = view.hint;
  }
  window.scrollTo(0, view.y);
});

async function search(words) {
  words = words.trim();
  query.value = words;
  if (words.length < 2) {
    query.setCustomValidity("Type at least two letters to search.");
    query.reportValidity();
    return;
  }
  query.setCustomValidity("");
  if (pending && current === words) return;
  if (words !== current && !pending) nextView();
  else leaveView();
  const request = new AbortController();
  pending = request;
  current = words;
  items = [];
  reason = broader = "";
  defaultSize = "";
  filters.hidden = retry.hidden = true;
  products.replaceChildren();
  statusLine.textContent = "Searching stores…";
  hint.textContent = "";
  products.setAttribute("aria-busy", "true");
  showResults();
  const timer = setTimeout(() => request.abort(), 20000);
  try {
    const response = await fetch("/api/store-search", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: words }), credentials: "omit", cache: "no-store",
      signal: request.signal, redirect: "error"
    });
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (request !== pending) return;
    items = data.items.filter(item => secure(item.url) && item.name &&
      Number.isFinite(item.priceCents) && item.priceCents >= 0 && item.currency === "USD");
    defaultSize = data.requestedSize ?? "";
    // The server says why a page is short or empty. Show its words, never a generic tip, in their place.
    reason = typeof data.note === "string" ? data.note.slice(0, 300) : "";
    broader = typeof data.broader === "string" && data.broader.length >= 2 && data.broader.length <= 140 ? data.broader : "";
    showList();
  } catch (error) {
    if (request !== pending) return;
    if (error.message === "400") {
      statusLine.textContent = "Try a different description";
      hint.textContent = "Use the name of a piece, a color and a price range.";
      return;
    }
    const offline = !navigator.onLine, busy = error.message === "429";
    statusLine.textContent = offline ? "You’re offline" : busy ? "Stores are busy" : "Couldn’t reach stores";
    hint.textContent = offline ? "Reconnect and try again. Your search is still here." :
      busy ? "Please wait a minute and try again." : "Your search is still here. Try again in a moment.";
    retry.hidden = false;
  } finally {
    clearTimeout(timer);
    if (request === pending) {
      pending = undefined;
      products.removeAttribute("aria-busy");
    }
  }
}

// A native #query jump adds a blank history entry between the shop and results.
document.querySelector(".skip").addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  query.focus();
});
form.addEventListener("submit", event => { event.preventDefault(); search(query.value); });
query.addEventListener("input", () => query.setCustomValidity(""));
for (const button of document.querySelectorAll("[data-query]")) {
  button.addEventListener("click", () => search(button.dataset.query));
}
filters.addEventListener("change", stopEntry);
filters.addEventListener("change", render);
byId("reset").addEventListener("click", stopEntry);
byId("reset").addEventListener("click", reset);
retry.addEventListener("click", () => search(query.value));
byId("home").addEventListener("click", () => { nextView(); home(); });
function home() {
  intro.replaceChildren(...welcomeCopy);
  current = "";
  items = [];
  results.hidden = true;
  document.body.classList.remove("shopping");
  query.value = "";
  query.setCustomValidity("");
  products.replaceChildren();
  query.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
byId("keep-shopping").addEventListener("click", () => access.close());
byId("about").addEventListener("click", () => byId("info").showModal());

// Adding a web app is a Safari action. Never prompt again inside an installed window.
const nativeApp = /\bVesta(?:Android|IOS)\//.test(window.navigator?.userAgent || "");
if (nativeApp) byId("android-app").hidden = true;
function offerAppleGuide() {
  const device = window.navigator;
  if (!device || nativeApp || device.standalone || window.matchMedia?.("(display-mode: standalone)").matches) return;
  const mac = /Macintosh/.test(device.userAgent);
  const phone = /iPhone|iPad|iPod/.test(device.userAgent) || (mac && device.maxTouchPoints > 1);
  if (!mac && !phone) return;
  const opener = byId("apple-guide"), guide = byId("apple-help");
  opener.textContent = phone ? "Save a web shortcut to Home Screen" : "Save a web shortcut to Dock";
  byId("apple-title").textContent = opener.textContent;
  byId(phone ? "apple-phone" : "apple-mac").hidden = false;
  opener.hidden = false;
  opener.addEventListener("click", () => {
    opener.focus({ preventScroll: true });
    guide.showModal();
  });
}
offerAppleGuide();
// Carry only this catalog offer in the current tab. Private saves happen inside the signed-in app.
const walkIn = document.documentElement.hasAttribute("data-visitor-mode");
byId("member").hidden = !walkIn;
byId("invite-note").hidden = walkIn;
const access = byId("access"), note = byId("access-note"), ordinary = note.textContent;
const signIn = access.querySelector('form[method="post"]');
const signInIssue = signIn.querySelector("[role=alert]");
const entryIssue = label("p", "");
entryIssue.className = "entry-issue";
entryIssue.setAttribute("role", "alert");
let selected, checking, action;
function stopEntry() {
  entryIssue.hidden = true;
  checking?.abort();
  checking = undefined;
}
function clearChoice() {
  sessionStorage.removeItem("vesta-guest-selection");
  sessionStorage.removeItem("vesta-guest-fitting");
  sessionStorage.removeItem("vesta-fitting");
  sessionStorage.removeItem("vesta-selection");
}
function carry(item, target, action, scope) {
  try {
    clearChoice();
    // A cached member app predating guest access must never pick up a guest save.
    const prefix = scope ? "vesta-guest-" : "vesta-";
    const key = prefix + (action === "try" ? "fitting" : "selection");
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), item, action, scope }));
    return true;
  } catch {
    target.textContent = "Allow storage in this browser to take this piece with you.";
    target.hidden = false;
    return false;
  }
}

// Old member workers used the cached root as a login decision after three seconds.
// Retire just that entry before starting a visit, even if installing an update is slow.
async function prepareVisit() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration) return;
  const names = await caches.keys();
  for (const name of names) {
    if (!name.startsWith("shell-") || name.startsWith("shell-shared-")) continue;
    const shell = await caches.open(name);
    await shell.delete("/", { ignoreVary: true });
  }
  await registration.update();
}

function revealIssue(button, issue) {
  // A card near the bottom can put its error below the fold. If the shopper
  // has since moved away, leave their scroll position alone.
  const box = button.getBoundingClientRect();
  if (box.bottom > 0 && box.top < window.innerHeight) issue.scrollIntoView({ block: "nearest" });
}

async function enter(button, item, issue, intent = "save", details = "") {
  if (button.disabled) return;
  // A slow response for another card must never change the shopper's latest selection.
  stopEntry();
  const request = new AbortController();
  checking = request;
  const timer = setTimeout(() => request.abort(), 8000);
  const hadFocus = document.activeElement === button;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  if (walkIn && !issue) {
    // A connection failure is not a request for a member password.
    (button.closest("header") || button).after(entryIssue);
    issue = entryIssue;
  }
  if (issue) issue.hidden = true;
  let cookieRefused = false;
  try {
    const destination = item && intent === "save" ? "/saved" : button.id === "photo-start" ? "/#photo" : "/";
    signIn.action = destination === "/#photo" ? destination : "/";
    const options = { cache: "no-store", redirect: "error", signal: request.signal };
    if (walkIn) {
      // Browser update does not accept AbortSignal. Enforce the same deadline as
      // the access request and ignore a late update after another tap or Back.
      await Promise.race([
        prepareVisit(),
        new Promise((_, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
        }),
      ]);
      if (checking !== request || request.signal.aborted) return;
    }
    const check = walkIn
      ? await fetch("/api/visitor", { ...options, method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      : await fetch("/saved", { ...options, method: "HEAD" });
    if (checking !== request) return;
    if (check.ok) {
      let scope;
      if (walkIn) {
        const status = await check.json();
        if (checking !== request) return;
        if (status.mode === "visitor") {
          if (typeof status.scope !== "string" || !/^[a-f0-9]{32}$/.test(status.scope)) throw new Error();
          if (status.confirmCookie) {
            // The browser can silently reject Set-Cookie. Stay on this offer
            // until a separate request proves that the workspace can open.
            const verify = await fetch("/api/visitor", options);
            if (!verify.ok) throw new Error();
            const current = await verify.json();
            if (checking !== request || request.signal.aborted) return;
            if (current.mode !== "visitor") {
              cookieRefused = current.mode === "shop";
              throw new Error();
            }
          }
          scope = status.scope;
        } else if (status.mode !== "member") throw new Error();
      }
      if (item && !carry(item, issue, intent, scope)) return revealIssue(button, issue);
      // From the bare storefront root, changing just #photo leaves the shop in place.
      // Force a document navigation. The app consumes #photo and clears the URL.
      const sameRoot = destination === "/#photo" && location.pathname === "/" && !location.search;
      return location.assign(sameRoot ? "/?start=photo#photo" : destination);
    }
    if (walkIn || check.status !== 401) throw new Error();
    selected = item;
    action = intent;
    const fitting = intent === "try";
    byId("access-title").textContent = fitting ? "Your fitting room" : item ? "Save item" : "My stylist";
    note.textContent = fitting ? "Sign in to try on " + item.name + " · " + details + ". You’ll review your photo before sending it."
      : item ? "Sign in to save " + item.name + " · " + details + " on this device and build an outfit." : ordinary;
    signIn.querySelector(".primary").textContent = fitting ? "Open fitting room" : item ? "Sign in and save" : "Open stylist";
    signInIssue.hidden = true;
    // A disabled opener loses keyboard focus during the access check.
    // Let the native dialog return focus to this exact offer on Escape.
    button.disabled = false;
    button.focus({ preventScroll: true });
    access.showModal();
  } catch {
    if (checking !== request) return;
    const target = issue || byId("access-note");
    target.textContent = cookieRefused
      ? "Allow cookies for Vesta to save or try on pieces. You can still search stores here."
      : "Couldn’t reach Vesta. Check your connection and try again.";
    target.hidden = false;
    if (issue) revealIssue(button, issue);
    if (issue && hadFocus && document.activeElement === document.body) {
      button.disabled = false;
      button.focus({ preventScroll: true });
    }
    if (!issue) {
      byId("access-title").textContent = "My stylist";
      signIn.querySelector(".primary").textContent = "Open stylist";
      signInIssue.hidden = true;
      access.showModal();
    }
  } finally {
    clearTimeout(timer);
    if (checking === request) checking = undefined;
    button.removeAttribute("aria-busy");
    button.disabled = false;
  }
}
signIn.addEventListener("submit", event => {
  if (selected && !carry(selected, signInIssue, action)) event.preventDefault();
});
access.addEventListener("close", () => { selected = action = undefined; signIn.reset(); });
window.addEventListener("pageshow", event => {
  try { clearChoice(); } catch {}
  if (event.persisted && access.open) access.close();
});
byId("member").addEventListener("click", () => {
  stopEntry();
  byId("access-title").textContent = "Member sign-in";
  signIn.action = "/";
  note.textContent = "Open the member wardrobe saved in this browser.";
  signIn.querySelector(".primary").textContent = "Sign in";
  signInIssue.hidden = true;
  access.showModal();
});
for (const button of document.querySelectorAll("#studio, #photo-start, #ask-stylist")) {
  button.addEventListener("click", event => enter(event.currentTarget));
}
// Clear the app shortcut before an early search can push a new history entry.
const launchPhoto = nativeApp && walkIn && location.hash === "#find-my-look";
if (launchPhoto) history.replaceState(history.state, "", location.pathname + location.search);
// A shopper who typed, canceled or chose another action has superseded the shortcut.
const earlyAction = window.vestaShopReady?.();
// A late cover image can delay pageshow until after a shopper has started another search.
if (returning && !earlyAction && !launchPhoto) explainExpiredSearch();
// A tap in the signed app opens the same consent flow as the prominent photo button.
// Consume the fragment before navigating so Back never reopens it.
if (nativeApp && walkIn) {
  function openStylist() {
    if (location.hash !== "#find-my-look") return;
    history.replaceState(history.state, "", location.pathname + location.search);
    enter(byId("photo-start"));
  }
  window.addEventListener("hashchange", openStylist);
  if (launchPhoto && !earlyAction) enter(byId("photo-start"));
}
