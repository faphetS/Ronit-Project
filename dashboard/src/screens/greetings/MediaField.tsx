import { useRef, type ChangeEvent } from "react";
import { useCopy } from "../../content/locale";
import { useAttachMessageFile, useUpdateMessage } from "../../data/queries";
import { fileProblem, MEDIA_TYPES } from "../../data/rules";
import type { CustomMessage } from "../../data/types";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { useToast } from "../../ui/toast-context";
import { errorText, fileSize } from "./messages-model";

/** What the file picker offers: the types the server takes. */
const ACCEPT = Object.keys(MEDIA_TYPES).join(",");

interface MediaFieldProps {
  message: CustomMessage;
  /** The message is open and the person may change it. */
  editable: boolean;
}

/**
 * The message's one file: a picture, a video or a PDF. It attaches, or comes off, at once rather than with Save, and a
 * message past writing goes back to it: the file picks the ready template, and the approval's test was of the old one.
 */
export function MediaField({ message, editable }: MediaFieldProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.media;
  const toast = useToast();
  const attach = useAttachMessageFile();
  const update = useUpdateMessage();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = attach.isPending || update.isPending;
  const backToWriting = message.status !== "draft";
  const media = message.media;

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Emptied, so choosing the same file again still counts.
    event.target.value = "";
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) {
      toast.show({ message: copy.problems[problem], tone: "warning" });
      return;
    }
    attach.mutate(
      { id: message.id, file },
      {
        onSuccess: () => toast.show({ message: backToWriting ? copy.attachedBackToWriting : copy.attached }),
        onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.attachFailed), tone: "warning" }),
      },
    );
  };

  const remove = () =>
    update.mutate(
      { id: message.id, patch: { removeMedia: true } },
      {
        onSuccess: () => toast.show({ message: backToWriting ? copy.removedBackToWriting : copy.removed }),
        onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.removeFailed), tone: "warning" }),
      },
    );

  if (!media && !editable) return null;
  return (
    <div className="flex flex-col gap-2">
      {media ? (
        <div className="flex items-center gap-3 rounded-inner bg-sand-light px-4 py-3">
          <Icon name="attach" size={18} className="shrink-0 text-gold" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-small font-medium text-ink">{media.fileName}</p>
            <p className="text-caption text-mute">
              {copy.kinds[media.kind]} · <Ltr>{fileSize(media.sizeBytes)}</Ltr>
            </p>
          </div>
          {editable ? (
            <Button variant="outline" size="sm" icon="trash" onClick={remove} disabled={busy}>
              {copy.remove}
            </Button>
          ) : null}
        </div>
      ) : null}
      {editable ? (
        <>
          <input ref={inputRef} type="file" accept={ACCEPT} onChange={pick} tabIndex={-1} aria-hidden="true" className="sr-only" />
          <div>
            <Button variant="outline" size="sm" icon="attach" onClick={() => inputRef.current?.click()} disabled={busy || !message.filesReady}>
              {attach.isPending ? copy.uploading : media ? copy.replace : copy.attach}
            </Button>
          </div>
          <p className="text-caption text-mute">{message.filesReady ? copy.limits : copy.off}</p>
        </>
      ) : null}
    </div>
  );
}
