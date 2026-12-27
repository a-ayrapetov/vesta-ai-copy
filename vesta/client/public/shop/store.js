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

function card(item) {
  const article = document.createElement("article");
  const link = document.createElement("a");
  link.href = item.url;
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  const frame = document.createElement("div");
  const image = document.createElement("img");
  image.alt = "";
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  const photos = [...new Set([item.image, ...(item.images || [])].filter(secure))];
  function nextPhoto() {
    if (photos.length) image.src = photos.shift();
    else frame.replaceChildren(label("span", "View photo in store"));
  }
  image.addEventListener("error", nextPhoto);
  frame.append(image);
  nextPhoto();
  link.append(frame, label("small", item.store || new URL(item.url).hostname),
    label("h3", item.name), label("strong", money.format(item.priceCents / 100)));
  const go = label("span", "View in store ↗");
  go.className = "go";
  link.append(go);
  article.append(link);
  return article;
}

function render() {
  const visible = items.filter(item => (!size.value || item.sizes.includes(size.value)) &&
    (!price.value || item.priceCents <= Number(price.value) * 100));
  if (sort.value) visible.sort((a, b) => (sort.value === "low" ? 1 : -1) * (a.priceCents - b.priceCents));
  statusLine.textContent = visible.length ? visible.length + (visible.length === 1 ? " result" : " results") : "No matches";
  hint.textContent = visible.length ? "Check sizes, stock and final price in store." :
    items.length ? "Try another size or reset the filters." : "Try a broader search, like “boots” or “linen shirt”.";
  products.replaceChildren(...visible.map(card));
}

function reset() {
  size.value = price.value = sort.value = "";
  render();
}

function showResults() {
  results.hidden = false;
  document.body.classList.add("shopping");
  window.scrollTo(0, 0);
  statusLine.focus({ preventScroll: true });
}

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
  pending?.abort();
  const request = new AbortController();
  pending = request;
  current = words;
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
    const sizes = [...new Set(items.flatMap(item => item.sizes))].filter(Boolean);
    size.replaceChildren(new Option("All sizes", ""), ...sizes.map(value => new Option(value, value)));
    size.hidden = !sizes.length;
    filters.hidden = !items.length;
    reset();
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
filters.addEventListener("change", render);
byId("reset").addEventListener("click", reset);
retry.addEventListener("click", () => search(query.value));
byId("home").addEventListener("click", () => {
  pending?.abort();
  pending = undefined;
  results.hidden = true;
  document.body.classList.remove("shopping");
  query.value = "";
  query.setCustomValidity("");
  products.replaceChildren();
  query.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
byId("about").addEventListener("click", () => byId("info").showModal());
byId("studio").addEventListener("click", () => byId("access").showModal());
