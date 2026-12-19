import { useTranslation } from 'react-i18next';
import type { ObjectLinkGroup } from '../../data/ontologyApi';
import { fitLabel, neighborhoodLayout } from './neighborhoodLayout';

const SERIES_COLOR = (groupIndex: number) => `var(--finding-series-${(groupIndex % 8) + 1})`;

/* Boxes are fixed in viewBox units; these limits are what fits a 128 px (neighbour) / 200 px (hub) box at the
   token font sizes. `fitLabel` counts CJK as two units so a Chinese name is cut at the same visual width. */
const NODE_LABEL_UNITS = 18;
const HUB_LABEL_UNITS = 24;
const HUB_TYPE_UNITS = 20;

/**
 * One object and everything it is attached to, drawn as the star it is.
 *
 * The panel lists these groups one by one; a drawn star answers the question the list cannot — how the links are
 * distributed around the object at a glance. Clicking a neighbour opens it (the panel walks there), so the picture
 * is a way into the graph, not a dead end.
 */
export function ObjectNeighborhoodGraph({
  hubLabel,
  hubTypeName,
  groups,
  onOpen,
}: {
  hubLabel: string;
  hubTypeName: string;
  groups: ObjectLinkGroup[];
  onOpen: (typeId: string, objectId: string) => void;
}) {
  const { t } = useTranslation('explore');
  const layout = neighborhoodLayout(groups);

  if (layout.nodes.length === 0) {
    return <p className="object-neighborhood__hint">{t('objectSet.objectGraphEmpty')}</p>;
  }

  return (
    <div className="object-neighborhood">
      <svg
        className="object-neighborhood__svg"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-label={t('objectSet.objectGraph')}
      >
        {layout.nodes.map((node) => (
          <line
            key={`edge-${node.key}`}
            x1={layout.centerX}
            y1={layout.centerY}
            x2={node.x}
            y2={node.y}
            className="object-neighborhood__edge"
            style={{ stroke: SERIES_COLOR(node.groupIndex) }}
          />
        ))}
        {layout.nodes.map((node) => {
          const boxWidth = 128;
          const boxHeight = 26;
          const label = fitLabel(node.label, NODE_LABEL_UNITS);
          return (
            <g
              key={node.key}
              role="button"
              tabIndex={0}
              aria-label={t('objectSet.objectGraphOpen', { name: node.label })}
              className="object-neighborhood__node"
              onClick={() => onOpen(node.typeId, node.objectId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpen(node.typeId, node.objectId);
                }
              }}
            >
              <title>{node.label}</title>
              <rect
                x={node.x - boxWidth / 2}
                y={node.y - boxHeight / 2}
                width={boxWidth}
                height={boxHeight}
                rx={5}
                className="object-neighborhood__box"
                style={{ stroke: SERIES_COLOR(node.groupIndex) }}
              />
              <text x={node.x} y={node.y + 4} textAnchor="middle" className="object-neighborhood__label">
                {label}
              </text>
            </g>
          );
        })}
        <g>
          <rect
            x={layout.centerX - 100}
            y={layout.centerY - 20}
            width={200}
            height={40}
            rx={6}
            className="object-neighborhood__hubBox"
          />
          <text
            x={layout.centerX}
            y={layout.centerY - 5}
            textAnchor="middle"
            className="object-neighborhood__hubType"
          >
            {fitLabel(hubTypeName, HUB_TYPE_UNITS)}
          </text>
          <text
            x={layout.centerX}
            y={layout.centerY + 12}
            textAnchor="middle"
            className="object-neighborhood__hubLabel"
          >
            {fitLabel(hubLabel, HUB_LABEL_UNITS)}
          </text>
        </g>
      </svg>
      <ul className="object-neighborhood__legend">
        {layout.legend.map((group) => (
          <li key={`${group.linkTypeId}-${group.groupIndex}`} className="object-neighborhood__legendItem">
            <span
              className="object-neighborhood__swatch"
              style={{ background: SERIES_COLOR(group.groupIndex) }}
              aria-hidden
            />
            <span>
              {group.direction === 'in'
                ? t('objectSet.objectGraphIncoming', { name: group.name })
                : t('objectSet.objectGraphOutgoing', { name: group.name })}
            </span>
            <span className="object-neighborhood__legendTarget">{group.targetTypeName}</span>
            <span className="object-neighborhood__legendCount">
              {group.hasMore ? `${group.shown}+` : group.shown}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
