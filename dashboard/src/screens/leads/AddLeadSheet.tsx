import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useCopy } from "../../content/locale";
import { useAddLead } from "../../data/queries";
import type { LeadSource } from "../../data/types";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { SelectChip, type SelectChipOption } from "../../ui/SelectChip";
import { Sheet } from "../../ui/Sheet";
import { TextArea } from "../../ui/TextArea";
import { useToast } from "../../ui/toast-context";
import { EMPTY_DRAFT, existingLeadId, NAME_MAX, newLeadFrom, NOTE_MAX, type LeadDraft } from "./add-lead";
import { LEAD_SERVICES, LEAD_SOURCES } from "./leads-url";

/** "ידני" first: the form is for people who phone or walk in. */
const FORM_SOURCES: readonly LeadSource[] = ["manual", ...LEAD_SOURCES.filter((source) => source !== "manual")];

interface AddLeadSheetProps {
  open: boolean;
  onClose: () => void;
  /** Where a lead opens: the form offers the lead that already has these details. */
  leadHref: (id: string) => string;
}

/** "הוספת ליד": a short form for someone who phoned or walked in. She appears at the top of "חדש". */
export function AddLeadSheet({ open, onClose, leadHref }: AddLeadSheetProps) {
  const { leadsCopy: copy } = useCopy();
  return (
    <Sheet open={open} onClose={onClose} title={copy.add.title}>
      {/* Mounted only while open, so each opening starts empty. */}
      {open ? <AddLeadForm onClose={onClose} leadHref={leadHref} /> : null}
    </Sheet>
  );
}

/** A choice with its name above it, small, like the dates in the group form. The chip carries the name for screen readers. */
function ChoiceLabel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span aria-hidden="true" className="px-2 text-caption text-mute">
        {label}
      </span>
      {children}
    </div>
  );
}

function AddLeadForm({ onClose, leadHref }: Omit<AddLeadSheetProps, "open">) {
  const { leadsCopy: copy, uiCopy } = useCopy();
  const text = copy.add;
  const add = useAddLead();
  const navigate = useNavigate();
  const toast = useToast();
  const [draft, setDraft] = useState<LeadDraft>(EMPTY_DRAFT);
  const [message, setMessage] = useState("");
  // The lead that already has these details, after a LEAD_EXISTS.
  const [existing, setExisting] = useState<string | null>(null);

  const change = (patch: Partial<LeadDraft>) => {
    setDraft({ ...draft, ...patch });
    setMessage("");
    setExisting(null);
  };
  const services: SelectChipOption<LeadDraft["service"]>[] = [
    { value: "none", label: copy.noService },
    ...LEAD_SERVICES.map((service) => ({ value: service, label: copy.services[service] })),
  ];
  const sources: SelectChipOption<LeadSource>[] = FORM_SOURCES.map((source) => ({ value: source, label: copy.sources[source] }));

  // False once the sheet is closed: the request goes on, and its result then reaches her as a toast.
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The ref closes the gap before the mutation reports it is pending.
    if (add.isPending || sending.current) return;
    const result = newLeadFrom(draft);
    if ("problem" in result) {
      setMessage(text.problems[result.problem]);
      return;
    }
    sending.current = true;
    try {
      const lead = await add.mutateAsync(result.lead);
      toast.show({ message: text.added(lead.name) });
      if (mounted.current) onClose();
    } catch (error) {
      if (!mounted.current) {
        toast.show({ message: existingLeadId(error) ? text.exists : text.failed, tone: "warning" });
        return;
      }
      const id = existingLeadId(error);
      setExisting(id);
      setMessage(id ? text.exists : text.failed);
    } finally {
      sending.current = false;
    }
  };
  const openExisting = (id: string) => {
    onClose();
    void navigate(leadHref(id));
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3.5">
      <Field label={text.name} icon="user" name="lead-name" autoComplete="off" maxLength={NAME_MAX} onPaper value={draft.name} onChange={(name) => change({ name })} />
      <Field
        label={text.phone}
        icon="phone"
        name="lead-phone"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        dir="ltr"
        onPaper
        value={draft.phone}
        onChange={(phone) => change({ phone })}
      />
      <Field
        label={text.instagram}
        icon="instagram"
        name="lead-instagram"
        autoComplete="off"
        dir="ltr"
        spellCheck={false}
        maxLength={31}
        onPaper
        value={draft.instagramUsername}
        onChange={(instagramUsername) => change({ instagramUsername })}
      />
      <div className="flex gap-3">
        <ChoiceLabel label={text.service}>
          <SelectChip label={text.service} options={services} value={draft.service} onChange={(service) => change({ service })} surface="card" className="self-start" />
        </ChoiceLabel>
        <ChoiceLabel label={text.source}>
          <SelectChip label={text.source} options={sources} value={draft.source} onChange={(source) => change({ source })} surface="card" className="self-start" />
        </ChoiceLabel>
      </div>
      <TextArea label={text.note} name="lead-note" placeholder={text.note} rows={3} maxLength={NOTE_MAX} onPaper value={draft.note} onChange={(note) => change({ note })} />
      <p role="status" className="min-h-5 text-small text-status-warning">
        {message}
      </p>
      {existing ? (
        <Button variant="outline" size="sm" icon="forward" onClick={() => openExisting(existing)} className="-mt-2 self-start">
          {text.open}
        </Button>
      ) : null}
      <div className="flex gap-2.5">
        <Button type="submit" disabled={add.isPending} className="flex-1 lg:flex-none">
          {text.submit}
        </Button>
        <Button variant="outline" onClick={onClose} className="flex-1 lg:flex-none">
          {uiCopy.cancel}
        </Button>
      </div>
    </form>
  );
}
