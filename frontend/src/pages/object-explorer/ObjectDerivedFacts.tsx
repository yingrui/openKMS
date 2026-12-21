import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchOntologyRule } from '../../data/ontologyRulesApi';
import { cellText } from './cellText';
import type { DerivedFact } from './objectDerived';
import '../../styles/derived-facts.scss';

/**
 * The values a rule wrote on this object, with the rule that set them.
 *
 * The evidence travels beside the value (`<property>__derived`), so the panel can name the rule, the version and the
 * time without another read of the object. Rule names are fetched once per rule id — the id is already a link, the
 * name is what makes it readable.
 */
export function ObjectDerivedFacts({ facts, className }: { facts: DerivedFact[]; className?: string }) {
  const { t } = useTranslation('explore');
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    const missing = [
      ...new Set(
        facts
          .map((fact) => fact.ruleId)
          .filter((id): id is string => id !== null && !(id in names))
      ),
    ];
    if (missing.length === 0) return;
    let cancelled = false;
    for (const id of missing) {
      fetchOntologyRule(id)
        .then((rule) => {
          if (!cancelled) setNames((prev) => ({ ...prev, [id]: rule.name }));
        })
        .catch(() => {
          /* the id remains a usable link label */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [facts, names]);

  if (facts.length === 0) return null;

  return (
    <section className={className}>
      <h3 className="object-view__linkTitle">{t('objectSet.objectDerived')}</h3>
      <dl className="object-derived__list">
        {facts.map((fact) => (
          <div key={fact.property} className="object-derived__fact">
            <dt className="object-derived__name">{fact.property}</dt>
            <dd className="object-derived__body">
              <span className="object-derived__value">{cellText(fact.value)}</span>
              <span className="object-derived__meta">
                {fact.ruleId ? (
                  <Link className="object-derived__rule" to={`/ontology-rules/${fact.ruleId}`}>
                    {names[fact.ruleId] ?? fact.ruleId}
                  </Link>
                ) : null}
                {fact.ruleVersion != null ? ` · v${fact.ruleVersion}` : ''}
                {fact.at ? ` · ${new Date(fact.at).toLocaleString()}` : ''}
              </span>
              {fact.from.length > 0 ? (
                <span className="object-derived__meta">
                  {t('objectSet.objectDerivedFrom', { names: fact.from.join(', ') })}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
