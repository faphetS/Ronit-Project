import { motion } from "motion/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { PhoneTopBar } from "../../app/phone/PhoneTopBar";
import { useShell } from "../../app/useShell";
import { useCopy, useLocale } from "../../content/locale";
import { MESSAGE_TOKENS } from "../../data/messages";
import { useCan, useGroups, useMaySee, useMessage, useUpdateMessage } from "../../data/queries";
import { MESSAGE_TEXT_LIMIT, MESSAGE_TITLE_LIMIT, sameAudience, singleGroupId } from "../../data/rules";
import { NotFoundError } from "../../data/services";
import { useServices } from "../../data/services-context";
import type { CustomMessage } from "../../data/types";
import { isoDay, now } from "../../lib/clock";
import { cx } from "../../lib/cx";
import { formatDayMonth, formatNumber, formatRelative, formatTime } from "../../lib/format";
import { cardVariants } from "../../motion/variants";
import { Button } from "../../ui/Button";
import { ChipGroup, type ChipOption } from "../../ui/ChipGroup";
import { Field } from "../../ui/Field";
import { Headline } from "../../ui/Headline";
import { IconButton } from "../../ui/IconButton";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { SectionHeader } from "../../ui/SectionHeader";
import { StageBar } from "../../ui/StageBar";
import { EmptyState, ErrorState, LoadingBlock, LockNote } from "../../ui/states";
import { Steps } from "../../ui/Steps";
import { Surface } from "../../ui/Surface";
import { Switch } from "../../ui/Switch";
import { TextArea } from "../../ui/TextArea";
import { TextLink } from "../../ui/TextLink";
import { useToast } from "../../ui/toast-context";
import { AudienceBuilder } from "./AudienceBuilder";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { useTextDirection } from "./hooks";
import { MediaField } from "./MediaField";
import { MessagePreview } from "./MessagePreview";
import { MessageSendCard } from "./MessageSendCard";
import {
  afterSave,
  audienceLine,
  canDelete,
  draftFrom,
  errorText,
  groupNameMisplaced,
  isOpen,
  messageStepIndex,
  messageSteps,
  patchFrom,
  rebaseDraft,
  usesFirstName,
  type Draft,
} from "./messages-model";

/** The date and time fields, in the look of the editor's other fields. */
const DATE_INPUT = "h-12 rounded-full bg-sand-light px-4 text-[15px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60";

/** Desktop: Messages / the message's title, with a way back. Phones have the top bar's back arrow. */
function Breadcrumb({ title }: { title: string | null }) {
  const { messagesCopy: copy } = useCopy();
  return (
    <motion.nav variants={cardVariants} aria-label={copy.editor.breadcrumb} className="flex items-center gap-2.5 text-small">
      <IconButton icon="back" label={copy.editor.back} to="/greetings/messages" size="sm" />
      <TextLink to="/greetings/messages">{copy.title}</TextLink>
      <span aria-hidden="true" className="text-mute">
        /
      </span>
      {title ? (
        <span aria-current="page" className="text-mute">
          {title}
        </span>
      ) : null}
    </motion.nav>
  );
}

/** One part of the editor: its heading, then what it holds. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <SectionHeader id={id} title={title} level={3} flush />
      {children}
    </section>
  );
}

/** A custom message's page, /greetings/messages/:messageId. A page on desktop, a pushed screen on phones. */
export function MessageEditorScreen() {
  const { messageId = "" } = useParams();
  const phone = useShell() === "phone";
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.editor;
  const query = useMessage(messageId);
  const message = query.data;

  return (
    <ScreenFrame>
      {phone ? <PhoneTopBar title={copy.title} /> : <Breadcrumb title={message?.title ?? null} />}
      {query.error instanceof NotFoundError ? (
        <Surface variant="card" compact={phone}>
          <EmptyState
            message={copy.notFound}
            action={
              <Button variant="outline" size="sm" to="/greetings/messages">
                {copy.backToList}
              </Button>
            }
          />
        </Surface>
      ) : message ? (
        <MessageEditor key={message.id} message={message} phone={phone} />
      ) : query.isError ? (
        <Surface variant="card" compact={phone}>
          <ErrorState onRetry={() => void query.refetch()} />
        </Surface>
      ) : (
        <Surface variant="card" compact={phone}>
          <LoadingBlock lines={6} />
        </Surface>
      )}
    </ScreenFrame>
  );
}

interface MessageEditorProps {
  message: CustomMessage;
  phone: boolean;
}

/**
 * The editor. It keeps a draft of what Save sends (the title saves on its own), marks unsaved changes, and carries
 * them over when the saved message changes under it: a save, a step on the send card, a poll.
 */
function MessageEditor({ message, phone }: MessageEditorProps) {
  const { messagesCopy: copy, leadsCopy } = useCopy();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const toast = useToast();
  const { messages } = useServices();
  const canChange = useCan("greetings", "full");
  const maySeeFull = useMaySee("greetings", "full");
  const listsGroups = useCan("customers", "view");
  const groups = useGroups({ enabled: listsGroups });
  const update = useUpdateMessage();
  const rename = useUpdateMessage();
  const fieldRef = useRef<HTMLDivElement>(null);
  useTextDirection(fieldRef, locale);
  const lengthId = useId();
  const noteId = useId();
  const [saved, setSaved] = useState(message);
  const [draft, setDraft] = useState(() => draftFrom(message, now()));
  const [deleting, setDeleting] = useState(false);
  // The saved message changed: what wasn't touched follows it, what was stays as typed.
  if (saved !== message) {
    setSaved(message);
    const next = rebaseDraft(draft, saved, message, now());
    // The same audience keeps its object, so the builder doesn't take it for a new choice.
    setDraft(sameAudience(next.audience, draft.audience) ? { ...next, audience: draft.audience } : next);
  }

  const editable = canChange && isOpen(message.status);
  const changes = patchFrom(draft, message);
  const dirty = Object.keys(changes).length > 0;
  const change = (fields: Partial<Draft>) => setDraft((before) => ({ ...before, ...fields }));

  /** Saves the draft's changes and says what that did to the message's step. False when it didn't save. */
  const persist = async (): Promise<boolean> => {
    // The token chips can push the text past its limit; the server would only refuse it.
    if (draft.message.trim().length > MESSAGE_TEXT_LIMIT) {
      toast.show({ message: copy.editor.overLimit, tone: "warning" });
      return false;
    }
    try {
      const after = await update.mutateAsync({ id: message.id, patch: changes });
      const outcome = afterSave(message, after);
      toast.show({
        message:
          outcome === "back-to-writing" ? copy.editor.savedBackToWriting : outcome === "back-to-approval" ? copy.editor.savedBackToApproval : copy.editor.saved,
      });
      return true;
    } catch (error) {
      toast.show({ message: errorText(copy.errors, error, copy.editor.saveFailed), tone: "warning" });
      return false;
    }
  };

  // The title saves on its own, when the field is left or Enter is pressed.
  const saveTitle = () => {
    const title = draft.title.trim();
    if (!editable || rename.isPending || title === message.title) return;
    if (!title) {
      toast.show({ message: copy.editor.titleEmpty, tone: "warning" });
      change({ title: message.title });
      return;
    }
    rename.mutate(
      { id: message.id, patch: { title } },
      {
        onSuccess: () => toast.show({ message: copy.editor.titleSaved }),
        onError: (error) => toast.show({ message: errorText(copy.errors, error, copy.editor.titleFailed), tone: "warning" }),
      },
    );
  };

  // {שם הקבוצה} in the preview: the one trip's name, from the saved message or the groups list.
  const groupId = singleGroupId(draft.audience);
  const groupName = groupId
    ? ([...message.audience.groups, ...(groups.data ?? [])].find((group) => group.id.toLowerCase() === groupId)?.name ?? null)
    : null;
  const mediaUrl = message.media ? messages.mediaUrl(message.id, message.media.id) : "";
  const soft = audienceLine(message.audience, message.audience.groups, copy.audience.words, leadsCopy.status);
  const steps = messageSteps(message.status, copy.steps, copy.stoppedStep);
  const misplaced = groupNameMisplaced(draft.message, draft.audience);
  const length = draft.message.trim().length;
  // The saved time (or now, for "as soon as it's approved") falls in a quiet time: shown while the time on screen is the saved one.
  const quietAt = changes.sendAt === undefined && message.quietUntil ? new Date(message.quietUntil) : null;
  const lockLine = !isOpen(message.status) ? copy.editor.closed : maySeeFull ? null : copy.editor.locked;
  const tokens = [
    { label: copy.editor.tokens.firstName, token: MESSAGE_TOKENS.firstName },
    ...(groupId ? [{ label: copy.editor.tokens.groupName, token: MESSAGE_TOKENS.groupName }] : []),
  ];
  const whenOptions: ChipOption<Draft["when"]>[] = [
    { value: "approved", label: copy.when.approved },
    { value: "at", label: copy.when.at },
  ];

  const titlePart = (
    <Part title={copy.editor.titlePart}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveTitle();
        }}
      >
        <Field
          label={copy.editor.titleLabel}
          icon="edit"
          name="message-title"
          value={draft.title}
          onChange={(title) => change({ title })}
          onBlur={saveTitle}
          maxLength={MESSAGE_TITLE_LIMIT}
          size="sm"
          onPaper
          disabled={!editable}
        />
      </form>
      <p className="text-caption text-mute">{copy.editor.titleNote}</p>
    </Part>
  );

  const whoPart = (
    <Part title={copy.editor.whoPart}>
      <AudienceBuilder
        audience={draft.audience}
        onChange={(audience) => change({ audience })}
        message={message}
        needsFirstName={usesFirstName(draft.message)}
        editable={editable}
      />
    </Part>
  );

  const textPart = (
    <Part title={copy.editor.textPart}>
      <div ref={fieldRef}>
        <TextArea
          label={copy.editor.textLabel}
          name="message-text"
          value={draft.message}
          onChange={(text) => change({ message: text })}
          placeholder={copy.editor.textPlaceholder}
          rows={phone ? 6 : 8}
          onPaper
          tokens={tokens}
          describedBy={`${lengthId} ${noteId}`}
          maxLength={MESSAGE_TEXT_LIMIT}
          disabled={!editable}
        />
      </div>
      <p id={lengthId} className={cx("text-caption", length > MESSAGE_TEXT_LIMIT ? "text-status-warning" : "text-mute")}>
        {copy.editor.length(formatNumber(length), formatNumber(MESSAGE_TEXT_LIMIT))}
      </p>
      <p id={noteId} className="text-caption text-mute">
        {copy.editor.paragraphNote}
      </p>
      {misplaced ? <p className="text-small text-status-warning">{copy.editor.groupNameMisplaced}</p> : null}
      <div className="flex items-start justify-between gap-4 rounded-inner bg-sand-light px-4 py-3">
        <div className="min-w-0">
          <p className="text-small font-medium text-ink">{copy.editor.ad.label}</p>
          <p className="text-caption text-mute">{copy.editor.ad.note}</p>
        </div>
        <Switch checked={draft.isAd} onChange={(isAd) => change({ isAd })} label={copy.editor.ad.label} disabled={!editable} />
      </div>
      <MediaField message={message} editable={editable} />
    </Part>
  );

  const whenPart = (
    <Part title={copy.editor.whenPart}>
      <ChipGroup
        id="message-when"
        label={copy.when.label}
        options={whenOptions}
        value={draft.when}
        onChange={(when) => {
          if (editable) change({ when });
        }}
        onPaper
        disabled={!editable}
      />
      {draft.when === "at" ? (
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-mute">{copy.when.day}</span>
            <input
              type="date"
              dir="ltr"
              value={draft.day}
              min={isoDay(now())}
              disabled={!editable}
              onChange={(event) => {
                if (event.target.value) change({ day: event.target.value });
              }}
              className={DATE_INPUT}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-mute">{copy.when.time}</span>
            <input
              type="time"
              dir="ltr"
              value={draft.time}
              step={300}
              disabled={!editable}
              onChange={(event) => {
                if (event.target.value) change({ time: event.target.value });
              }}
              className={DATE_INPUT}
            />
          </label>
        </div>
      ) : null}
      {quietAt ? <p className="text-small text-status-warning">{copy.when.quietUntil(formatDayMonth(quietAt, locale), formatTime(quietAt))}</p> : null}
      <p className="text-caption text-mute">{copy.when.quietNote}</p>
    </Part>
  );

  const saveRow = editable ? (
    <motion.div
      variants={cardVariants}
      className={cx("surface-glass flex flex-wrap items-center justify-between gap-3 rounded-inner px-4 py-3", !phone && "sticky bottom-4 z-10")}
    >
      <p className={cx("text-small", dirty ? "font-medium text-ink" : "text-mute")}>
        {dirty ? copy.editor.unsaved : copy.editor.allSaved(formatRelative(new Date(message.savedAt), now(), locale))}
      </p>
      <Button size="sm" onClick={() => void persist()} disabled={!dirty || update.isPending}>
        {copy.editor.save}
      </Button>
    </motion.div>
  ) : lockLine ? (
    <LockNote className="px-1">{lockLine}</LockNote>
  ) : null;

  // The server sends the lines of the saved switch's wording: while the switch has an unsaved change, the text shows alone.
  const framed = draft.isAd === message.isAd;
  const preview = (
    <Surface variant="glass" compact={phone} aria-label={copy.preview.title} className="flex flex-col gap-3">
      <SectionHeader title={copy.preview.title} surface="glass" flush />
      <MessagePreview
        text={draft.message}
        frame={framed ? message.frame : null}
        media={message.media}
        mediaUrl={mediaUrl}
        groupName={groupName}
        time={draft.when === "at" ? draft.time : undefined}
        showSender={!phone}
      />
      {framed ? null : <p className="text-caption text-mute">{copy.preview.frameOnSave}</p>}
    </Surface>
  );

  const sendCard = <MessageSendCard message={message} dirty={dirty} saveChanges={persist} phone={phone} />;

  const deleteButton =
    canChange && canDelete(message.status) ? (
      <Button variant="outline" size="sm" icon="trash" onClick={() => setDeleting(true)}>
        {copy.remove.button}
      </Button>
    ) : null;
  const deleteDialog = (
    <DeleteMessageDialog
      message={deleting ? message : null}
      onClose={() => setDeleting(false)}
      onDeleted={() => void navigate("/greetings/messages", { replace: true })}
    />
  );

  if (phone) {
    return (
      <>
        <motion.div variants={cardVariants} className="surface-glass flex flex-col gap-3 rounded-inner px-[18px] py-3.5">
          <Headline title={message.title} soft={soft} size="display-3" />
          <StageBar stages={steps.map((step) => step.label)} current={messageStepIndex(message.status)} surface="glass" />
        </motion.div>
        <Surface variant="card" compact aria-label={copy.editor.title} className="flex flex-col gap-6">
          {titlePart}
          {whoPart}
          {textPart}
        </Surface>
        {preview}
        <Surface variant="card" compact aria-label={copy.editor.whenPart}>
          {whenPart}
        </Surface>
        {saveRow}
        {sendCard}
        {deleteButton ? <div className="flex justify-center">{deleteButton}</div> : null}
        {deleteDialog}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <Headline title={message.title} soft={soft} size="display-2" />
        <motion.div variants={cardVariants} className="flex flex-wrap items-center justify-end gap-3 pb-1.5">
          {/* A block around the pill, so the pill keeps its own width. */}
          <div>
            <Steps steps={steps} label={copy.stepsLabel} pill />
          </div>
          {deleteButton}
        </motion.div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-5 lg:col-span-7">
          <Surface variant="card" aria-label={copy.editor.title} className="flex flex-col gap-7">
            {titlePart}
            {whoPart}
            {textPart}
            {whenPart}
          </Surface>
          {saveRow}
        </div>
        <div className="flex flex-col gap-5 lg:sticky lg:top-4 lg:col-span-5">
          {preview}
          {sendCard}
        </div>
      </div>
      {deleteDialog}
    </>
  );
}
