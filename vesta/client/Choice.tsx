import type { ProfileAudience } from "../shared/bodyProfile";

export const SHOP_FOR: [ProfileAudience, string][] = [["feminine", "Women's"], ["masculine", "Men's"], ["any", "Both"]];

export function Choice<T extends string>({ legend, value, options, onChange }: { legend: string; value?: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map(([v, label]) => <label key={v}><input type="radio" name={legend} checked={value === v} onChange={() => onChange(v)} /><span>{label}</span></label>)}
    </fieldset>
  );
}
