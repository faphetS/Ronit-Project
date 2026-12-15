import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { motion } from "motion/react";
import { useCopy, useLocale } from "../../content/locale";
import type { Lead } from "../../data/types";
import { dayAt } from "../../lib/clock";
import { cx } from "../../lib/cx";
import { formatDate, formatDayMonth, formatPhone } from "../../lib/format";
import { PRESS_SCALE, springs } from "../../motion/springs";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import type { IconName } from "../../ui/icons";
import { KeyValue, type KeyValueItem } from "../../ui/KeyValue";
import { Ltr } from "../../ui/Ltr";
import { Skeleton } from "../../ui/states";
import type { SurfaceVariant } from "../../ui/Surface";
import { existingLeadId, phoneLongEnough } from "./add-lead";
import { initialOf, instagramHref, telHref, whatsappHref } from "./leads-model";
import { useLeadsUrl } from "./leads-url";
import { useAddLeadPhone, useCan, useMaySee, useSetLeadOptOut } from "../../data/queries";
import { useToast } from "../../ui/toast-context";
import { errorText } from "../greetings/messages-model";
import { OptOutSwitch } from "../shared/OptOutSwitch";
import { GroupLinks, NoteComposer, NoteList } from "./LeadNotes";
import { LeadStatusControl } from "./LeadStatusControl";

const HEADING = { 1: "h1", 2: "h2", 3: "h3" } as const;

/** The small muted heading over a part of the detail ("ב-Monday", "הערות ושיחות"), like the board's labels. */
const PART_HEADING = "mb-2 text-[13px] font-medium text-mute";

interface LeadHeaderProps {
  lead: Lead;
  /** h2 in the desktop panel, h1 on the phone screen. */
  level: 1 | 2;
  /** The desktop panel's 400px column: a smaller face, so the name keeps its width. */
  compact?: boolean;
  /** "card" on the white panel over the board, where a glass face wouldn't show. */
  surface?: "glass" | "card";
}

/**
 * Avatar, name, what she asked about, and under them the status, so long names keep their width (beside the name,
 * the status left the panel's name a word per line).
 */
export function LeadHeader({ lead, level, compact = false, surface = "glass" }: LeadHeaderProps) {
  const { leadsCopy: copy } = useCopy();
  const Heading = HEADING[level];
  const service = lead.service ? copy.services[lead.service] : copy.noService;
  return (
    <div className="flex items-center gap-3.5">
      <Avatar initial={initialOf(lead.name)} tone={surface === "card" ? "sand" : "glass"} size={compact ? "md" : "lg"} />
      <div className="min-w-0 flex-1">
        <Heading className="text-display-3 font-light text-balance break-words text-ink">{lead.name}</Heading>
        <p className="mt-1 text-small text-mute">
          {service}
          {lead.archived ? `${copy.separator}${copy.archived}` : null}
        </p>
        <div className="mt-2.5">
          <LeadStatusControl lead={lead} />
        </div>
      </div>
    </div>
  );
}

interface ContactLinkProps {
  href: string;
  icon: IconName;
  label: string;
  solid?: boolean;
  /** Opens in a new tab: the name says so. */
  newTabLabel?: string;
}

/** A pill link in the family of Button, which cannot point outside the app. 44px tall on phones. */
function ContactLink({ href, icon, label, solid = false, newTabLabel }: ContactLinkProps) {
  return (
    <motion.a
      href={href}
      target={newTabLabel ? "_blank" : undefined}
      rel={newTabLabel ? "noopener noreferrer" : undefined}
      aria-label={newTabLabel}
      whileTap={{ scale: PRESS_SCALE }}
      transition={springs.ui}
      className={cx(
        "inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-[14px] leading-none font-medium whitespace-nowrap transition-colors lg:h-[38px]",
        solid ? "bg-ink text-cream hover:bg-black" : "text-ink ring-1 ring-ink/28 ring-inset hover:bg-white/65",
      )}
    >
      <Icon name={icon} size={16} />
      {label}
    </motion.a>
  );
}

/** WhatsApp and a phone call, side by side; her Instagram profile for a lead with only a username; nothing with neither. */
export function LeadContactLinks({ lead }: { lead: Pick<Lead, "phone" | "instagramUsername"> }) {
  const { leadsCopy: copy } = useCopy();
  if (lead.phone) {
    return (
      <div className="flex gap-2">
        <ContactLink href={whatsappHref(lead.phone)} icon="chat" label={copy.detail.whatsapp} newTabLabel={copy.detail.newTab(copy.detail.whatsapp)} solid />
        <ContactLink href={telHref(lead.phone)} icon="phone" label={copy.detail.call} />
      </div>
    );
  }
  if (!lead.instagramUsername) return null;
  return (
    <div className="flex gap-2">
      <ContactLink
        href={instagramHref(lead.instagramUsername)}
        icon="instagram"
        label={copy.detail.openInstagram}
        newTabLabel={copy.detail.newTab(copy.detail.openInstagram)}
        solid
      />
    </div>
  );
}

/**
 * "הוספת טלפון" for a lead who has none, so she can join a trip and get messages. Full Leads access only. A number
 * another lead has offers that lead instead. Nothing shows for a lead who has a phone.
 */
export function LeadAddPhone({ lead, surface }: { lead: Lead; surface: SurfaceVariant }) {
  const { leadsCopy: copy, uiCopy } = useCopy();
  const text = copy.addPhone;
  const toast = useToast();
  const save = useAddLeadPhone();
  const canAdd = useCan("leads", "full");
  const { leadHref } = useLeadsUrl();
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  // The lead that already has this number, after a LEAD_EXISTS.
  const [existing, setExisting] = useState<string | null>(null);
  // False once the form is gone: the request goes on, and its result then reaches her as a toast.
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (lead.phone || !canAdd) return null;

  const close = () => {
    setOpen(false);
    setPhone("");
    setMessage("");
    setExisting(null);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending || sending.current) return;
    if (!phoneLongEnough(phone)) {
      setMessage(copy.add.problems.phone);
      return;
    }
    sending.current = true;
    try {
      await save.mutateAsync({ id: lead.id, phone: phone.trim() });
      toast.show({ message: text.saved });
      if (mounted.current) close();
    } catch (error) {
      const id = existingLeadId(error);
      if (!mounted.current) {
        toast.show({ message: id ? copy.add.exists : errorText({ "has-phone": text.hasPhone }, error, text.failed), tone: "warning" });
        return;
      }
      setExisting(id);
      setMessage(id ? copy.add.exists : errorText({ "has-phone": text.hasPhone }, error, text.failed));
    } finally {
      sending.current = false;
    }
  };

  if (!open) {
    return (
      <Button variant="outline" size="sm" icon="phone" onClick={() => setOpen(true)} className="self-start">
        {text.button}
      </Button>
    );
  }
  return (
    <form aria-label={text.button} onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-2.5">
      <Field
        label={text.label}
        icon="phone"
        name="lead-phone"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        dir="ltr"
        autoFocus
        onPaper={surface === "card"}
        value={phone}
        onChange={(value) => {
          setPhone(value);
          setMessage("");
          setExisting(null);
        }}
      />
      <p role="status" className="min-h-5 text-small text-status-warning">
        {message}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {text.save}
        </Button>
        <Button variant="outline" size="sm" onClick={close}>
          {uiCopy.cancel}
        </Button>
        {existing ? (
          <Button variant="outline" size="sm" icon="forward" to={leadHref(existing)}>
            {copy.add.open}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** Phone and Instagram username when they're known, source, service, the first contact and the calls. */
export function LeadFacts({ lead, surface }: { lead: Lead; surface: SurfaceVariant }) {
  const { leadsCopy: copy } = useCopy();
  const { locale } = useLocale();
  const inquiry = lead.inquiryOn ? dayAt(lead.inquiryOn) : new Date(lead.createdAt);
  const lastCall = lead.lastCallOn ? formatDayMonth(dayAt(lead.lastCallOn), locale) : null;
  const items: KeyValueItem[] = [
    ...(lead.phone ? [{ key: "phone", label: copy.detail.phone, value: <Ltr>{formatPhone(lead.phone)}</Ltr> }] : []),
    ...(lead.instagramUsername ? [{ key: "instagram", label: copy.detail.instagram, value: <Ltr>{`@${lead.instagramUsername}`}</Ltr> }] : []),
    { key: "source", label: copy.detail.source, value: copy.sources[lead.source] },
    { key: "service", label: copy.detail.service, value: lead.service ? copy.services[lead.service] : copy.noService },
    { key: "inquiry", label: copy.detail.inquiry, value: formatDate(inquiry, locale) },
    { key: "calls", label: copy.detail.calls, value: copy.detail.callsLine(lead.calls, lastCall) },
  ];
  return <KeyValue items={items} surface={surface} />;
}

/** "Don't send messages" for the lead's number, once the lead's own card has it. Full Leads access changes it. */
export function LeadOptOut({ lead, surface }: { lead: Lead; surface: SurfaceVariant }) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.optOut;
  const toast = useToast();
  const setOptOut = useSetLeadOptOut();
  const canChange = useCan("leads", "full");
  const maySee = useMaySee("leads", "full");
  // A lead with no number has no messages to stop.
  if (!lead.phone) return null;
  const change = (optedOut: boolean) =>
    setOptOut.mutate(
      { id: lead.id, optedOut },
      {
        onSuccess: () => toast.show({ message: optedOut ? copy.turnedOn(lead.name) : copy.turnedOff(lead.name) }),
        // NO_NUMBER: a number WhatsApp can't take gets no messages anyway.
        onError: (error) => toast.show({ message: errorText({ "no-number": copy.noNumber }, error, copy.failed), tone: "warning" }),
      },
    );
  return (
    <OptOutSwitch
      optedOut={lead.messagesOptOut}
      onChange={change}
      disabled={!canChange || setOptOut.isPending}
      lockLine={maySee ? null : copy.lockedLeads}
      surface={surface}
    />
  );
}

/** The lead's next step and last Instagram message, when there are any. The CRM is the one place to work: no outside links. */
export function LeadExtras({ lead }: { lead: Lead }) {
  const { leadsCopy: copy } = useCopy();
  if (!lead.nextStep && !lead.lastMessage) return null;
  return (
    <div className="flex flex-col gap-3">
      {lead.nextStep ? <LeadText label={copy.detail.nextStep} text={lead.nextStep} /> : null}
      {lead.lastMessage ? <LeadText label={copy.detail.lastMessage} text={lead.lastMessage} /> : null}
    </div>
  );
}

function LeadText({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-caption text-mute">{label}</p>
      <p className="mt-0.5 text-small break-words whitespace-pre-line text-copy">
        <bdi>{text}</bdi>
      </p>
    </div>
  );
}

interface LeadHistoryProps {
  lead: Lead;
  level: 2 | 3;
  /** Kept so callers state the card they sit on. */
  surface?: SurfaceVariant;
}

/** Notes and call summaries, CRM and Monday together, newest first. People with full Leads access can add, edit and delete. */
export function LeadHistory({ lead, level }: LeadHistoryProps) {
  const { leadsCopy: copy } = useCopy();
  const headingId = useId();
  const Heading = HEADING[level];
  const canWrite = useCan("leads", "full");

  return (
    <section aria-labelledby={headingId}>
      <Heading id={headingId} className={PART_HEADING}>
        {copy.detail.history}
      </Heading>
      {canWrite ? <NoteComposer leadId={lead.id} /> : null}
      {lead.history.length > 0 ? <NoteList lead={lead} /> : <p className="text-small text-mute">{copy.detail.noHistory}</p>}
    </section>
  );
}

/** The CRM groups the lead is in. */
export function LeadGroups({ lead, level }: { lead: Lead; level: 2 | 3 }) {
  const { leadsCopy: copy } = useCopy();
  const headingId = useId();
  const Heading = HEADING[level];
  return (
    <section aria-labelledby={headingId}>
      <Heading id={headingId} className={PART_HEADING}>
        {copy.detail.groups}
      </Heading>
      <GroupLinks lead={lead} />
    </section>
  );
}

/** The header while the lead loads. */
export function LeadHeaderSkeleton() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3.5">
      <span className="size-[76px] shrink-0 overflow-hidden rounded-full">
        <Skeleton className="size-full" />
      </span>
      <span className="flex flex-1 flex-col gap-2.5">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-3.5 w-1/3" />
      </span>
    </div>
  );
}

/** The rest of the detail while it loads: contact buttons, details, the Monday part and the notes. */
export function LeadBodySkeleton() {
  const { states } = useCopy();
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-[18px]">
      <span className="sr-only">{states.loading}</span>
      <div aria-hidden="true" className="flex gap-2">
        <Skeleton className="h-[38px] flex-1" />
        <Skeleton className="h-[38px] flex-1" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-[22px] py-2">
        {["w-24", "w-16", "w-12", "w-20"].map((width) => (
          <div key={width} className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-14" />
            <Skeleton className={cx("h-3.5", width)} />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="flex flex-wrap gap-2">
        {["w-16", "w-20", "w-28", "w-32"].map((width) => (
          <Skeleton key={width} className={cx("h-10", width)} />
        ))}
      </div>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/4" />
      </div>
    </div>
  );
}
