import type { OntologySchemaNode } from '../../graph/ontologySchemaGraphModel';
import { kindColor, withAlpha, type SchemaGraphPalette } from './schemaGraphTheme';

/**
 * One node of the schema graph, drawn as a card — the shape Palantir's lineage uses and the reason it reads at a
 * glance: a kind colour, the name, and one muted line saying what you are looking at.
 *
 * Everything is sized in world units scaled by `1 / globalScale`, so the card stays the same size on screen while the
 * graph zooms — text that shrinks with the zoom is text nobody can read.
 */
const PAD_X = 9;
const PAD_Y = 6;
const DOT_R = 3;
const DOT_GAP = 7;
const NAME_SIZE = 12;
const SUB_SIZE = 10;
const LINE_GAP = 1;
const RADIUS = 5;

export interface NodeCard {
  width: number;
  height: number;
  name: string;
  subtitle: string;
  nameSize: number;
  subSize: number;
}

export function nodeCard(
  ctx: CanvasRenderingContext2D,
  name: string,
  subtitle: string,
  globalScale: number
): NodeCard {
  const scale = 1 / globalScale;
  const nameSize = NAME_SIZE * scale;
  const subSize = SUB_SIZE * scale;
  ctx.font = `500 ${nameSize}px system-ui, sans-serif`;
  const nameWidth = ctx.measureText(name).width;
  ctx.font = `${subSize}px system-ui, sans-serif`;
  const subWidth = subtitle ? ctx.measureText(subtitle).width : 0;
  const textWidth = Math.max(nameWidth, subWidth);
  const height = PAD_Y * 2 * scale + nameSize + (subtitle ? LINE_GAP * scale + subSize : 0);
  const width = PAD_X * 2 * scale + DOT_R * 2 * scale + DOT_GAP * scale + textWidth;
  return { width, height, name, subtitle, nameSize, subSize };
}

export function paintNodeCard(
  ctx: CanvasRenderingContext2D,
  node: OntologySchemaNode,
  card: NodeCard,
  palette: SchemaGraphPalette,
  state: { selected: boolean; dimmed: boolean },
  globalScale: number
): void {
  const { x = 0, y = 0 } = node as { x?: number; y?: number };
  const scale = 1 / globalScale;
  const kind = node.kind ?? 'object';
  const color = kindColor(palette, kind);
  const left = x - card.width / 2;
  const top = y - card.height / 2;
  const radius = RADIUS * scale;

  ctx.save();
  if (state.dimmed) ctx.globalAlpha = 0.28;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(left, top, card.width, card.height, radius);
  else ctx.rect(left, top, card.width, card.height);
  ctx.fillStyle = state.selected ? palette.accentSubtle : palette.surface;
  ctx.fill();
  ctx.strokeStyle = state.selected
    ? palette.accent
    : kind === 'object'
      ? palette.border
      : withAlpha(color, 0.55);
  ctx.lineWidth = (state.selected ? 2 : 1) * scale;
  ctx.stroke();

  /* The kind dot: one colour per kind, so the legend is the only thing a reader has to learn. */
  ctx.beginPath();
  ctx.arc(left + (PAD_X + DOT_R) * scale, y, DOT_R * scale, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  const textLeft = left + (PAD_X + DOT_R * 2 + DOT_GAP) * scale;
  const textTop = top + PAD_Y * scale;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `500 ${card.nameSize}px system-ui, sans-serif`;
  ctx.fillStyle = palette.text;
  ctx.fillText(card.name, textLeft, textTop);
  if (card.subtitle) {
    ctx.font = `${card.subSize}px system-ui, sans-serif`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(card.subtitle, textLeft, textTop + card.nameSize + LINE_GAP * scale);
  }
  ctx.restore();
}
