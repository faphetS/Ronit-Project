import { motion } from "motion/react";
import { useCopy } from "../content/locale";
import { cx } from "../lib/cx";
import { formatNumber } from "../lib/format";
import { PRESS_SCALE, springs } from "../motion/springs";
import { Icon } from "./Icon";

interface PagerProps {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  /** "ink" on the black card: cream text and a light ring, as its outline buttons. */
  surface?: "card" | "ink";
  className?: string;
}

const BUTTON =
  "inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[14px] font-medium whitespace-nowrap ring-1 ring-inset transition-colors disabled:opacity-40 disabled:hover:bg-transparent lg:h-[38px]";

const TONE = {
  card: { button: "text-ink ring-ink/15 hover:bg-sand-light", range: "text-mute" },
  ink: { button: "text-cream ring-white/30 hover:bg-white/8 focus-visible:outline-cream", range: "text-ink-mute" },
} as const;

/** Quiet paging under a list: which rows are showing, and the previous and next pages. Hidden when one page holds them all. */
export function Pager({ page, pageSize, total, onChange, surface = "card", className }: PagerProps) {
  const { uiCopy: copy } = useCopy();
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  const from = Math.min(total, (page - 1) * pageSize + 1);
  const to = Math.min(total, page * pageSize);
  const tone = TONE[surface];
  return (
    <nav aria-label={copy.pager.label} className={cx("flex flex-wrap items-center justify-between gap-3", className)}>
      <p className={cx("text-caption", tone.range)}>{copy.pager.range(formatNumber(from), formatNumber(to), formatNumber(total))}</p>
      <div className="flex items-center gap-2">
        <motion.button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)} whileTap={{ scale: PRESS_SCALE }} transition={springs.ui} className={cx(BUTTON, tone.button)}>
          {/* The forward chevron turned around points back, in either reading direction. */}
          <span className="inline-flex -scale-x-100">
            <Icon name="forward" size={16} />
          </span>
          {copy.pager.previous}
        </motion.button>
        <motion.button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)} whileTap={{ scale: PRESS_SCALE }} transition={springs.ui} className={cx(BUTTON, tone.button)}>
          {copy.pager.next}
          <Icon name="forward" size={16} />
        </motion.button>
      </div>
    </nav>
  );
}
