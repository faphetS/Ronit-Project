import { useState } from "react";
import { useCopy } from "../../content/locale";
import { useDeleteMessage } from "../../data/queries";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useToast } from "../../ui/toast-context";
import { errorText } from "./messages-model";

interface DeleteMessageDialogProps {
  /** The message to delete; null keeps the dialog closed. */
  message: { id: string; title: string } | null;
  onClose: () => void;
  /** After it's gone, like moving from its editor to the list. */
  onDeleted?: () => void;
}

/** Asks before deleting a message that isn't approved yet, then deletes it. */
export function DeleteMessageDialog({ message, onClose, onDeleted }: DeleteMessageDialogProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.remove;
  const toast = useToast();
  const remove = useDeleteMessage();
  // The last message asked about, so its title stays while the dialog closes.
  const [shown, setShown] = useState(message);
  if (message && message !== shown) setShown(message);

  const confirm = () => {
    if (!message) return;
    const { id, title } = message;
    remove.mutate(id, {
      onSuccess: () => {
        toast.show({ message: copy.done(title) });
        onDeleted?.();
      },
      onError: (error) => toast.show({ message: errorText(messagesCopy.errors, error, copy.failed), tone: "warning" }),
      onSettled: () => onClose(),
    });
  };

  return (
    <ConfirmDialog
      open={message !== null}
      title={copy.title(shown?.title ?? "")}
      description={copy.body}
      confirmLabel={copy.confirm}
      pending={remove.isPending}
      onCancel={onClose}
      onConfirm={confirm}
    />
  );
}
