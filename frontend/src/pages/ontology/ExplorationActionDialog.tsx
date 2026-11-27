import type { ObjectInstanceResponse } from '../../data/ontologyApi';
import { ObjectSetActionDialog } from './ObjectSetActionDialog';
import { ObjectViewPanel } from './ObjectViewPanel';
import { actionCount, type useObjectSetAction } from './useObjectSetAction';
import { selectedRows } from './useRowSelection';
import type { useObjectView } from './useObjectView';
import type { ObjectViewState } from './useObjectView';

/**
 * The two things that open over an exploration: an action's form, and one object read on its own.
 *
 * Both are "about the rows", not about the page, and both must sit outside the view switch so that closing a dialog
 * never changes which view is behind it.
 */
export function ExplorationActionDialog({
  action,
  typeId,
  filters,
  instances,
  selected,
  objectRef,
  objectView,
  onOpenObject,
  onCloseObject,
}: {
  action: ReturnType<typeof useObjectSetAction>;
  typeId: string;
  filters: string[];
  instances: ObjectInstanceResponse[];
  selected: Set<string>;
  objectRef: ObjectViewState | null;
  objectView: ReturnType<typeof useObjectView>;
  /** Walking to a neighbour keeps the neighbour's own type: it is usually a different one. */
  onOpenObject: (next: ObjectViewState) => void;
  onCloseObject: () => void;
}) {
  return (
    <>
      <ObjectSetActionDialog
        key={action.openAction?.id ?? 'none'}
        action={action.openAction}
        count={actionCount(action.scope, action.openAction, selected.size)}
        selectionTypeId={typeId}
        selection={selectedRows(instances, selected)}
        busy={action.busy}
        onClose={() => action.setOpenAction(null)}
        onSubmit={(input) =>
          void action.run(
            action.scope === 'set'
              ? { conditions: filters }
              : action.scope === 'single'
                ? { single: true }
                : { ids: [...selected] },
            input
          )
        }
      />
      <ObjectViewPanel
        state={objectRef}
        object={objectView.object}
        type={objectView.type}
        links={objectView.links}
        loading={objectView.loading}
        error={objectView.error}
        onClose={onCloseObject}
        onOpen={onOpenObject}
      />
    </>
  );
}
