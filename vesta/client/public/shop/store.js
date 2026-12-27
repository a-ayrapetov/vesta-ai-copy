"use strict";

const byId = id => document.getElementById(id);
const form = byId("search"), query = byId("query"), results = byId("results");
const statusLine = byId("status"), hint = byId("hint"), products = byId("products");
const filters = byId("filters"), size = byId("size"), price = byId("price"), sort = byId("sort");
const retry = byId("retry"), money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
let items = [], current = "", pending;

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

function preview(item, offer, photos) {
  byId("piece-name").textContent = item.name;
  const shop = byId("piece-store");
  shop.href = item.url;
  shop.textContent = offer + " · " + (item.store || new URL(item.url).hostname) + " ↗";
  fullPhoto.alt = item.name;
  fullPhoto.src = photos[0];
  angles.hidden = photos.length < 2;
  if (!angles.hidden) {
    photos.forEach((url, index) => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", "Photo " + (index + 1) + " of " + photos.length);
      button.setAttribute("aria-pressed", String(index === 0));
      const thumb = new Image();
      thumb.alt = "";
      thumb.referrerPolicy = "no-referrer";
      thumb.onerror = () => {
        if (button.parentNode !== angles) return;
        button.remove();
        angles.hidden = angles.childElementCount < 2;
        if (fullPhoto.src === thumb.src) angles.firstElementChild?.click();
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
  viewer.showModal();
}

viewer.addEventListener("close", () => {
  fullPhoto.removeAttribute("src");
  angles.replaceChildren();
});

function card(item, sizeLabel) {
  const article = document.createElement("article");
  const link = document.createElement("a");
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
  const photos = [...new Set([item.image, ...(item.images || [])].filter(secure))];
  function nextPhoto() {
    if (photos.length) {
      image.src = photos[0];
    } else {
      frame.disabled = true;
      frame.removeAttribute("aria-haspopup");
      frame.removeAttribute("aria-label");
      frame.replaceChildren(label("span", "View photo in store"));
    }
  }
  image.addEventListener("error", () => {
    photos.shift();
    nextPhoto();
  });
  frame.append(image);
  nextPhoto();
  const details = label("span", "");
  details.className = "offer";
  details.append(label("strong", money.format(item.priceCents / 100)));
  if (sizeLabel) details.append(" ", label("span", "Size " + sizeLabel));
  frame.addEventListener("click", () => preview(item, details.textContent, photos));
  const seller = item.store || new URL(item.url).hostname;
  link.append(details, label("h3", item.name), label("small", "Shop at " + seller + " ↗"));
  const save = label("button", "Save to outfit"), issue = label("p", "");
  save.className = "save";
  save.setAttribute("aria-label", "Save to outfit");
  save.setAttribute("aria-description", [item.name, details.textContent, item.store].filter(Boolean).join(", "));
  issue.hidden = true;
  issue.setAttribute("role", "alert");
  save.addEventListener("click", () => enter(save, item, issue, "save", details.textContent));
  const fit = label("button", "Try it on");
  fit.className = "try";
  fit.setAttribute("aria-description", save.getAttribute("aria-description"));
  fit.addEventListener("click", () => enter(fit, item, issue, "try", details.textContent));
  article.append(frame, link, fit, save, issue);
  return article;
}

function render() {
  const visible = [];
  const ceiling = price.value ? Number(price.value) * 100 : Infinity;
  for (const { sizeOffers, ...item } of items) {
    if (size.value && !item.sizes.includes(size.value)) continue;
    let sizeLabel = "";
    if (sizeOffers && (size.value || item.priceCents > ceiling)) {
      const offer = sizeOffers.find(o => (!size.value || o.size === size.value) && o.priceCents <= ceiling);
      if (!offer || !secure(offer.url) || !secure(offer.image) || !(offer.priceCents > 0)) continue;
      // The card, seller link and private save all use this same offer.
      sizeLabel = offer.size;
      Object.assign(item, { priceCents: offer.priceCents, url: offer.url, store: offer.store,
        image: offer.image, images: [offer.image], sizes: [offer.size] });
    }
    if (item.priceCents <= ceiling) {
      // A size list alone cannot identify the linked variant.
      const sizes = (sizeOffers || []).filter(o => o.url === item.url && o.priceCents === item.priceCents)
        .map(o => o.size);
      visible.push({ item, sizeLabel: sizeLabel || (sizes.length === 1 ? sizes[0] : "") });
    }
  }
  if (sort.value) visible.sort((a, b) => (sort.value === "low" ? 1 : -1) * (a.item.priceCents - b.item.priceCents));
  statusLine.textContent = visible.length ? visible.length + (visible.length === 1 ? " result" : " results") : "No matches";
  hint.textContent = visible.length ? "Prices per item. Check stock in store." :
    items.length ? "Try another size or reset the filters." : "Try a broader search, like “boots” or “linen shirt”.";
  byId("reset").hidden = !(price.value || size.value || sort.value);
  products.replaceChildren(...visible.map(({ item, sizeLabel }) => card(item, sizeLabel)));
}

function reset() {
  if (document.activeElement === byId("reset")) (size.hidden ? price : size).focus();
  size.value = price.value = sort.value = "";
  render();
}

function showResults() {
  results.hidden = false;
  document.body.classList.add("shopping");
  window.scrollTo(0, 0);
  statusLine.focus({ preventScroll: true });
}

function showList(view) {
  const sizes = [...new Set(items.flatMap(item => item.sizes))].filter(Boolean);
  size.replaceChildren(new Option("All sizes", ""), ...sizes.map(value => new Option(value, value)));
  size.hidden = !sizes.length;
  filters.hidden = !items.length;
  size.value = view?.size || "";
  price.value = view?.price || "";
  sort.value = view?.sort || "";
  render();
}

// Keep search words, offers and filters in this document only. Browser history gets two numbers.
const visit = performance.timeOrigin, views = [];
const intro = document.querySelector(".sub");
const welcomeCopy = intro.textContent;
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
  if (access.open) access.close();
  if (pending) {
    pending.abort();
    pending = undefined;
    products.removeAttribute("aria-busy");
    statusLine.textContent = "Search interrupted";
    hint.textContent = "Try again to search stores.";
    retry.hidden = false;
  }
  views[position] = { current, items, size: size.value, price: price.value, sort: sort.value,
    status: statusLine.textContent, hint: hint.textContent, retry: !retry.hidden, y: window.scrollY };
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
  retry.hidden = !view.retry;
  showResults();
  showList(view);
  if (!items.length) {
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
  intro.textContent = welcomeCopy;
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
// Carry only this catalog offer in the current tab. Private saves happen inside the signed-in app.
const walkIn = document.documentElement.hasAttribute("data-visitor-mode");
byId("member").hidden = !walkIn;
byId("invite-note").hidden = walkIn;
const access = byId("access"), note = byId("access-note"), ordinary = note.textContent;
const signIn = access.querySelector('form[method="post"]');
const signInIssue = signIn.querySelector("[role=alert]");
let selected, checking, action;
function stopEntry() {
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

async function enter(button, item, issue, intent = "save", details = "") {
  if (button.disabled) return;
  // A slow response for another card must never change the shopper's latest selection.
  stopEntry();
  const request = new AbortController();
  checking = request;
  const timer = setTimeout(() => request.abort(), 8000);
  button.disabled = true;
  if (issue) issue.hidden = true;
  try {
    const destination = item && intent === "save" ? "/saved" : button.id === "photo-start" ? "/#photo" : "/";
    signIn.action = destination === "/#photo" ? destination : "/";
    const options = { cache: "no-store", redirect: "error", signal: request.signal };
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
          scope = status.scope;
        } else if (status.mode !== "member") throw new Error();
      }
      if (!item || carry(item, issue, intent, scope)) location.assign(destination);
      return;
    }
    if (check.status !== 401) throw new Error();
    selected = item;
    action = intent;
    const fitting = intent === "try";
    byId("access-title").textContent = fitting ? "Your fitting room" : item ? "Save to outfit" : "My stylist";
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
    target.textContent = "Couldn’t reach Vesta. Check your connection and try again.";
    target.hidden = false;
    if (!issue) {
      byId("access-title").textContent = "My stylist";
      signIn.querySelector(".primary").textContent = "Open stylist";
      signInIssue.hidden = true;
      access.showModal();
    }
  } finally {
    clearTimeout(timer);
    if (checking === request) checking = undefined;
    button.disabled = false;
  }
}
signIn.addEventListener("submit", event => {
  if (selected && !carry(selected, signInIssue, action)) event.preventDefault();
});
access.addEventListener("close", () => { selected = action = undefined; signIn.reset(); });
window.addEventListener("pageshow", event => {
  if (!event.persisted && returning) explainExpiredSearch();
  try { clearChoice(); } catch {}
  if (access.open) access.close();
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
for (const button of document.querySelectorAll("#studio, #photo-start")) {
  button.addEventListener("click", event => enter(event.currentTarget));
}
