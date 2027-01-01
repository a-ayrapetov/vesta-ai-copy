// Run before the first control is parsed. The full store can still be downloading.
// Hold only the last action on this page, never a copy of the text or a photo.
(() => {
  "use strict";
  const gate = new AbortController();
  const options = { capture: true, signal: gate.signal };
  const notice = () => document.getElementById("shop-start");
  let pending, timer, failed = false, interacted = false;

  function cancel() {
    pending = undefined;
    clearTimeout(timer);
    if (!failed && notice()) notice().hidden = true;
  }
  function withdraw() {
    interacted = true;
    cancel();
  }
  function unavailable() {
    cancel();
    failed = true;
    const bar = notice();
    if (bar) {
      bar.querySelector("span").textContent = "The shop couldn’t open.";
      bar.querySelector("a").hidden = bar.hidden = false;
    }
  }
  function waitFor(control) {
    withdraw();
    if (failed) return;
    pending = control;
    notice().hidden = false;
    timer = setTimeout(unavailable, 8000);
  }
  document.addEventListener("click", event => {
    const control = event.target.closest("button, a, summary, input");
    if (!control) return;
    withdraw();
    if (control.matches(".skip")) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      document.getElementById("query")?.focus();
    } else if (control.matches("[data-query], #studio, #photo-start, #ask-stylist, #about")) {
      event.preventDefault();
      waitFor(control);
    }
  }, options);
  document.addEventListener("submit", event => {
    if (event.target.id !== "search") return;
    event.preventDefault();
    waitFor(event.target);
  }, options);
  document.addEventListener("input", withdraw, options);
  document.addEventListener("keydown", event => { if (event.key === "Escape") withdraw(); }, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) withdraw(); }, options);
  window.addEventListener("pagehide", withdraw, options);
  // A deferred script must have initialized before DOMContentLoaded, even on a slow phone.
  document.addEventListener("DOMContentLoaded", unavailable, options);

  window.vestaShopReady = () => {
    delete window.vestaShopReady;
    gate.abort();
    const control = pending;
    failed = false;
    cancel();
    if (!control?.isConnected) return interacted;
    if (control.id === "search") control.requestSubmit();
    else control.click();
    return true;
  };
})();
