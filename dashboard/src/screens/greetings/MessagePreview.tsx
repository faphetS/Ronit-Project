import { useCopy } from "../../content/locale";
import { MESSAGE_TOKENS } from "../../data/messages";
import type { MessageFrame, MessageMedia } from "../../data/types";
import { ChatPreview } from "../../ui/ChatPreview";
import { Icon } from "../../ui/Icon";
import { Ltr } from "../../ui/Ltr";
import { fileSize, previewText } from "./messages-model";

interface MessagePreviewProps {
  text: string;
  /** The ready template's lines around the text, as the server sends them; null shows the text alone. */
  frame: MessageFrame | null;
  media: MessageMedia | null;
  /** The file's signed-in address (GET /messages/:id/media); "" shows the file as a tile. */
  mediaUrl: string;
  /** The trip's name for {שם הקבוצה}, when the message goes to one trip or group alone. */
  groupName: string | null;
  /** When it goes out, under the bubble. */
  time?: string;
  /** The business name and logo above the bubble. Off on phones. */
  showSender?: boolean;
  className?: string;
}

/**
 * The message as WhatsApp shows it: the file on top, the ready template's opening with a made-up first name, the text
 * as one paragraph, the closing line, then the footer. Right to left in English too, because the message is Hebrew.
 */
export function MessagePreview({ text, frame, media, mediaUrl, groupName, time, showSender = true, className }: MessagePreviewProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.preview;
  const values: Record<string, string> = {
    [MESSAGE_TOKENS.firstName]: copy.sampleName,
    ...(groupName ? { [MESSAGE_TOKENS.groupName]: groupName } : {}),
  };
  return (
    <div dir="rtl" className={className}>
      <ChatPreview
        text={previewText(frame, text, copy.empty)}
        values={values}
        time={time}
        showSender={showSender}
        header={media ? <MediaTile media={media} url={mediaUrl} /> : undefined}
        footer={frame?.footer ?? undefined}
        className="h-full"
      />
    </div>
  );
}

/** The file in the bubble: the picture or the video itself when it can load, otherwise a tile with its name and size. */
function MediaTile({ media, url }: { media: MessageMedia; url: string }) {
  const { messagesCopy } = useCopy();
  if (url && media.kind === "image") {
    return <img src={url} alt={media.fileName} className="max-h-[220px] w-full rounded-[14px] object-cover" />;
  }
  if (url && media.kind === "video") {
    return <video src={url} controls preload="metadata" aria-label={media.fileName} className="max-h-[220px] w-full rounded-[14px] bg-ink" />;
  }
  return (
    <div className="flex items-center gap-2.5 rounded-[14px] bg-sand-light px-3 py-2.5">
      <Icon name="attach" size={18} className="shrink-0 text-gold" />
      <div className="min-w-0">
        <p className="truncate text-small font-medium text-ink">{media.fileName}</p>
        <p className="text-caption text-mute">
          {messagesCopy.media.kinds[media.kind]} · <Ltr>{fileSize(media.sizeBytes)}</Ltr>
        </p>
      </div>
    </div>
  );
}
