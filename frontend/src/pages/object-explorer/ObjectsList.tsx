import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Box, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { fetchObjectTypes, type ObjectTypeResponse } from '../../data/ontologyApi';
import { fetchOntologyGroups, type OntologyGroupResponse } from '../../data/ontologyGroupsApi';
import {
  deleteExploration,
  fetchExplorations,
  type ExplorationResponse,
} from '../../data/explorationsApi';
import { ListPage } from '../../styles/design-system/ListPage';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { Loading } from '../../styles/design-system/Loading';
import { ExplorerMenu } from '../../components/ontology/ExplorerMenu';
import { OntologyScopePicker } from './OntologyScopePicker';
import { ObjectSearchResults } from './ObjectSearchResults';
import { savedExplorationSummary } from './explorationSubtitle';
import { isSearchableQuery, useObjectSearch } from './useObjectSearch';
import { queryTerms } from './searchTerms';
import { explorationTypePath, savedExplorationPath } from '../shared/explorationPath';
import { typeOption } from './ontologyScopeOption';
import './ObjectSet.scss';

type Section = { key: string; title: string; count: number; types: ObjectTypeResponse[] };

/**
 * What the index showed last time.
 *
 * The explorer's home is re-entered constantly (look at a type, come back, look at another). Without this the page
 * threw its whole content away on every unmount and painted nothing until three requests answered — a blank, a
 * spinner, then the header, then the list. A revisit now paints what it saw and revalidates behind it.
 */
let lastIndex: {
  types: ObjectTypeResponse[];
  groups: OntologyGroupResponse[];
  saved: ExplorationResponse[];
} | null = null;

/** Why a card matched: the property whose name hit the query, when the type name and description did not. */
type MatchedProperties = Record<string, string>;

/**
 * The explorer's home: pick a type to explore, or reopen a saved exploration.
 *
 * The left column is the ontology's own grouping — the thing that makes seventeen types scannable — and the search
 * runs **inside whatever the navigation is showing**: a group narrows both, and widening the scope back to a set
 * (or to all) is the picker's job. That inheritance is the whole point: one place decides the context, the other
 * can widen it, and neither has to be explained twice.
 */
export function ObjectsList() {
  const { t } = useTranslation('explore');
  const [searchParams, setSearchParams] = useSearchParams();
  const [types, setTypes] = useState<ObjectTypeResponse[]>(lastIndex?.types ?? []);
  const [groups, setGroups] = useState<OntologyGroupResponse[]>(lastIndex?.groups ?? []);
  const [saved, setSaved] = useState<ExplorationResponse[]>(lastIndex?.saved ?? []);
  const [loading, setLoading] = useState(lastIndex === null);
  const [query, setQuery] = useState('');

  const scope = useMemo(
    () => (searchParams.get('scope') ?? '').split(',').filter(Boolean),
    [searchParams]
  );
  const nav = searchParams.get('nav') ?? 'all';
  /* The search inherits the navigation: inside a group, "All" means that group. Picking types in the scope picker
     replaces the inherited set, which is why the navigation highlight falls back to 全部 (the scope is no longer
     one group). */
  const inherited = nav !== 'all' && nav !== 'mine' ? [nav] : [];
  const effectiveScope = scope.length > 0 ? scope : inherited;
  /** One write for several keys: two `setParam` calls would each start from the same stale snapshot. */
  const setParams = (patch: Record<string, string | null>) => {
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(patch)) {
          if (value) params.set(key, value);
          else params.delete(key);
        }
        return params;
      },
      { replace: true }
    );
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchObjectTypes({ countFromNeo4j: true }),
      fetchOntologyGroups().catch(() => []),
      fetchExplorations().catch(() => []),
    ])
      .then(([typePage, groupRows, savedRows]) => {
        if (cancelled) return;
        lastIndex = { types: typePage.items, groups: groupRows, saved: savedRows };
        setTypes(typePage.items);
        setGroups(groupRows);
        setSaved(savedRows);
      })
      .catch((e: unknown) => {
        if (!cancelled) toast.error(e instanceof Error ? e.message : t('objects.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const { sections, matchedProps } = useMemo<{ sections: Section[]; matchedProps: MatchedProperties }>(() => {
    const matchedProps: MatchedProperties = {};
    /* The cards match any **word** of the query; the full grammar is the backend's job, over objects. */
    const terms = queryTerms(query);
    const hit = (text: string) => terms.length > 0 && terms.some((term) => text.includes(term));
    const inScope = (groupId: string, type: ObjectTypeResponse) =>
      effectiveScope.length === 0 ||
      effectiveScope.includes(groupId) ||
      effectiveScope.includes(type.id);
    /* A type matches by name, description, or the name of one of its properties — "which types carry
       `trade_date`?" is a question the box has to answer, not a detail. */
    const matchedProperty = (type: ObjectTypeResponse): string | null => {
      if (terms.length === 0) return null;
      if (hit(type.name.toLowerCase())) return null;
      if (hit((type.description ?? '').toLowerCase())) return null;
      const property = (type.properties ?? []).find((p) => hit(p.name.toLowerCase()));
      return property ? property.name : null;
    };
    const matches = (type: ObjectTypeResponse) =>
      terms.length === 0 ||
      hit(type.name.toLowerCase()) ||
      hit((type.description ?? '').toLowerCase()) ||
      matchedProperty(type) !== null;

    const claimed = new Set<string>();
    const out: Section[] = [];
    for (const group of groups) {
      const members = types.filter(
        (type) => group.object_type_ids.includes(type.id) && matches(type) && inScope(group.id, type)
      );
      if (members.length === 0) continue;
      members.forEach((type) => {
        claimed.add(type.id);
        const property = matchedProperty(type);
        if (property) matchedProps[type.id] = property;
      });
      out.push({ key: group.id, title: group.display_name, count: members.length, types: members });
    }
    {
      // Types the ontology has not grouped. With a scope set, only the ones named explicitly.
      const rest = types.filter(
        (type) =>
          !claimed.has(type.id) &&
          matches(type) &&
          (effectiveScope.length === 0 || effectiveScope.includes(type.id))
      );
      rest.forEach((type) => {
        const property = matchedProperty(type);
        if (property) matchedProps[type.id] = property;
      });
      if (rest.length > 0) {
        out.push({
          key: '__ungrouped',
          title: t('objects.ungrouped'),
          count: rest.length,
          types: rest,
        });
      }
    }
    return { sections: out, matchedProps };
  }, [types, groups, query, effectiveScope, t]);

  /* Why a card is in the list: the property whose name hit the query, when the name and description did not. */
  const propertyHit = (typeId: string) => matchedProps[typeId];

  /* Saved explorations are found by the same box: their name, or the name of the type they explore. A list that only
     filters types leaves the explorations unfindable exactly once there are enough of them to matter. */
  const savedHits = useMemo(() => {
    const terms = queryTerms(query);
    if (terms.length === 0) return saved;
    return saved.filter((row) => {
      const text = [row.name, row.object_type_name ?? '', row.object_type_id]
        .join(' ')
        .toLowerCase();
      return terms.some((term) => text.includes(term));
    });
  }, [saved, query]);

  const removeExploration = async (id: string) => {
    try {
      await deleteExploration(id);
      setSaved((rows) => rows.filter((row) => row.id !== id));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('objects.deleteExplorationFailed'));
    }
  };

  /* When the query names an object rather than a type, the useful next step is that type's object search.
     The type is unambiguous when the scope resolves to exactly one, or when only one type survived the query. */
  const singleScopedType = useMemo(() => {
    if (effectiveScope.length === 1) {
      const hit = types.find((type) => type.id === effectiveScope[0]);
      if (hit) return hit;
    }
    const rows = sections.flatMap((section) => section.types);
    return rows.length === 1 ? rows[0] : null;
  }, [effectiveScope, sections, types]);

  /* The graph search runs over the same scope the cards are filtered by: a group narrows both. */
  const scopedTypeIds = useMemo(
    () =>
      effectiveScope.length === 0
        ? []
        : types
            .filter(
              (type) =>
                effectiveScope.includes(type.id) ||
                groups.some(
                  (group) =>
                    effectiveScope.includes(group.id) &&
                    group.object_type_ids.includes(type.id)
                )
            )
            .map((type) => type.id),
    [effectiveScope, groups, types]
  );
  const objectHits = useObjectSearch(query, scopedTypeIds);

  const groupOptions = groups.map((group) => ({
    id: group.id,
    label: group.display_name,
    detail: types
      .filter((type) => group.object_type_ids.includes(type.id))
      .map((type) => type.name)
      .join(', '),
    count: group.object_type_ids.length,
  }));

  /* A saved comparison stores the id of its baseline; the card says the name, so the list is the lookup: it holds every
     saved exploration of every type on this page anyway. */
  const compareName = (row: (typeof saved)[number]) => {
    const stored = row.layout?.compare;
    if (typeof stored !== 'string') return null;
    if (stored === 'all') return t('objectSet.compareAll');
    if (stored.startsWith('c:')) return t('objectSet.compareCustom');
    return saved.find((candidate) => candidate.id === stored)?.name ?? null;
  };

  /* A query searches the whole home: matching explorations stay visible even while a group is selected, because the
     group narrows *types* and the caller is looking for a name. */
  const showSaved =
    nav === 'all' || nav === 'mine' || (query.trim() !== '' && savedHits.length > 0);
  /* An object that matched is a result: the empty state is about the page, not about the type cards. */
  const empty =
    !loading &&
    sections.length === 0 &&
    !(showSaved && savedHits.length > 0) &&
    (nav === 'mine' || objectHits.items.length === 0);

  return (
    <ListPage
      title={t('objects.title')}
      subtitle={t('objects.subtitle')}
      actions={<ExplorerMenu />}
    >
      {loading ? (
        /* Nothing to keep on a first visit: the whole body is the wait, not a header over an empty page. */
        <Loading label={t('shared.loading')} page />
      ) : (
      <div className="ontology-home">
        <nav className="ontology-home__nav" aria-label={t('objects.groupNav')}>
          <button
            type="button"
            className="ontology-home__nav-item"
            aria-pressed={nav !== 'mine' && effectiveScope.length === 0}
            onClick={() => setParams({ nav: null, scope: null })}
          >
            {t('objects.navAll')}
          </button>
          <button
            type="button"
            className="ontology-home__nav-item"
            aria-pressed={nav === 'mine'}
            onClick={() => setParams({ nav: 'mine', scope: null })}
          >
            {t('objects.myExplorations')}
            {saved.length > 0 ? <span className="ontology-home__nav-count">{saved.length}</span> : null}
          </button>
          <p className="ds-eyebrow ontology-home__nav-title">{t('objects.groupNavTitle')}</p>
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              className="ontology-home__nav-item"
              aria-pressed={nav !== 'mine' && effectiveScope.length === 1 && effectiveScope[0] === group.id}
              onClick={() => setParams({ nav: group.id, scope: null })}
            >
              <span className="ontology-home__nav-label">{group.display_name}</span>
              <span className="ontology-home__nav-count">{group.object_type_ids.length}</span>
            </button>
          ))}
        </nav>

        <div className="ontology-home__main">
          <div className="ontology-home-search">
            <OntologyScopePicker
              groups={groupOptions}
              types={types.map(typeOption)}
              selected={scope}
              inherited={inherited}
              onChange={(next) => {
                /* An explicit set replaces the inheritance; "remove all" must therefore drop the navigation's
                   group too, or the group would stay checked with no way to clear it. */
                const keepsInheritance =
                  next.length === 1 && inherited.length === 1 && next[0] === inherited[0];
                setParams({
                  scope: next.join(',') || null,
                  nav: keepsInheritance ? nav : null,
                });
              }}
            />
            <span className="ontology-home-search__divider" aria-hidden />
            <input
              className="ds-control ontology-home-search__input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('objects.searchPlaceholder')}
              aria-label={t('objects.searchPlaceholder')}
            />
          </div>

          {showSaved && savedHits.length > 0 ? (
            <section className="ontology-home-group">
              <h2 className="ds-eyebrow ontology-home-group__title">
                {t('objects.myExplorations')}
                <span className="ontology-home-group__count">{savedHits.length}</span>
                {/* Saving starts from a type: an exploration is a view of one type's objects, so "new" is "pick a
                    type". The button returns to the type list rather than offering an empty form. */}
                {nav === 'mine' ? (
                  <button
                    type="button"
                    className="btn-link ontology-home-group__action"
                    onClick={() => setParams({ nav: null, scope: null })}
                  >
                    {t('objects.startFromType')}
                  </button>
                ) : null}
              </h2>
              <div className="ontology-home-grid">
                {savedHits.map((row) => (
                  <article key={row.id} className="ontology-home-card">
                    <span className="ontology-home-card__icon">
                      <Box size={20} strokeWidth={1.5} aria-hidden />
                    </span>
                    <span className="ontology-home-card__body">
                      <Link
                        className="ontology-home-card__name"
                        to={savedExplorationPath(row.id)}
                      >
                        {row.name}
                      </Link>
                      <span className="ontology-home-card__desc">
                        {[
                          row.object_type_name ?? row.object_type_id,
                          row.visibility === 'shared'
                            ? t('objects.sharedExploration')
                            : t('objects.privateExploration'),
                        ].join(' · ')}
                      </span>
                      {/* A saved exploration is conditions + layout, not just a name: two of them over the same type
                          are otherwise indistinguishable. */}
                      <span className="ontology-home-card__meta">
                        {savedExplorationSummary(row, t, compareName(row))}
                      </span>
                    </span>
                    {row.mine ? (
                      <button
                        type="button"
                        className="ds-icon-button ds-icon-button--danger"
                        aria-label={t('objects.deleteExploration', { name: row.name })}
                        onClick={() => void removeExploration(row.id)}
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          {/* "My explorations" is about what I saved: object matches belong to the type browser. */}
          {nav !== 'mine' && isSearchableQuery(query) ? (
            <ObjectSearchResults query={query} items={objectHits.items} />
          ) : null}

          {query.trim() && singleScopedType ? (
            <Link
              className="ontology-home-object-search"
              to={`${explorationTypePath(singleScopedType.id)}?q=${encodeURIComponent(query.trim())}`}
            >
              {t('objects.searchObjectsIn', {
                type: singleScopedType.name,
                query: query.trim(),
              })}
            </Link>
          ) : null}

          {!loading && nav !== 'mine' && sections.length > 0 ? (
            <h2 className="ontology-home-divider">
              <span>{t('objects.startNew')}</span>
            </h2>
          ) : null}

          {empty ? (
            <EmptyState
              icon={<Box size={48} strokeWidth={1} />}
              title={query.trim() ? t('objects.noMatch') : t('objects.empty')}
            />
          ) : null}

          {nav !== 'mine'
            ? sections.map((section) => (
                <section key={section.key} className="ontology-home-group">
                  <h2 className="ds-eyebrow ontology-home-group__title">
                    {section.title}
                    <span className="ontology-home-group__count">{section.count}</span>
                  </h2>
                  <div className="ontology-home-grid">
                    {section.types.map((ot) => (
                      <Link
                        key={ot.id}
                        to={explorationTypePath(ot.id)}
                        className="ontology-home-card"
                        title={ot.description || undefined}
                      >
                        <span className="ontology-home-card__icon">
                          <Box size={20} strokeWidth={1.5} aria-hidden />
                        </span>
                        <span className="ontology-home-card__body">
                          <span className="ontology-home-card__name">{ot.name}</span>
                          {propertyHit(ot.id) ? (
                            <span className="ontology-home-card__desc">
                              {t('objects.matchedProperty', { name: propertyHit(ot.id) })}
                            </span>
                          ) : ot.description ? (
                            <span className="ontology-home-card__desc">{ot.description}</span>
                          ) : null}
                        </span>
                        <span className="ontology-home-card__count">{ot.instance_count}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              ))
            : null}
        </div>
      </div>
      )}
    </ListPage>
  );
}
