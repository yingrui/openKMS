/**
 * A list page of the Catalog: title and actions, the app's tab strip, an optional toolbar, the body.
 *
 * Five lists used to spell this out themselves — and drifted: one wrapped its table in the settings card,
 * another borrowed the ontology manager's API-name style for its name column, a third put its view switch
 * at a different size than the others' search boxes. The skeleton is one shape, so it is one component.
 */
import type { ReactNode } from "react";

export function ListPage({
  className,
  headerClassName,
  back,
  title,
  titleAdornment,
  subtitle,
  actions,
  tabs,
  toolbar,
  children,
}: {
  /** A modifier for the page root (`function-editor-list` and friends). */
  className?: string;
  /** Where this page sits above: a link back to its parent list, rendered above the title. */
  back?: ReactNode;
  /** A modifier for the header (`model-page-header` and friends). */
  headerClassName?: string;
  title?: ReactNode;
  /** A control that belongs to the title itself — "copy this page's address" — rather than to the actions row. */
  titleAdornment?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** The app-level tab strip (`DatasetAppTabs`), when the page has one. */
  tabs?: ReactNode;
  /** Search, filters, a view switch — one row above the table. */
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={className ? `ds-page ${className}` : "ds-page"}
    >
      {back ? <div className="ds-page__back">{back}</div> : null}
      {title || subtitle || actions ? (
        <header
          className={`page-header${headerClassName ? ` ${headerClassName}` : ""}`}
        >
          <div>
            {title ? (
              <div className="page-header__title-row">
                <h1>{title}</h1>
                {titleAdornment}
              </div>
            ) : null}
            {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
          </div>
          {actions ? (
            <div className="page-header-actions">{actions}</div>
          ) : null}
        </header>
      ) : null}
      {tabs}
      <div className="ds-list-page__body">
        {toolbar ? <div className="ds-list-toolbar">{toolbar}</div> : null}
        {children}
      </div>
    </div>
  );
}
