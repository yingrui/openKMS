import type { ObjectInstanceResponse } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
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
  onRunOnObject,
  target,
  trail,
  onBack,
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
  /** An action was chosen in the object panel: it runs on that one object, whatever the selection is. */
  onRunOnObject: (picked: ActionApplicability) => void;
  /** The object an action is aimed at, when it was chosen from the object panel rather than the selection. */
  target: string | null;
  /** The objects walked through to reach this one; the panel can step back along it. */
  trail: ObjectViewState[];
  onBack: () => void;
}) {
  return (
    <>
      <ObjectSetActionDialog
        key={action.openAction?.id ?? 'none'}
        action={action.openAction}
        count={target ? 1 : actionCount(action.scope, action.openAction, selected.size)}
        selectionTypeId={typeId}
        selection={target ? (instances.filter((row) => row.id === target) ?? []) : selectedRows(instances, selected)}
        busy={action.busy}
        onClose={() => action.setOpenAction(null)}
        onSubmit={(input) =>
          void action.run(
            target
              ? { ids: [target] }
              : action.scope === 'set'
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
        history={objectView.history}
        actions={objectView.actions}
        onRunAction={onRunOnObject}
        loading={objectView.loading}
        error={objectView.error}
        onClose={onCloseObject}
        onOpen={onOpenObject}
        canGoBack={trail.length > 0}
        onBack={onBack}
      />
    </>
  );
}
