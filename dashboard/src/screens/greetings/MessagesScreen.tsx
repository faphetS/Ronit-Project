import { motion } from "motion/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { PhoneTopBar } from "../../app/phone/PhoneTopBar";
import { useShell } from "../../app/useShell";
import { useCopy, useLocale } from "../../content/locale";
import { useCan, useCreateMessage, useMessages } from "../../data/queries";
import type { CustomMessageSummary } from "../../data/types";
import { now } from "../../lib/clock";
import { formatDate, formatDayMonth, formatNumber, formatTime } from "../../lib/format";
import { cardVariants } from "../../motion/variants";
import { Button } from "../../ui/Button";
import { CARD_PAGE_SIZE, DataTable, type DataColumn } from "../../ui/DataTable";
import { Headline } from "../../ui/Headline";
import { IconButton } from "../../ui/IconButton";
import { ListRow } from "../../ui/ListRow";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { SectionHeader } from "../../ui/SectionHeader";
import { EmptyState, ErrorState, LoadingBlock } from "../../ui/states";
import { StatusTag } from "../../ui/StatusTag";
import { Surface } from "../../ui/Surface";
import { useToast } from "../../ui/toast-context";
import { DeleteMessageDialog } from "./DeleteMessageDialog";
import { GreetingsSwitch } from "./GreetingsSwitch";
import { audienceLine, canDelete, errorText, MESSAGE_TONE } from "./messages-model";

const editorPath = (id: string) => `/greetings/messages/${encodeURIComponent(id)}`;

/** The office's custom messages, newest first: a table on desktop, a list on phones. A new one opens as a draft. */
export function MessagesScreen() {
  const phone = useShell() === "phone";
  const { messagesCopy: copy, leadsCopy } = useCopy();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const toast = useToast();
  const list = useMessages();
  const create = useCreateMessage();
  const canChange = useCan("greetings", "full");
  const [deleting, setDeleting] = useState<CustomMessageSummary | null>(null);
  const messages = list.data;

  const startNew = () =>
    create.mutate(
      { title: copy.defaultTitle(formatDate(now(), locale)) },
      {
        onSuccess: (made) => void navigate(editorPath(made.id)),
        onError: (error) => toast.show({ message: errorText(copy.errors, error, copy.createFailed), tone: "warning" }),
      },
    );

  const audience = (message: CustomMessageSummary) => audienceLine(message.audience, message.audience.groups, copy.audience.words, leadsCopy.status);
  const status = (message: CustomMessageSummary) => <StatusTag tone={MESSAGE_TONE[message.status]}>{copy.status[message.status]}</StatusTag>;
  // Once it goes out, how it went; before, when it goes.
  const results = (message: CustomMessageSummary) => {
    if (message.stats) return copy.list.results(formatNumber(message.stats.sent), formatNumber(message.stats.read), formatNumber(message.stats.failed));
    if (message.sendAt) {
      const at = new Date(message.sendAt);
      return copy.list.goesAt(formatDayMonth(at, locale), formatTime(at));
    }
    return copy.list.notYet;
  };

  const columns: DataColumn<CustomMessageSummary>[] = [
    {
      key: "title",
      header: copy.list.columns.title,
      isRowHeader: true,
      cell: (row) => (
        <Link to={editorPath(row.id)} className="font-medium text-ink underline-offset-3 hover:underline">
          {row.title}
        </Link>
      ),
    },
    { key: "audience", header: copy.list.columns.audience, wrap: true, cell: audience },
    { key: "status", header: copy.list.columns.status, cell: status },
    { key: "results", header: copy.list.columns.results, cell: results },
    {
      key: "actions",
      header: copy.list.columns.actions,
      srOnlyHeader: true,
      align: "end",
      cell: (row) =>
        canChange && canDelete(row.status) ? (
          <IconButton icon="trash" label={copy.list.delete(row.title)} tone="paper" size="sm" onClick={() => setDeleting(row)} />
        ) : null,
    },
  ];

  const newButton = canChange ? (
    <Button variant="outline" size="sm" icon="plus" onClick={startNew} disabled={create.isPending}>
      {copy.newMessage}
    </Button>
  ) : null;

  return (
    <ScreenFrame>
      {phone ? <PhoneTopBar /> : null}
      {phone ? (
        <GreetingsSwitch current="messages" />
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <Headline title={copy.title} soft={copy.soft} size="display" />
          {newButton ? (
            <motion.div variants={cardVariants} className="pb-1.5">
              {newButton}
            </motion.div>
          ) : null}
        </div>
      )}

      <Surface variant="card" compact={phone} aria-label={copy.list.label}>
        <SectionHeader title={copy.list.label} trailing={phone ? newButton : undefined} />
        {list.isPending ? <LoadingBlock lines={5} /> : null}
        {list.isError && messages === undefined ? <ErrorState onRetry={() => void list.refetch()} /> : null}
        {messages && messages.length === 0 ? <EmptyState message={copy.list.empty} /> : null}
        {messages && messages.length > 0 ? (
          phone ? (
            <ul>
              {messages.map((message) => (
                <ListRow
                  key={message.id}
                  as="li"
                  to={editorPath(message.id)}
                  title={message.title}
                  titleEnd={status(message)}
                  description={audience(message)}
                  note={results(message)}
                  chevron
                />
              ))}
            </ul>
          ) : (
            <DataTable
              label={copy.list.label}
              columns={columns}
              rows={messages}
              rowKey={(message) => message.id}
              rowHref={(message) => editorPath(message.id)}
              pageSize={CARD_PAGE_SIZE}
            />
          )
        ) : null}
      </Surface>

      <DeleteMessageDialog message={deleting} onClose={() => setDeleting(null)} />
    </ScreenFrame>
  );
}
