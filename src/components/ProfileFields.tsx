"use client";

// The profile inputs, shared by the sign-up form and the profile page.

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-vegetarian"],
] as const;
export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export type ProfileValues = {
  name: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
};

export default function ProfileFields({
  value,
  onChange,
}: {
  value: ProfileValues;
  onChange: (next: ProfileValues) => void;
}) {
  const set = (patch: Partial<ProfileValues>) => onChange({ ...value, ...patch });
  const toggle = (a: string) =>
    set({ allergens: value.allergens.includes(a) ? value.allergens.filter((x) => x !== a) : [...value.allergens, a] });

  return (
    <>
      <label>
        Name
        <input value={value.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} />
      </label>
      <div className="row">
        <label>
          City
          <select value={value.city} onChange={(e) => set({ city: e.target.value })}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select value={value.diet} onChange={(e) => set({ diet: e.target.value })}>
            {DIETS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Delivery address
        <input
          value={value.address}
          onChange={(e) => set({ address: e.target.value })}
          placeholder="Flat, street, area"
          maxLength={300}
        />
      </label>
      <fieldset>
        <legend>Allergens to avoid</legend>
        <div className="checks">
          {ALLERGENS.map((a) => (
            <label key={a} className="check">
              <input type="checkbox" checked={value.allergens.includes(a)} onChange={() => toggle(a)} />
              {a.replace("_", " ")}
            </label>
          ))}
        </div>
      </fieldset>
      <label>
        Usual budget per order (₹)
        <input
          type="number"
          min={50}
          max={100000}
          value={value.budget}
          onChange={(e) => set({ budget: Number(e.target.value) })}
        />
      </label>
    </>
  );
}
