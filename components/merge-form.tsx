import Link from "next/link";
import { buttonClass, fieldClass, ghostClass, kickerClass, labelClass } from "@/components/ui";

export type MergeField = {
  name: string;
  label: string;
  thisValue: string;
  otherValue: string;
  /** How each value reads, when that differs from the stored value (an organization id shows its name). */
  thisShown?: string;
  otherShown?: string;
};

type Side = { id: string; name: string; summary: string };

/** Step one of a merge: choose the other record. Look-alikes are listed first. */
export function MergePicker({
  base,
  thisName,
  candidates,
  likely,
  keepOther = false,
}: {
  base: string;
  thisName: string;
  candidates: { id: string; name: string }[];
  likely: { id: string; name: string }[];
  /** Carries "keep the other one" through to step two. */
  keepOther?: boolean;
}) {
  const likelyIds = new Set(likely.map((row) => row.id));
  const rest = candidates.filter((row) => !likelyIds.has(row.id));
  if (candidates.length === 0) return <p className="text-sm text-muted">There is nothing else on the book to merge with.</p>;
  return (
    <form method="get" action={base} className="space-y-3">
      {keepOther ? <input type="hidden" name="keep" value="other" /> : null}
      <label className="block">
        <span className={labelClass}>Merge {thisName} with</span>
        <select name="with" required defaultValue={likely[0]?.id ?? ""} className={fieldClass}>
          <option value="" disabled>
            Choose one
          </option>
          {likely.length ? (
            <optgroup label="Looks the same">
              {likely.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <optgroup label={likely.length ? "Everyone else" : "On the book"}>
            {rest.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <button type="submit" className={buttonClass}>
        Compare
      </button>
    </form>
  );
}

/** Step two: which record stays, and which value to keep where the two differ. */
export function MergeForm({
  action,
  backHref,
  self,
  other,
  fields,
  defaultKeep,
}: {
  action: (formData: FormData) => void | Promise<void>;
  backHref: string;
  self: Side;
  other: Side;
  fields: MergeField[];
  defaultKeep: "this" | "other";
}) {
  const differing = fields.filter((field) => field.thisValue.trim() !== field.otherValue.trim());
  const same = fields.filter((field) => field.thisValue.trim() === field.otherValue.trim());
  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="thisId" value={self.id} />
      <input type="hidden" name="otherId" value={other.id} />
      {same.map((field) => (
        <input key={field.name} type="hidden" name={field.name} value={field.thisValue} />
      ))}

      <fieldset className="space-y-2">
        <legend className={labelClass}>Which record stays</legend>
        {[
          { value: self.id, side: self, key: "this" as const },
          { value: other.id, side: other, key: "other" as const },
        ].map(({ value, side, key }) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input type="radio" name="keepId" value={value} defaultChecked={defaultKeep === key} className="mt-1 accent-current" />
            <span>
              <span className="font-medium">{side.name}</span>
              <span className="block text-muted">{side.summary}</span>
            </span>
          </label>
        ))}
        <p className="text-sm text-muted">The other one is deleted once everything on it has moved across.</p>
      </fieldset>

      {differing.length ? (
        <fieldset className="space-y-4">
          <legend className={labelClass}>Where they differ, keep</legend>
          {differing.map((field) => {
            // An empty value is rarely the one to keep.
            const pickOther = !field.thisValue.trim() && Boolean(field.otherValue.trim());
            return (
              <div key={field.name}>
                <p className={kickerClass}>{field.label}</p>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  {[
                    { value: field.thisValue, shown: field.thisShown, checked: !pickOther },
                    { value: field.otherValue, shown: field.otherShown, checked: pickOther },
                  ].map((choice, index) => (
                    <label key={index} className="flex items-start gap-2 border border-line px-3 py-2 text-sm">
                      <input type="radio" name={field.name} value={choice.value} defaultChecked={choice.checked} className="mt-1 accent-current" />
                      <span className="break-words">{(choice.shown ?? choice.value) || <span className="text-muted">Blank</span>}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </fieldset>
      ) : (
        <p className="text-sm">The two have the same details.</p>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button type="submit" className={buttonClass}>
          Merge
        </button>
        <Link href={backHref} className={ghostClass}>
          Cancel
        </Link>
        <span className="text-sm text-muted">This cannot be undone.</span>
      </div>
    </form>
  );
}
