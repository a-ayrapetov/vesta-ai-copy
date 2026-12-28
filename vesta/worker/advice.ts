/** Answer the clothing question after the caller has chosen advice mode. */
export function clothingAdvice(message: string): string {
  const text = message.toLowerCase().replace(/[-\s]+/g, " ");
  const jeans = /\b(?:jeans|denim)\b/.test(text);
  const boots = /\bboots?\b/.test(text);
  const dress = /\bdress(?:es)?\b(?! (?:shirt|shoes?|pants)\b)/.test(text);
  const measuring = /\b(?:measur\w*|size|sizing|length|how long|tape)\b/.test(text);

  if (/\b(?:inseams?|inside leg)\b/.test(text))
    return "Lay your best-fitting pants flat with the legs straight. Measure along the inside seam from the crotch seam to the bottom of the hem. Check both legs.";
  if (measuring && /\bbelts?\b/.test(text))
    return "On a belt you wear at the same rise, measure from where the strap meets the buckle to the hole you use. If you don’t have one, run a tape through the belt loops. Check how the brand defines belt length.";
  if (measuring && /\bwaist\b/.test(text))
    return "Wrap a soft tape around your natural waist, keeping it level and comfortably snug. Breathe normally and read the measurement after a relaxed exhale. Compare the measurement with the brand’s size chart.";
  if (/\bpetite\b/.test(text))
    return "Petite cuts are usually scaled for shorter proportions. Compared with regular sizing, the rise, sleeve length and waist placement can all change. Compare those lengths on the brand’s chart with clothes that already fit.";
  if (/\bheight\b|\bhow tall\b/.test(text) && measuring)
    return "Height alone can’t guarantee a size. Measure the chest, waist and hips and compare them with the brand’s size chart. Check garment length separately.";

  const washing = /\b(?:wash\w*|clean\w*|launder\w*|care|maintain|dry|wet|stains?)\b/.test(text);
  if (washing && /\bsuede\b/.test(text))
    return "Let the suede dry naturally away from direct heat. Gently lift dirt with a suede brush, working in one direction. Test any cleaner on a hidden spot first.";
  if (washing && /\b(?:wool|woollen|woolen|cashmere)\b/.test(text))
    return "Check the care label first. For washable wool, follow the listed temperature and cycle, avoid wringing and reshape it as it dries. If it says dry clean only, use a professional cleaner.";
  if (washing && jeans)
    return "Check the care label first. Turn the jeans inside out and wash with similar colors at the temperature on the label. Hang to dry if the label allows.";
  if (washing)
    return "Check the care label for washing and drying instructions. What fabric is the piece made of?";

  if (/\b(?:cuff(?:s|ing|ed)?|roll(?:ing)? up|turn(?:ing)? up)\b/.test(text) && (jeans || /\b(?:pants|trousers|hems?)\b/.test(text))) {
    const edge = boots ? "the top of your boots" : /\b(?:shoes|sneakers|trainers)\b/.test(text) ? "your shoes" : "the ankle";
    return "Fold each hem outward about an inch. Smooth the seams and check both sides in a mirror. Aim for " + edge + " and add a second narrow fold if the fabric bunches.";
  }
  if (jeans && /\b(?:fits?|fitting|tight|loose|snug|baggy|pinch\w*|gap\w*|digging)\b/.test(text))
    return "Sit, bend and walk in the jeans. Check that the waistband stays in place without digging in and that the seams don’t pull across the hips or thighs.";
  if (/\b(?:sizes?|sizing|measurements?|fit)\b/.test(text))
    return "Compare your measurements with the brand’s size chart. Check whether the chart lists body or garment measurements. Compare garment dimensions with a similar piece that fits the way you like.";

  if (dress && /\b(?:work|office|professional|business)\b/.test(text)) {
    const anchor = /\bred dress\b/.test(text) ? "red dress" : "dress";
    return "For work, pair your " + anchor + " with a charcoal blazer and simple flats. If the office is casual, swap the blazer for a fine knit cardigan.";
  }
  if (dress)
    return "Try the dress with a short jacket for a defined waist or a longer cardigan for a relaxed line. Repeat one color from the dress in your shoes.";
  if (jeans && boots && /\b(?:shirts?|tops?|tees?|colou?rs?)\b/.test(text)) {
    if (/\bblue jeans\b/.test(text) && /\bblack boots?\b/.test(text))
      return "A white or ivory shirt gives the blue jeans some contrast. Charcoal works for a softer transition to the black boots.";
    return "Try a plain shirt in a lighter shade than the jeans for contrast, or match the shirt to the boots for a more coordinated look.";
  }
  if (boots)
    return "Let a straight trouser hem meet the top of the boots. Repeat the boot color in a belt or jacket to tie the outfit together.";
  return "Which piece are you working with, and what would you like to know about its fit, care or styling?";
}
