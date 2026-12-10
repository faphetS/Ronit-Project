import { useState } from "react";

/**
 * The page a paged list shows: the first again when `resetKey` changes, and never past the last. `turned` is true once
 * the reader turned a page, so the new page can fade in as a whole.
 */
export function usePage(total: number, pageSize: number, resetKey?: string) {
  const [state, setState] = useState({ resetKey, page: 1, turned: false });
  if (state.resetKey !== resetKey) setState({ resetKey, page: 1, turned: false });
  const current = state.resetKey === resetKey;
  return {
    page: current ? Math.min(state.page, Math.max(1, Math.ceil(total / pageSize))) : 1,
    turned: current && state.turned,
    goTo: (page: number) => setState({ resetKey, page, turned: true }),
  };
}
