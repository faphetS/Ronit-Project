import { motion } from "motion/react";
import { useId, useState, type ReactNode } from "react";
import { useCopy } from "../../content/locale";
import { useAudienceCount, useCan, useGroups, useMaySee } from "../../data/queries";
import { estimateSendDays, isEmptyAudience, LEAD_STATUSES, normalizeAudience } from "../../data/rules";
import type { CustomMessage, LeftOut, MessageAudience, PickedPerson } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatNumber } from "../../lib/format";
import { PRESS_SCALE, springs } from "../../motion/springs";
import { BigNumber } from "../../ui/BigNumber";
import { Icon } from "../../ui/Icon";
import { LockNote, Skeleton } from "../../ui/states";
import { TextLink } from "../../ui/TextLink";
import { useDebouncedValue } from "../customers/useDebouncedValue";
import { isCurrentGroup } from "../groups/groups";
import { isOpen } from "./messages-model";
import { PeoplePicker, type PickedKind } from "./PeoplePicker";

/** Why people are left out, in the order the count names them. */
const REASONS: ReadonlyArray<keyof LeftOut> = ["noPhone", "optedOut", "noFirstName", "duplicates"];

/** `list` with `item` added, or without it if it was there. */
function toggled<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item];
}

/** A choice that is on or off: all customers, a trip, a lead stage. On is dark with a check, as in ChipGroup. */
function ToggleChip({ on, disabled, onClick, children }: { on: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      whileTap={disabled ? undefined : { scale: PRESS_SCALE }}
      transition={springs.ui}
      className={cx(
        "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-medium whitespace-nowrap transition-colors lg:h-10",
        on ? "bg-ink text-cream" : cx("bg-sand-light text-copy", !disabled && "hover:bg-sand"),
        disabled && "cursor-default",
      )}
    >
      {on ? <Icon name="check" size={14} /> : null}
      {children}
    </motion.button>
  );
}

/** One kind of recipient: its name, then its choices. */
function Choices({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-caption font-medium text-mute">
        {title}
      </p>
      {children}
    </div>
  );
}

/** Someone picked by hand, with a way to take them off. */
function PickedChip({ name, removeLabel, onRemove }: { name: string; removeLabel: string; onRemove?: () => void }) {
  return (
    <span
      className={cx("inline-flex h-10 max-w-full items-center gap-1 rounded-full bg-sand-light text-[14px] font-medium text-copy", onRemove ? "ps-4 pe-1.5" : "px-4")}
    >
      <span className="truncate">{name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="grid size-7 shrink-0 place-items-center rounded-full text-mute transition-colors hover:bg-sand hover:text-ink"
        >
          <Icon name="close" size={14} />
        </button>
      ) : null}
    </span>
  );
}

interface AudienceBuilderProps {
  /** The draft's audience. */
  audience: MessageAudience;
  /** Gets the new audience as normalizeAudience keeps it. */
  onChange: (audience: MessageAudience) => void;
  /** The saved message: its groups' names, the people picked by hand, its step and the daily limit. */
  message: CustomMessage;
  /** The text greets by first name, so the count leaves out people without one. */
  needsFirstName: boolean;
  editable: boolean;
}

/**
 * Who gets the message: all customers, trips and groups, leads by stage and people picked by hand, in any mix. While
 * the message is open, a count follows the choices: how many get it, once per number, and why the others won't.
 * Groups and people show by name only to roles that see them; the rest is a lock line or a number.
 */
export function AudienceBuilder({ audience, onChange, message, needsFirstName, editable }: AudienceBuilderProps) {
  const { messagesCopy, leadsCopy, states } = useCopy();
  const copy = messagesCopy.audience;
  const seesCustomers = useMaySee("customers");
  const canPickCustomers = useCan("customers", "view");
  const canPickLeads = useCan("leads", "view");
  const groups = useGroups({ enabled: canPickCustomers });
  // People added in this visit, named until the message is saved with them.
  const [added, setAdded] = useState<ReadonlyMap<string, PickedPerson>>(() => new Map());
  // Counted once the choices rest for a moment, not at every click.
  const settled = useDebouncedValue(audience, 400);
  const counting = isOpen(message.status);
  const count = useAudienceCount(settled, needsFirstName, counting && !isEmptyAudience(settled));

  const change = (next: MessageAudience) => onChange(normalizeAudience(next));

  // The current trips and groups and any chosen past one; then the saved message's groups the list doesn't have
  // (all of them, for a role that can't list groups).
  const chosen = new Set(audience.groupIds);
  const listed = (groups.data ?? [])
    .filter((group) => isCurrentGroup(group) || chosen.has(group.id.toLowerCase()))
    .map((group) => ({ id: group.id.toLowerCase(), name: group.shortName || group.name }));
  const listedIds = new Set(listed.map((group) => group.id));
  const groupOptions = [
    ...listed,
    ...message.audience.groups.map((group) => ({ id: group.id.toLowerCase(), name: group.name })).filter((group) => !listedIds.has(group.id)),
  ];

  // People picked by hand: by name where the role sees them, otherwise only as a number.
  const names = new Map<string, PickedPerson>();
  for (const person of message.picked.customers ?? []) names.set(`customer:${person.id.toLowerCase()}`, person);
  for (const person of message.picked.leads ?? []) names.set(`lead:${person.id.toLowerCase()}`, person);
  for (const [key, person] of added) names.set(key, person);
  const picked = [
    ...(message.picked.customers === null ? [] : audience.customerIds.map((id) => ({ kind: "customer" as const, id }))),
    ...(message.picked.leads === null ? [] : audience.leadIds.map((id) => ({ kind: "lead" as const, id }))),
  ];
  const hidden = (message.picked.customers === null ? audience.customerIds.length : 0) + (message.picked.leads === null ? audience.leadIds.length : 0);
  const canAddPeople = editable && (canPickCustomers || canPickLeads);

  const add = (kind: PickedKind, person: PickedPerson) => {
    const id = person.id.toLowerCase();
    setAdded((before) => new Map(before).set(`${kind}:${id}`, person));
    if (kind === "customer") change({ ...audience, customerIds: [...audience.customerIds, id] });
    else change({ ...audience, leadIds: [...audience.leadIds, id] });
  };
  const remove = (kind: PickedKind, id: string) => {
    if (kind === "customer") change({ ...audience, customerIds: audience.customerIds.filter((entry) => entry !== id) });
    else change({ ...audience, leadIds: audience.leadIds.filter((entry) => entry !== id) });
  };

  const counted = count.data;
  // Dimmed while the number on screen is for earlier choices.
  const stale = count.isPlaceholderData || settled !== audience;
  const leftOut = counted
    ? REASONS.filter((reason) => counted.leftOut[reason] > 0).map((reason) => copy.count.leftOut[reason](formatNumber(counted.leftOut[reason])))
    : [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <ToggleChip on={audience.allCustomers} disabled={!editable} onClick={() => change({ ...audience, allCustomers: !audience.allCustomers })}>
          {copy.allCustomers}
        </ToggleChip>
      </div>

      <Choices title={copy.groups}>
        {groupOptions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {groupOptions.map((group) => (
              <ToggleChip
                key={group.id}
                on={chosen.has(group.id)}
                disabled={!editable}
                onClick={() => change({ ...audience, groupIds: toggled(audience.groupIds, group.id) })}
              >
                {group.name}
              </ToggleChip>
            ))}
          </div>
        ) : !canPickCustomers ? null : groups.isError ? (
          <p className="text-small text-mute">
            {copy.groupsFailed} <TextLink onClick={() => void groups.refetch()}>{states.retry}</TextLink>
          </p>
        ) : groups.isPending ? (
          <Skeleton className="h-10 w-full max-w-[320px]" />
        ) : (
          <p className="text-small text-mute">{copy.noGroups}</p>
        )}
        {seesCustomers ? null : <LockNote>{copy.groupsLocked}</LockNote>}
      </Choices>

      <Choices title={copy.leads}>
        <div className="flex flex-wrap gap-2">
          {LEAD_STATUSES.map((status) => (
            <ToggleChip
              key={status}
              on={audience.leadStatuses.includes(status)}
              disabled={!editable}
              onClick={() => change({ ...audience, leadStatuses: toggled(audience.leadStatuses, status) })}
            >
              {leadsCopy.status[status]}
            </ToggleChip>
          ))}
        </div>
      </Choices>

      {picked.length > 0 || hidden > 0 || canAddPeople ? (
        <Choices title={copy.picked}>
          {picked.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {picked.map(({ kind, id }) => {
                const name = names.get(`${kind}:${id}`)?.name || copy.someone;
                const removable = editable && (kind === "customer" ? canPickCustomers : canPickLeads);
                return <PickedChip key={`${kind}:${id}`} name={name} removeLabel={copy.remove(name)} onRemove={removable ? () => remove(kind, id) : undefined} />;
              })}
            </div>
          ) : null}
          {hidden > 0 ? <LockNote>{copy.hiddenPeople(hidden)}</LockNote> : null}
          {canAddPeople ? <PeoplePicker customerIds={new Set(audience.customerIds)} leadIds={new Set(audience.leadIds)} onAdd={add} /> : null}
        </Choices>
      ) : null}

      {counting ? (
        <div aria-live="polite" className="rounded-inner bg-sand-light px-4 py-3.5">
          {isEmptyAudience(audience) ? (
            <p className="text-small text-mute">{copy.count.none}</p>
          ) : counted ? (
            <div className={cx("flex flex-col gap-1.5 transition-opacity", stale && "opacity-60")}>
              <div className="flex items-end gap-3">
                <BigNumber value={counted.recipients} size={44} />
                <p className="pb-1 text-small text-mute">{copy.count.label}</p>
              </div>
              {leftOut.length > 0 ? (
                <p className="text-caption text-mute">
                  {copy.count.leftOutLabel} {leftOut.join(" · ")}
                </p>
              ) : null}
              {counted.recipients > 0 ? (
                <p className="text-caption text-mute">
                  {copy.count.days(estimateSendDays(counted.recipients, message.dailyLimit))} {copy.count.dailyLimit(formatNumber(message.dailyLimit))}
                </p>
              ) : null}
            </div>
          ) : count.isError ? (
            <p className="text-small text-mute">
              {copy.count.failed} <TextLink onClick={() => void count.refetch()}>{states.retry}</TextLink>
            </p>
          ) : (
            <Skeleton className="h-12 w-40" />
          )}
        </div>
      ) : null}
    </div>
  );
}
