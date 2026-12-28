/** What the listing explicitly includes, never evidence of opacity, age or safe coverage. */
export function swimPiece(name: string): "set" | "top" | "bottom" | "uncertain" | undefined {
  const title = name.toLowerCase().replace(/[-_–—]+/g, " ").replace(/\s+/g, " ").trim();
  if (title === "trunks" || /\bboard ?shorts?\b/.test(title)) return "bottom";
  if (!/\b(?:bikinis?|tankinis?|swim(?:suits?|wear|ming)?|bathing suits?)\b/.test(title)) return;
  if (/\bbikini (?:line|wax|razors?|trimmers?)\b/.test(title)) return;

  // The item for sale may mention a different listing in its styling advice.
  const [item] = title.split(/\b(?:pairs? with|match(?:es)? (?:our|the|your)|matching (?:tops?|bottoms?) sold separately|sold separately from|style with|wear with|shown with|model wears)\b/);
  // Exclusions describe missing products. Never use the excluded noun as the purchased half.
  if (/\b(?:not included|excluded|excludes?|without|sold individually|sold singly|optional)\b/.test(item)) return "uncertain";
  if (/\b(?:cover ?ups?|skirts?|sarongs?|wraps?|dresses?|tunics?)\b/.test(item)) return "uncertain";
  const upper = /\b(?:tops?|shirts?|rash ?guards?)\b/;
  const lower = /\b(?:bottoms?|trunks?|shorts)\b/;
  const top = upper.test(item), bottom = lower.test(item);
  const separate = /\b(?:sold|purchased|available|ordered) separately\b|\bseparates\b/.test(title);
  const single = /\b(tops?|bottoms?) only\b/.exec(item);
  if (single && !(top && bottom)) return upper.test(single[1]) ? "top" : "bottom";
  if (top && bottom) {
    if (separate || /\b(?:only|or)\b/.test(item)) return "uncertain";
    return /\b(?:sets?|(?:two|2) piece|(?:sold|purchased|bought) together|(?:tops?|bottoms?) included|both included)\b|\+/.test(item) ? "set" : "uncertain";
  }
  if (top) return "top";
  if (bottom) return "bottom";
  if (separate) return "uncertain";
  if (/\b(?:(?:one|1|two|2) piece|(?:bikini|tankini|swim|swimsuit|bathing suit) sets?)\b/.test(item)) return "set";
  return /\b(?:swimsuit|bathing suit)\b/.test(item) ? "set" : "uncertain";
}
