import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Link2, Network, Route, X } from 'lucide-react';
import type { ObjectLinksResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { Dialog } from '../../styles/design-system/Dialog';
import { Loading } from '../../styles/design-system/Loading';
import { cellText } from './cellText';
import { ObjectDerivedFacts } from './ObjectDerivedFacts';
import { ObjectNeighborhoodGraph } from './ObjectNeighborhoodGraph';
import { ObjectPathDialog } from './ObjectPathDialog';
import { derivedFacts, readableProps } from './objectDerived';
import type { ObjectViewState } from './useObjectView';

/**
 * One object, read on its own: what it is, and what it is attached to.
 *
 * The exploration describes a set; an object is the thing the set is made of. Palantir keeps this as its own view, and
 * it is the part of "looking at objects" a table of rows cannot give: the properties in full, and the neighbours to
 * walk to. Read-only on purpose — acting on an object is what Actions are for, and they already work on a selection.
 */

export function ObjectViewPanel({
  state,
  object,
  type,
  links,
  actions,
  history,
  loading,
  error,
  onClose,
  onOpen,
  onBack,
  canGoBack,
  onRunAction,
}: {
  state: ObjectViewState | null;
  object: { id: string; data: Record<string, unknown> } | null;
  type: ObjectTypeResponse | null;
  links: ObjectLinksResponse['items'];
  /** What may be done to this object, as the backend judges it — never inferred from the type. */
  actions: ActionApplicability[];
  /** The Actions run against this object, newest first: a record of Actions, not a full change history. */
  history: { id: string; action_name: string; status: string; created_at: string }[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onOpen: (next: ObjectViewState) => void;
  /** Walking is not a one-way trip: the panel keeps the objects it came through. */
  onBack: () => void;
  canGoBack: boolean;
  /** An action is the dialog the exploration already has, aimed at this one object. */
  onRunAction?: (action: ActionApplicability) => void;
}) {
  const { t } = useTranslation('explore');
  const [graphOpen, setGraphOpen] = useState(false);
  const [pathOpen, setPathOpen] = useState(false);
  if (!state) return null;
  /* The name a person would use: the declared display property, else the first value that reads as one — an id is a
     fallback, not a name. */
  const isId = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(value);
  const display = type?.display_property ?? null;
  const named = Object.entries(object?.data ?? {}).find(
    ([name, value]) =>
      name !== display &&
      typeof value === 'string' &&
      value !== '' &&
      value !== object?.id &&
      !isId(value)
  );
  const title =
    (display ? cellText(object?.data?.[display]) : '') || (named?.[1] as string) || object?.id || '';
  const facts = derivedFacts(object?.data ?? {});
  return (
    <aside className="object-view" aria-label={t('objectSet.objectView')}>
      <div className="object-view__head">
        <span className="ds-eyebrow">{type?.name ?? '…'}</span>
        {canGoBack ? (
          <button type="button" className="object-view__back" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden />
            {t('objectSet.objectBack')}
          </button>
        ) : null}
        <button
          type="button"
          className="object-view__close"
          aria-label={t('objectSet.closeObject')}
          onClick={onClose}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      {loading ? (
        <Loading label={t('objectSet.objectLoading')} />
      ) : error || !object ? (
        <EmptyState title={t('objectSet.objectMissing')} />
      ) : (
        <>
          <h2 className="object-view__title">{title}</h2>
          {actions.length > 0 && onRunAction ? (
            <section className="object-view__link">
              <h3 className="object-view__linkTitle">{t('objectSet.objectActions')}</h3>
              <ul className="object-view__objects">
                {actions.map((action) => (
                  <li key={action.id}>
                    <button
                      type="button"
                      className="object-view__object"
                      onClick={() => onRunAction(action)}
                    >
                      {action.display_name}
                      <ArrowRight size={12} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <ObjectDerivedFacts facts={facts} className="object-view__link" />

          <dl className="object-view__props">
            {readableProps(object.data, type, facts).map(([name, value]) => (
              <div key={name} className="object-view__prop">
                <dt>{name}</dt>
                <dd>{cellText(value)}</dd>
              </div>
            ))}
          </dl>
          {history.length > 0 ? (
            <section className="object-view__link">
              <h3 className="object-view__linkTitle">
                {t('objectSet.objectHistory')}
                <span className="object-view__linkTarget">{t('objectSet.objectHistoryHint')}</span>
              </h3>
              <ul className="object-view__objects">
                {history.map((entry) => (
                  <li key={entry.id} className="object-view__history">
                    <span>{entry.action_name}</span>
                    <span className="object-view__historyMeta">
                      {entry.status === 'ok' ? '' : t('objectSet.objectHistoryFailed')}
                      {new Date(entry.created_at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {links.length > 0 ? (
            <div className="object-view__linksHead">
              <h3 className="object-view__linkTitle">{t('objectSet.objectLinks')}</h3>
              <span className="object-view__linkActions">
                <button
                  type="button"
                  className="object-view__graphBtn"
                  onClick={() => setGraphOpen(true)}
                >
                  <Network size={12} aria-hidden />
                  {t('objectSet.objectLinksGraph')}
                </button>
                <button
                  type="button"
                  className="object-view__graphBtn"
                  onClick={() => setPathOpen(true)}
                >
                  <Route size={12} aria-hidden />
                  {t('objectSet.objectPath')}
                </button>
              </span>
            </div>
          ) : null}
          {links.map((group) => (
            <section key={group.link_type_id} className="object-view__link">
              <h3 className="object-view__linkTitle">
                <Link2 size={12} aria-hidden />
                {group.name}
                <span className="object-view__linkTarget">{group.target_type_name}</span>
                {group.has_more ? <span className="object-view__more">+</span> : null}
              </h3>
              <ul className="object-view__objects">
                {group.objects.map((linked) => (
                  <li key={linked.id}>
                    <button
                      type="button"
                      className="object-view__object"
                      onClick={() => onOpen({ typeId: group.target_type_id, objectId: linked.id })}
                    >
                      {linked.label || linked.id}
                      <ArrowRight size={12} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      <Dialog
        open={graphOpen}
        onClose={() => setGraphOpen(false)}
        title={t('objectSet.objectGraphTitle')}
        className="object-neighborhood-dialog"
        dismissOnOverlay
      >
        <ObjectNeighborhoodGraph
          hubLabel={title}
          hubTypeName={type?.name ?? ''}
          groups={links}
          onOpen={(nextTypeId, nextObjectId) => {
            setGraphOpen(false);
            onOpen({ typeId: nextTypeId, objectId: nextObjectId });
          }}
        />
      </Dialog>
      {pathOpen ? (
        <ObjectPathDialog
          onClose={() => setPathOpen(false)}
          from={{
            typeId: state.typeId,
            objectId: state.objectId,
            typeName: type?.name ?? '',
            label: title,
          }}
          onOpenObject={onOpen}
        />
      ) : null}
    </aside>
  );
}
