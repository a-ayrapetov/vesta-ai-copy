import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Item } from "../shared/types";
import { api } from "./api";

interface Shelf { items: Item[] | null; has: (id: string) => boolean; toggle: (item: Item) => void; problem: string }
const Context = createContext<Shelf>(null!);
export const useSaved = () => useContext(Context);

/** The saved list, shared by every card. A tap shows at once and is undone if the server refuses. */
export function SavedProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [problem, setProblem] = useState("");
  const load = useCallback(() => api<Item[]>("GET", "saved").then(setItems, (e: Error) => setProblem(e.message)), []);
  useEffect(() => void load(), [load]);

  const has = (id: string) => Boolean(items?.some((i) => i.id === id));
  const toggle = (item: Item) => {
    const saved = has(item.id);
    setProblem("");
    setItems((old) => (saved ? (old ?? []).filter((i) => i.id !== item.id) : [item, ...(old ?? [])]));
    api(saved ? "DELETE" : "PUT", saved ? `saved/${item.id}` : "saved", saved ? undefined : item).catch((e: Error) => { setProblem(e.message); void load(); });
  };
  return <Context.Provider value={{ items, has, toggle, problem }}>{children}</Context.Provider>;
}
