import { motion } from "motion/react";
import { useId } from "react";
import { useCopy, useLocale } from "../../content/locale";
import { useMaySee, usePassportIntakes } from "../../data/queries";
import type { IntakeResult, PassportIntake } from "../../data/types";
import { now } from "../../lib/clock";
import { cx } from "../../lib/cx";
import { formatTime } from "../../lib/format";
import { useFirstKeys, type RowMotion } from "../../motion/cascade";
import { rowVariants } from "../../motion/variants";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { CountPill } from "../../ui/CountPill";
import { ListRow } from "../../ui/ListRow";
import { Ltr } from "../../ui/Ltr";
import { SectionHeader } from "../../ui/SectionHeader";
import { EmptyState, ErrorState, LockedState } from "../../ui/states";
import { StatusTag, type StatusTone } from "../../ui/StatusTag";
import { Surface } from "../../ui/Surface";
import { TextLink } from "../../ui/TextLink";
import { initialOf, intakesOn, reasonWords } from "./customer-helpers";
import { RowsSkeleton, TilesSkeleton } from "./Skeletons";
import { momentLabel } from "./when";

const RESULT_TONE: Record<IntakeResult, StatusTone> = {
  matched: "registered",
  "new-card": "sent",
  "needs-review": "warning",
  unreadable: "neutral",
};

/** One passport from WhatsApp, as a tile on the black card. */
function IntakeTile({ intake, row }: { intake: PassportIntake; row: RowMotion }) {
  const { customersCopy: copy } = useCopy();
  const { locale } = useLocale();
  const when = momentLabel(new Date(intake.receivedAt), now(), locale, copy.when);
  return (
    <motion.li variants={rowVariants} custom={row} className="flex flex-col gap-2.5 rounded-inner bg-white/6 p-4">
      <div className="flex items-center gap-3">
        <Avatar initial={initialOf(intake.name)} tone="ink" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-cream">{intake.name}</p>
          <p className="text-caption text-ink-mute">
            {when} · {intake.result === "matched" ? <Ltr>{intake.phone}</Ltr> : reasonWords(copy.inbox.reason, intake.reason)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusTag tone={RESULT_TONE[intake.result]} onDark>
          {copy.inbox.result[intake.result]}
        </StatusTag>
        {intake.customerId ? (
          <TextLink to={`/customers/${intake.customerId}`} surface="ink">
            {copy.inbox.open}
            <span className="sr-only">{copy.inbox.whose(intake.name)}</span>
          </TextLink>
        ) : intake.result === "needs-review" ? (
          // Reviewing a passport has no service yet, so the button is shown but disabled.
          <Button size="sm" onDark disabled>
            {copy.inbox.review}
            <span className="sr-only">{copy.inbox.whose(intake.name)}</span>
          </Button>
        ) : null}
      </div>
    </motion.li>
  );
}

/**
 * Desktop: the black WhatsApp passport inbox, with today's count and the passports waiting for a manual review. A role
 * without passports (sales, by default) sees a lock in it instead; the inbox is never asked for then.
 */
export function IntakeInbox({ className }: { className?: string }) {
  const { customersCopy: copy } = useCopy();
  const headingId = useId();
  const locked = !useMaySee("passports");
  const intakes = usePassportIntakes();
  const all = locked ? undefined : intakes.data;
  const today = all ? intakesOn(all, now()).length : null;
  const waiting = all?.filter((intake) => intake.result === "needs-review").length ?? 0;
  const isFirst = useFirstKeys(all?.map((intake) => intake.id) ?? []);
  return (
    <Surface variant="ink" aria-labelledby={headingId} className={cx("flex flex-col gap-4", className)}>
      <SectionHeader
        id={headingId}
        surface="ink"
        flush
        title={copy.inbox.title}
        titleAddon={today === null ? null : <CountPill surface="ink">{copy.inbox.today(today)}</CountPill>}
        trailing={
          waiting > 0 ? (
            <StatusTag tone="warning" onDark>
              {copy.inbox.waiting(waiting)}
            </StatusTag>
          ) : undefined
        }
      />
      {locked ? <LockedState surface="ink" message={copy.inbox.locked} className="flex-1" /> : null}
      {!locked && intakes.isPending ? <TilesSkeleton /> : null}
      {!locked && intakes.isError && !intakes.data ? <ErrorState onDark onRetry={() => void intakes.refetch()} /> : null}
      {all && all.length === 0 ? <EmptyState onDark message={copy.inbox.empty} /> : null}
      {all && all.length > 0 ? (
        // Two rows of tiles and part of the third: older passports scroll inside the card, so a busy day doesn't stretch
        // the page. Like the board's columns, the cut tile shows there's more. The list reaches past the tiles so their
        // focus rings aren't cut off.
        <ul className="no-scrollbar -m-2 grid max-h-[19rem] grid-cols-2 gap-2.5 overflow-y-auto p-2">
          {all.map((intake, index) => (
            <IntakeTile key={intake.id} intake={intake} row={{ index, cascade: isFirst(intake.id) }} />
          ))}
        </ul>
      ) : null}
    </Surface>
  );
}

/** Phone: today's WhatsApp passports as a list on the black card. Rows with a card open it. A lock for roles without passports. */
export function IntakeList() {
  const { customersCopy: copy } = useCopy();
  const headingId = useId();
  const locked = !useMaySee("passports");
  const intakes = usePassportIntakes();
  const today = !locked && intakes.data ? intakesOn(intakes.data, now()) : null;
  const isFirst = useFirstKeys(today?.map((intake) => intake.id) ?? []);
  return (
    <Surface variant="ink" compact aria-labelledby={headingId} className="pb-2">
      <SectionHeader
        id={headingId}
        surface="ink"
        flush
        title={copy.inbox.title}
        trailing={today ? <CountPill surface="ink">{copy.inbox.today(today.length)}</CountPill> : undefined}
      />
      {locked ? <LockedState surface="ink" message={copy.inbox.locked} /> : null}
      {!locked && intakes.isPending ? <RowsSkeleton onDark rows={3} /> : null}
      {!locked && intakes.isError && !intakes.data ? <ErrorState onDark onRetry={() => void intakes.refetch()} /> : null}
      {today && today.length === 0 ? <EmptyState onDark message={copy.inbox.emptyToday} /> : null}
      {today && today.length > 0 ? (
        <ul className="mt-1.5">
          {today.map((intake, index) => (
            <ListRow
              key={intake.id}
              as="li"
              row={{ index, cascade: isFirst(intake.id) }}
              surface="ink"
              to={intake.customerId ? `/customers/${intake.customerId}` : undefined}
              leading={<Avatar initial={initialOf(intake.name)} tone="ink" />}
              title={intake.name}
              description={`${formatTime(new Date(intake.receivedAt))} · ${intake.result === "matched" ? copy.inbox.result.matched : reasonWords(copy.inbox.reason, intake.reason)}`}
              trailing={
                <StatusTag tone={RESULT_TONE[intake.result]} onDark>
                  {copy.inbox.resultShort[intake.result]}
                </StatusTag>
              }
            />
          ))}
        </ul>
      ) : null}
    </Surface>
  );
}
