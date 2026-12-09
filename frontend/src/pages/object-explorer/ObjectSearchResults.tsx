import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { ObjectSearchTypeResult } from '../../data/ontologyApi';

/**
 * Objects that matched the query, one row per type: how many, a few of them, and the way to the rest.
 *
 * The home page used to answer "which types carry this word" and nothing else, so finding an object meant already
 * knowing its type. A sample is enough to recognise what was typed; the link opens the exploration with that object
 * open, and "all N" hands the query to the set's own search, which is where narrowing a set belongs.
 */
export function ObjectSearchResults({
  query,
  items,
}: {
  query: string;
  items: ObjectSearchTypeResult[];
}) {
  const { t } = useTranslation('explore');
  if (items.length === 0) return null;
  return (
    <section className="ontology-home-group">
      <h2 className="ds-eyebrow ontology-home-group__title">
        {t('objects.objectHits')}
        <span className="ontology-home-group__count">
          {items.reduce((sum, item) => sum + item.total, 0)}
        </span>
      </h2>
      <ul className="ontology-home-hits">
        {items.map((item) => (
          <li key={item.object_type_id} className="ontology-home-hits__row">
            <span className="ontology-home-hits__type">
              {item.name}
              <span className="ontology-home-hits__count">{item.total}</span>
            </span>
            <span className="ontology-home-hits__objects">
              {item.sample.map((hit) => (
                <Link
                  key={hit.id}
                  className="ontology-home-hits__chip"
                  title={
                    hit.matched ? t('objects.objectHitVia', { field: hit.matched }) : undefined
                  }
                  to={`/object-explorer/explorations/${item.object_type_id}?o=${item.object_type_id}:${encodeURIComponent(hit.id)}`}
                >
                  {hit.label || hit.id}
                  {/* Why it matched, when it is not the name the chip shows: `· city`. */}
                  {hit.matched && hit.label ? (
                    <span className="ontology-home-hits__field">· {hit.matched}</span>
                  ) : null}
                </Link>
              ))}
            </span>
            <Link
              className="btn-link ontology-home-hits__all"
              to={`/object-explorer/explorations/${item.object_type_id}?q=${encodeURIComponent(query.trim())}`}
            >
              {t(item.capped ? 'objects.objectHitsAllCapped' : 'objects.objectHitsAll', {
                count: item.total,
              })}
              <ArrowRight size={12} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
