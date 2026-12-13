import { useCopy } from "../../content/locale";
import { cx } from "../../lib/cx";
import { LockNote } from "../../ui/states";
import type { SurfaceVariant } from "../../ui/Surface";
import { MUTE_TEXT, STRONG_TEXT } from "../../ui/surface-tones";
import { Switch } from "../../ui/Switch";

interface OptOutSwitchProps {
  /** Undefined until the card's own data has it (GET /leads/:id, /customers/:id): nothing shows till then. */
  optedOut: boolean | undefined;
  onChange: (optedOut: boolean) => void;
  disabled: boolean;
  /** Who may change it, for a role that may not; null otherwise. */
  lockLine: string | null;
  surface?: SurfaceVariant;
  className?: string;
}

/** "Don't send messages" for one number: custom messages, holiday greetings and birthday greetings all skip it. */
export function OptOutSwitch({ optedOut, onChange, disabled, lockLine, surface = "card", className }: OptOutSwitchProps) {
  const { messagesCopy } = useCopy();
  const copy = messagesCopy.optOut;
  if (optedOut === undefined) return null;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className={cx("text-small font-medium", STRONG_TEXT[surface])}>{copy.label}</p>
          <p className={cx("text-caption", MUTE_TEXT[surface])}>{optedOut ? copy.on : copy.off}</p>
        </div>
        <Switch checked={optedOut} onChange={onChange} label={copy.label} onDark={surface === "ink"} disabled={disabled} />
      </div>
      {lockLine ? <LockNote>{lockLine}</LockNote> : null}
    </div>
  );
}
