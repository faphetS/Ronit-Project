import { useIsMutating } from "@tanstack/react-query";
import { useState } from "react";
import { useCopy, useLocale } from "../../content/locale";
import { useCan, useMaySee, useMessage, useMessageAction, useWhatsAppStatus } from "../../data/queries";
import type { CustomMessage } from "../../data/types";
import { cx } from "../../lib/cx";
import { formatDayMonth, formatNumber, formatTime } from "../../lib/format";
import { BigNumber } from "../../ui/BigNumber";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { GooButton } from "../../ui/GooButton";
import { KeyValue, type KeyValueItem } from "../../ui/KeyValue";
import { SectionHeader } from "../../ui/SectionHeader";
import { LockNote } from "../../ui/states";
import { StatusTag } from "../../ui/StatusTag";
import { Surface } from "../../ui/Surface";
import { useToast } from "../../ui/toast-context";
import { useStaffLookup } from "../customers/useStaffLookup";
import { canResend, canStop, errorText, isOpen, MESSAGE_TONE, sendNotice, type SendNotice } from "./messages-model";

type Confirming = "submit" | "test" | "approve" | "stop" | "resend" | null;
type MessageMutation = ReturnType<typeof useMessageAction>;

interface MessageSendCardProps {
  message: CustomMessage;
  /** The editor holds changes that aren't saved. */
  dirty: boolean;
  /** Saves them; false when the save failed (the editor already said why). */
  saveChanges: () => Promise<boolean>;
  phone: boolean;
  className?: string;
}

/**
 * Sending, step by step: WhatsApp's review, a test to yourself, the approval, then the message going out, with a way
 * to stop it or to send it again to the ones it didn't reach. Says what stands in the way, and who stopped it.
 */
export function MessageSendCard({ message, dirty, saveChanges, phone, className }: MessageSendCardProps) {
  const { messagesCopy } = useCopy();
  const { locale } = useLocale();
  const copy = messagesCopy.send;
  const toast = useToast();
  const staff = useStaffLookup();
  const whatsapp = useWhatsAppStatus();
  // The query the editor reads: asked again as the approval opens, so the number it names is fresh.
  const current = useMessage(message.id);
  const canAct = useCan("greetings", "full");
  const maySee = useMaySee("greetings", "full");
  const submit = useMessageAction("submit");
  const sendTest = useMessageAction("sendTest");
  const approve = useMessageAction("approve");
  const stop = useMessageAction("stop");
  const resend = useMessageAction("resendFailed");
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [saving, setSaving] = useState(false);
  // A save, a rename or a file change for this message is in flight: what it holds is not settled yet.
  const changing = useIsMutating({ predicate: (m) => (m.state.variables as { id?: string } | undefined)?.id === message.id }) > 0;

  const at = (iso: string) => {
    const date = new Date(iso);
    return { date: formatDayMonth(date, locale), time: formatTime(date) };
  };
  const rate = copy.rateValue(formatNumber(message.rate.messages), formatNumber(message.rate.everyMinutes));
  const recipients = message.count?.recipients ?? 0;
  const pending = saving || submit.isPending || sendTest.isPending || approve.isPending || stop.isPending || resend.isPending;
  // When sending really starts: once the quiet time the saved time falls in ends, or at the saved time.
  const startsAt = message.quietUntil ?? message.sendAt;
  const starts = startsAt ? at(startsAt) : null;

  /** Runs one step and says how it went; the dialog closes either way. */
  const run = (mutation: MessageMutation, done: (after: CustomMessage) => string, failed: string) =>
    mutation.mutate(message.id, {
      onSuccess: (after) => toast.show({ message: done(after) }),
      onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, failed), tone: "warning" }),
      onSettled: () => setConfirming(null),
    });

  const ask = (next: Exclude<Confirming, null>) => {
    if (changing && (next === "submit" || next === "test" || next === "approve")) {
      toast.show({ message: copy.stillSaving, tone: "warning" });
      return;
    }
    // The test and the approval go by the saved message, so unsaved changes come first.
    if (dirty && (next === "test" || next === "approve")) {
      toast.show({ message: copy.saveFirst, tone: "warning" });
      return;
    }
    if (next === "approve") void current.refetch();
    setConfirming(next);
  };

  // Unsaved changes are saved first, so WhatsApp reviews what's on screen.
  const confirmSubmit = async () => {
    setSaving(true);
    const ready = !dirty || (await saveChanges());
    setSaving(false);
    if (!ready) {
      setConfirming(null);
      return;
    }
    run(
      submit,
      (after) => (after.status === "awaiting-approval" ? copy.reviewedAtOnce : after.status === "draft" ? copy.rejectedAtOnce : copy.submitted),
      copy.submitFailed,
    );
  };

  const notice = sendNotice(message, whatsapp.data);
  const notices: Record<SendNotice, string> = {
    rejected: copy.rejected(message.template?.reason || null),
    paused: copy.paused,
    disabled: copy.disabled,
    "not-connected": copy.notConnected,
    "not-sending": copy.notSending,
    nobody: copy.nobody,
  };
  const warning = notice !== null && notice !== "not-connected" && notice !== "not-sending";

  const stoppedAt = message.stoppedAt ? at(message.stoppedAt) : null;
  const statusLine =
    message.status === "in-review"
      ? copy.waiting
      : message.status === "scheduled" && starts
        ? copy.approvedNote(starts.date, starts.time)
        : message.status === "stopped" && stoppedAt
          ? copy.stoppedNote(stoppedAt.date, stoppedAt.time, staff(message.stoppedByUserId)?.name ?? null)
          : message.status === "awaiting-approval" && canAct
            ? message.testedByYou
              ? copy.tested
              : copy.needsTest
            : null;

  // Before it goes out: when, how fast and for how long. Once it goes: how the sends stand.
  const stats = message.stats;
  const going = message.status === "sending" || message.status === "completed" || message.status === "stopped";
  const sendAt = message.sendAt ? at(message.sendAt) : null;
  const facts: KeyValueItem[] =
    stats && going
      ? [
          { key: "delivered", label: copy.stats.delivered, value: formatNumber(stats.delivered) },
          { key: "read", label: copy.stats.read, value: formatNumber(stats.read) },
          { key: "failed", label: copy.stats.failed, value: formatNumber(stats.failed) },
          ...(stats.waiting > 0 ? [{ key: "waiting", label: copy.stats.waiting, value: formatNumber(stats.waiting) }] : []),
          ...(stats.skipped > 0 ? [{ key: "skipped", label: copy.stats.skipped, value: formatNumber(stats.skipped) }] : []),
        ]
      : [
          { key: "when", label: copy.when, value: sendAt ? copy.whenAt(sendAt.date, sendAt.time) : copy.whenApproved },
          { key: "rate", label: copy.rate, value: rate },
          ...(message.estimatedDays !== null && recipients > 0 ? [{ key: "days", label: copy.days, value: copy.daysValue(message.estimatedDays) }] : []),
        ];

  const testable = message.status === "awaiting-approval" || message.status === "scheduled";
  const hasActions = canAct && (message.status === "draft" || testable || canStop(message.status) || canResend(message));
  const locked = !maySee && (isOpen(message.status) || canStop(message.status) || canResend(message));
  const size = phone ? "sm" : "md";

  return (
    <>
      <Surface variant="card" compact={phone} aria-label={copy.title} className={cx("flex flex-col gap-4", className)}>
        <SectionHeader
          title={copy.title}
          trailing={<StatusTag tone={MESSAGE_TONE[message.status]}>{messagesCopy.status[message.status]}</StatusTag>}
          flush
        />
        <div className="flex flex-wrap items-start gap-6">
          <div className="min-w-[120px]">
            <BigNumber value={stats && going ? stats.sent : recipients} size={phone ? 56 : 72} countUp />
            <p className="mt-1.5 text-small text-mute">{stats && going ? copy.stats.sent : copy.recipients}</p>
          </div>
          <KeyValue items={facts} className="min-w-0 flex-1" />
        </div>
        {notice ? <p className={cx("text-small", warning ? "text-status-warning" : "text-mute")}>{notices[notice]}</p> : null}
        {statusLine ? <p className="text-small text-mute">{statusLine}</p> : null}
        {hasActions ? (
          <div className="flex flex-wrap items-center gap-2.5">
            {message.status === "draft" ? (
              <GooButton size={size} onClick={() => ask("submit")} disabled={!(whatsapp.data?.connected ?? false) || pending || changing}>
                {copy.submit}
              </GooButton>
            ) : null}
            {message.status === "awaiting-approval" ? (
              <GooButton size={size} icon="check" onClick={() => ask("approve")} disabled={!message.testedByYou || recipients === 0 || pending || changing}>
                {copy.approve}
              </GooButton>
            ) : null}
            {testable ? (
              <Button variant="outline" size={size} icon="chat" onClick={() => ask("test")} disabled={pending || changing}>
                {copy.test}
              </Button>
            ) : null}
            {canStop(message.status) ? (
              <Button variant="outline" size={size} onClick={() => ask("stop")} disabled={pending}>
                {copy.stop}
              </Button>
            ) : null}
            {canResend(message) ? (
              <Button variant="outline" size={size} onClick={() => ask("resend")} disabled={pending}>
                {copy.resend}
              </Button>
            ) : null}
          </div>
        ) : null}
        {locked ? <LockNote>{copy.locked}</LockNote> : null}
      </Surface>

      <ConfirmDialog
        open={confirming === "submit"}
        title={copy.submitTitle}
        description={
          <>
            <p>{copy.submitBody}</p>
            {dirty ? <p className="mt-2">{copy.savesFirst}</p> : null}
          </>
        }
        confirmLabel={copy.submitConfirm}
        pending={saving || submit.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void confirmSubmit()}
      />
      <ConfirmDialog
        open={confirming === "test"}
        title={copy.testTitle}
        description={copy.testBody}
        confirmLabel={copy.testConfirm}
        pending={sendTest.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(sendTest, () => copy.testSent, copy.testFailed)}
      />
      <ConfirmDialog
        open={confirming === "approve"}
        title={copy.approveTitle(message.title, recipients, formatNumber(recipients))}
        description={starts ? copy.approveAt(starts.date, starts.time, rate) : copy.approveNow(rate)}
        confirmLabel={copy.approveConfirm}
        pending={approve.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(approve, () => copy.approved, copy.approveFailed)}
      />
      <ConfirmDialog
        open={confirming === "stop"}
        title={copy.stopTitle}
        description={copy.stopBody}
        confirmLabel={copy.stopConfirm}
        pending={stop.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(stop, () => copy.stopped, copy.stopFailed)}
      />
      <ConfirmDialog
        open={confirming === "resend"}
        title={copy.resendTitle}
        description={copy.resendBody}
        confirmLabel={copy.resendConfirm}
        pending={resend.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run(resend, () => copy.resent, copy.resendFailed)}
      />
    </>
  );
}
