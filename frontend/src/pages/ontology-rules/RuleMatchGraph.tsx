import { useTranslation } from 'react-i18next';
import type { RuleMatch } from '../../data/ontologyRulesApi';

/**
 * What a rule selects, drawn as what it is: one or two hubs and the objects hanging off them.
 *
 * A force layout was the wrong tool here and showed it — 38 matches that all share one portfolio collapse into a
 * pile, because there is no tension to separate them. A rule condition is one hop, so the shape is a star (or a
 * small set of stars); drawing the star directly is both truthful and legible at any count.
 */
export function RuleMatchGraph({ matches, limit }: { matches: RuleMatch; limit: number }) {
  const { t } = useTranslation('ontologyRules');
  const objects = matches.objects.slice(0, limit);
  // A rule whose condition compares the object's own properties has no hop to draw. Saying "nothing matched"
  // there would be false — it matched four objects; there is simply nothing to connect.
  const hasHop = objects.some((object) => object.from.length > 0);

  // Group by the first hub: a rule may hop through several relations, and each group is one star.
  const hubs = new Map<string, { id: string; label: string; via: string }>();
  for (const object of objects) {
    const first = object.from[0];
    if (!first) continue;
    const key = `${first.label}:${first.id}`;
    if (!hubs.has(key)) hubs.set(key, { id: first.id, label: first.label, via: first.via });
  }
  const hubList = [...hubs.entries()];
  if (objects.length === 0) {
    return <p className="rule-form__hint">{t('results.noHits')}</p>;
  }
  if (!hasHop || hubList.length === 0) {
    return <p className="rule-form__hint">{t('results.noGraph')}</p>;
  }

  const width = 760;
  const height = 320;
  const hubRadius = Math.min(70, 24 + hubList.length * 10);
  const centerX = width / 2;
  const centerY = height / 2;
  // An ellipse, not a circle: the canvas is wider than it is tall, and the perimeter is what decides whether
  // labels touch. A circle of the height's radius would fit fewer nodes than the same picture needs.
  const ringX = width / 2 - 52;
  const ringY = height / 2 - 26;

  const hubPositions = hubList.map(([key, hub], index) => {
    const angle = (2 * Math.PI * index) / hubList.length - Math.PI / 2;
    return {
      key,
      hub,
      x: hubList.length === 1 ? centerX : centerX + hubRadius * Math.cos(angle),
      y: hubList.length === 1 ? centerY : centerY + hubRadius * Math.sin(angle),
    };
  });
  const hubByKey = new Map(hubPositions.map((entry) => [entry.key, entry]));

  // Ring placement, grouped so each hub's members sit together: the picture reads as "these belong to that".
  const ordered = [...objects].sort((a, b) => {
    const aKey = a.from[0] ? `${a.from[0].label}:${a.from[0].id}` : '';
    const bKey = b.from[0] ? `${b.from[0].label}:${b.from[0].id}` : '';
    return aKey.localeCompare(bKey);
  });

  return (
    <svg
      className="rule-graph__svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={t('results.graph')}
    >
      {ordered.map((object, index) => {
        const first = object.from[0];
        const hub = first ? hubByKey.get(`${first.label}:${first.id}`) : undefined;
        if (!hub) return null;
        const angle = (2 * Math.PI * index) / ordered.length - Math.PI / 2;
        const x = hub.x + ringX * Math.cos(angle);
        const y = hub.y + ringY * Math.sin(angle);
        const label = (object.display || object.id).slice(0, 16);
        return (
          <g key={object.id}>
            <line x1={hub.x} y1={hub.y} x2={x} y2={y} className="rule-graph__edge">
              <title>{first.via}</title>
            </line>
            <rect
              x={x - 40}
              y={y - 11}
              width={80}
              height={22}
              rx={4}
              className="rule-graph__node rule-graph__node--match"
            >
              <title>{`${object.label} · ${object.display || object.id}`}</title>
            </rect>
            <text x={x} y={y + 3.5} textAnchor="middle" className="rule-graph__label">
              {label}
            </text>
          </g>
        );
      })}

      {hubPositions.map(({ key, hub, x, y }) => (
        <g key={key}>
          <rect
            x={x - 52}
            y={y - 13}
            width={104}
            height={26}
            rx={5}
            className="rule-graph__node rule-graph__node--hub"
          >
            <title>{`${hub.label} · ${hub.id}`}</title>
          </rect>
          <text x={x} y={y + 4} textAnchor="middle" className="rule-graph__label rule-graph__label--hub">
            {hub.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
