
import { useTranslation } from 'react-i18next';
import { Spinner } from "../../styles/design-system";

function Sk({ className }: { className?: string }) {
  return <div className={['ds-document-sk', className].filter(Boolean).join(' ')} aria-hidden />;
}

export function DocumentDetailLoading() {
  const { t } = useTranslation('documents');

  return (
    <div className="ds-document-loading-skeleton" aria-busy="true" aria-live="polite">
      <section className="ds-document-info ds-document-loading-info">
        <div className="ds-document-loading-info-head">
          <Sk className="ds-document-sk--icon" />
          <Sk className="ds-document-sk--title" />
        </div>
        <Sk className="ds-document-sk--name" />
        <div className="ds-document-info-stats-grid">
          {[0, 1].map((col) => (
            <div key={col} className="ds-document-info-stats-col">
              {[0, 1, 2].map((row) => (
                <div key={row} className="ds-document-loading-stat">
                  <Sk className="ds-document-sk--label" />
                  <Sk className="ds-document-sk--value" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      <div className="ds-document-split ds-document-loading-split">
        <div className="ds-document-panel">
          <div className="ds-document-panel-header ds-document-loading-panel-head">
            <Sk className="ds-document-sk--tab" />
          </div>
          <div className="ds-document-loading-preview">
            <Sk className="ds-document-sk--page" />
          </div>
        </div>
        <div className="ds-document-panel">
          <div className="ds-document-panel-header ds-document-loading-panel-head">
            <Sk className="ds-document-sk--tab ds-document-sk--tab-short" />
            <Sk className="ds-document-sk--tab ds-document-sk--tab-short" />
          </div>
          <div className="ds-document-loading-markdown">
            {Array.from({ length: 8 }, (_, i) => (
              <Sk
                key={i}
                className={`ds-document-sk--line${i === 7 ? ' ds-document-sk--line-short' : ''}`}
              />
            ))}
          </div>
        </div>
      </div>

      <p className="ds-document-loading-status">
        <Spinner size={18} />
        <span>{t('detail.loadingDocument')}</span>
      </p>
    </div>
  );
}
