import BOARD from '../data/board.json';

/** A tool page the board lists. A built tool waits under Soon, with its href, until it is opened. */
export interface ToolLink {
  id: string;
  title: string;
  text: string;
  href: string;
}

const links = (
  items: readonly { id?: string; title: string; text: string; href?: string | null }[],
): ToolLink[] =>
  items.flatMap((item) =>
    item.id && item.href ? [{ id: item.id, title: item.title, text: item.text, href: item.href }] : [],
  );

/** Open tools, in board order. `node scripts/open.ts <id>` moves a tool here from Soon. */
export const OPEN_TOOLS = links(BOARD.live);

/** Built but not opened: no link points to them, the build marks them noindex, and they carry a preview bar. */
export const SOON_TOOLS = links(BOARD.soon);
