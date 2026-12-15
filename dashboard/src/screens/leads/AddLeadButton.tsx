import { useState } from "react";
import { useCopy } from "../../content/locale";
import { useCan, useMaySee } from "../../data/queries";
import { cx } from "../../lib/cx";
import { GooButton } from "../../ui/GooButton";
import { LockNote } from "../../ui/states";
import { AddLeadSheet } from "./AddLeadSheet";

interface AddLeadButtonProps {
  /** Where a lead opens, for the form's "פתיחת הליד". */
  leadHref: (id: string) => string;
  size?: "md" | "sm";
  /** The side the button and its lock line keep to. */
  align?: "start" | "end";
  className?: string;
}

/**
 * "הוספת ליד" at the top of the Leads page. Full Leads access opens the form. Anyone else sees it locked, with a line
 * that says why, like the other locks.
 */
export function AddLeadButton({ leadHref, size = "md", align = "start", className }: AddLeadButtonProps) {
  const { leadsCopy: copy } = useCopy();
  const canAdd = useCan("leads", "full");
  const maySee = useMaySee("leads", "full");
  const [open, setOpen] = useState(false);
  return (
    <div className={cx("flex flex-col gap-1.5", align === "end" ? "items-end" : "items-start", className)}>
      <GooButton size={size} icon={maySee ? "plus" : "lock"} disabled={!canAdd} onClick={() => setOpen(true)}>
        {copy.add.button}
      </GooButton>
      {maySee ? null : <LockNote>{copy.add.locked}</LockNote>}
      <AddLeadSheet open={open} onClose={() => setOpen(false)} leadHref={leadHref} />
    </div>
  );
}
