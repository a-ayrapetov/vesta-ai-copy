import { Link } from "wouter";
import { money } from "./api";
import { Card } from "./Rail";
import { useMine } from "./Mine";

export function Saved() {
  const { ready, saved, problem } = useMine();
  const items = ready ? saved : undefined;
  const total = items?.reduce((sum, i) => sum + (i.priceCents ?? 0), 0) ?? 0;
  return (
    <div className="page">
      <h1>Saved</h1>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {items?.length === 0 && (
        <>
          <p className="lead">Nothing here yet. Tap the tag on anything you like and it waits for you here.</p>
          <Link href="/" className="button main">Find something</Link>
        </>
      )}
      {items && items.length > 0 && (
        <>
          <p className="lead">{items.length} {items.length === 1 ? "piece" : "pieces"}, {money(total)} together. Prices are from the day you saved them.</p>
          <ul className="wall">{items.map((item) => <Card key={item.id} item={item} />)}</ul>
        </>
      )}
    </div>
  );
}
