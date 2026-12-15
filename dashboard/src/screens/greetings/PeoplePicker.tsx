import { useId, useState } from "react";
import { useCopy } from "../../content/locale";
import { QUICK_SEARCH_MIN, useQuickSearch } from "../../data/queries";
import type { PickedPerson } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatPhone } from "../../lib/format";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { useDebouncedValue } from "../customers/useDebouncedValue";

/** Who can be picked by hand. */
export type PickedKind = "customer" | "lead";

/** Results shown of each kind. */
const SHOWN = 5;

interface PeoplePickerProps {
  /** On the message already, lowercase as normalizeAudience keeps them. */
  customerIds: ReadonlySet<string>;
  leadIds: ReadonlySet<string>;
  onAdd: (kind: PickedKind, person: PickedPerson) => void;
}

/** Finds customers and leads by name or phone (the top bar's search, in the areas the role opens) to add one by one. */
export function PeoplePicker({ customerIds, leadIds, onAdd }: PeoplePickerProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.audience.picker;
  const [term, setTerm] = useState("");
  const settled = useDebouncedValue(term, 250);
  const search = useQuickSearch(settled);
  const typed = term.trim();
  const shown = typed.length >= QUICK_SEARCH_MIN;

  const customers: PickedPerson[] = (search.customers?.items ?? []).slice(0, SHOWN).map((customer) => ({
    id: customer.id,
    name: `${customer.firstName} ${customer.lastName}`.trim(),
    phone: customer.phone,
  }));
  const leads: PickedPerson[] = (search.leads ?? [])
    .filter((lead) => !lead.archived)
    .slice(0, SHOWN)
    // A lead with only Instagram has no number: a message leaves her out, and its count says so.
    .map((lead) => ({ id: lead.id, name: lead.name, phone: lead.phone ?? "" }));
  const found = customers.length + leads.length > 0;
  const waiting = settled.trim() !== typed || search.loading;
  const status = !shown ? copy.keepTyping : search.failed ? copy.failed : found ? "" : waiting ? copy.searching : copy.none(typed);

  return (
    <div className="flex flex-col gap-2">
      <Field
        label={copy.label}
        icon="search"
        name="message-people"
        type="search"
        placeholder={copy.placeholder}
        autoComplete="off"
        size="sm"
        onPaper
        value={term}
        onChange={setTerm}
      />
      <p aria-live="polite" className="min-h-5 text-caption text-mute">
        {status}
      </p>
      {shown ? (
        <>
          <ResultGroup title={copy.customers} kind="customer" people={customers} picked={customerIds} onAdd={onAdd} />
          <ResultGroup title={copy.leads} kind="lead" people={leads} picked={leadIds} onAdd={onAdd} />
        </>
      ) : null}
    </div>
  );
}

interface ResultGroupProps {
  title: string;
  kind: PickedKind;
  people: PickedPerson[];
  picked: ReadonlySet<string>;
  onAdd: (kind: PickedKind, person: PickedPerson) => void;
}

/** One kind of result: its heading, and a row per person that adds them, or says they're on the list. */
function ResultGroup({ title, kind, people, picked, onAdd }: ResultGroupProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.audience.picker;
  const titleId = useId();
  if (people.length === 0) return null;
  return (
    <div role="group" aria-labelledby={titleId} className="flex flex-col gap-0.5">
      <p id={titleId} className="px-2 text-caption font-medium text-mute">
        {title}
      </p>
      <ul className="flex flex-col">
        {people.map((person) => {
          const added = picked.has(person.id.toLowerCase());
          return (
            <li key={person.id}>
              <button
                type="button"
                disabled={added}
                aria-label={added ? copy.added(person.name) : copy.add(person.name)}
                onClick={() => onAdd(kind, person)}
                className="flex w-full items-center gap-3 rounded-inner px-2 py-2 text-start transition-colors enabled:hover:bg-sand-light"
              >
                <span aria-hidden="true" className={cx("grid size-7 shrink-0 place-items-center rounded-full", added ? "bg-ink text-cream" : "bg-sand-light text-ink")}>
                  <Icon name={added ? "check" : "plus"} size={14} />
                </span>
                <span className="min-w-0 flex-1 truncate text-small text-ink">{person.name}</span>
                {person.phone ? (
                  <span className="shrink-0 text-caption text-mute">
                    <Ltr>{formatPhone(person.phone)}</Ltr>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
