/** A rectangle in the drawing's own measure, before zoom. */
export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The room kept between the tree's edge and the drawing's, in screen pixels. */
const EDGE = 24

/** One axis: the tree centred where it fits; else `wanted`, moved so no room past its ends is lost. */
function along(start: number, size: number, pane: number, zoom: number, wanted: number): number {
  const drawn = size * zoom
  if (drawn + 2 * EDGE <= pane) return (pane - drawn) / 2 - start * zoom
  return Math.min(EDGE - start * zoom, Math.max(pane - EDGE - drawn - start * zoom, wanted))
}

/**
 * Where the drawing stands so that `card` is at `at`, a place on screen, as nearly as it can be with
 * the whole card in view and the tree filling the pane. Without a card the drawing stays at `from`,
 * moved only as far as the tree's edges ask.
 */
export function viewOfTree(
  tree: Box,
  pane: { readonly width: number; readonly height: number },
  zoom: number,
  held: { readonly card: Box; readonly at: { readonly x: number; readonly y: number } } | null,
  from: { readonly x: number; readonly y: number } = { x: 0, y: 0 },
): { readonly x: number; readonly y: number; readonly zoom: number } {
  const within = (at: number, size: number, room: number): number =>
    Math.max(EDGE, Math.min(room - EDGE - size * zoom, at))
  const wanted = held
    ? {
        x: within(held.at.x, held.card.width, pane.width) - held.card.x * zoom,
        y: within(held.at.y, held.card.height, pane.height) - held.card.y * zoom,
      }
    : from
  return {
    x: along(tree.x, tree.width, pane.width, zoom, wanted.x),
    y: along(tree.y, tree.height, pane.height, zoom, wanted.y),
    zoom,
  }
}

/**
 * Where the drawing stands so that `card` is at `at` again, wherever the tree is then. One past the
 * right or lower edge, as in a pane that has become smaller, is brought in as far as it goes.
 */
export function viewOfCard(
  card: Box,
  at: { readonly x: number; readonly y: number },
  pane: { readonly width: number; readonly height: number },
  zoom: number,
): { readonly x: number; readonly y: number; readonly zoom: number } {
  const within = (wanted: number, size: number, room: number): number =>
    Math.min(wanted, Math.max(EDGE, room - EDGE - size * zoom))
  return {
    x: within(at.x, card.width, pane.width) - card.x * zoom,
    y: within(at.y, card.height, pane.height) - card.y * zoom,
    zoom,
  }
}
