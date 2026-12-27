// An invited member and a walk-in shopper must not share drafts, saved photos or an offline queue.
export const visitorScope = globalThis.document?.documentElement?.dataset.vestaVisitor;
if (visitorScope !== undefined && !/^[a-f0-9]{32}$/.test(visitorScope)) throw Error("Reopen Vesta in this browser.");
export const localKey = (key: string) => visitorScope ? key + "-" + visitorScope : key;
