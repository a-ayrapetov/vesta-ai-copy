import { singleSize } from "./asked";

/** A bare M or 8 is a size only in a clear question about listed choices.
 * Keep the phone's selection of history fields in sync with the stylist. */
export function listingSizeQuestion(message: string) {
  const question = message.trim().replace(/[?.!]+$/, "");
  const sizing = /^(?:which(?: ones?| of (?:these|those|them))?|do (?:any of )?(?:these|those|they|them)) (?:comes?|(?:are|is) available) in (?:size )?(\w+(?:\.5)?)$/i.exec(question);
  if (sizing) return singleSize("size " + sizing[1]);
}
