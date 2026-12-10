import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Edit3, FileText, Image as ImageIcon, ListTree, Maximize2, Minimize2, Printer, RefreshCw, RotateCcw, Save, Table, X as XIcon } from 'lucide-react';
import type { Components } from 'react-markdown';
import {
  RichMarkdown,
} from '../../components/markdown/richMarkdown';
import { PanelToolbar, Spinner } from '../../styles/design-system';
import type { DocumentResponse, PageIndexNode } from '../../data/documentsApi';
import { PageIndexTree } from './DocumentDetail.pageIndex';
import type {
  ExampleDocumentConfig,
  LayoutDetItem,
  PageBlock,
  ParsingResult,
  SpreadsheetSheet,
} from './DocumentDetail.types';

export interface DocumentDetailSplitPanelProps {
  extendedPanel: 'images' | 'markdown' | null;
  isSpreadsheetLayout: boolean;
  isMindmapLayout: boolean;
  isStructuredNonVlmLayout: boolean;
  parsingResult: ParsingResult | null;
  spreadsheetSheets: SpreadsheetSheet[] | null;
  spreadsheetSheetIndex: number;
  onSpreadsheetSheetIndex: (index: number) => void;
  activeSpreadsheetSheet: SpreadsheetSheet | null;
  mindmapSheets: SpreadsheetSheet[] | null;
  mindmapAttachments: NonNullable<ParsingResult['attachments']> | null;
  deferLargeDocImages: boolean;
  pageImageItems: LayoutDetItem[];
  pageBlocks: PageBlock[];
  pageDimensions: Record<number, { w: number; h: number }>;
  hoveredBlockKey: string | null;
  selectedBlock: PageBlock | null;
  onHoveredBlockKey: (key: string | null) => void;
  onSelectedBlock: (block: PageBlock | null) => void;
  onPageMouseMove: (e: MouseEvent<HTMLDivElement>, pageIndex: number) => void;
  onPageImageLoad: (pageIndex: number, img: HTMLImageElement) => void;
  getImageUrl: (path: string) => string;
  folderId: string | null;
  onLoadDeferredImages: () => void;
  onToggleImagesPanel: () => void;
  rightPanelView: 'markdown' | 'pageIndex';
  onRightPanelView: (view: 'markdown' | 'pageIndex') => void;
  markdownEditMode: boolean;
  onMarkdownEditMode: (value: boolean) => void;
  markdown: string | null;
  onMarkdownChange: (value: string) => void;
  document: DocumentResponse | null;
  docConfig: ExampleDocumentConfig | null;
  showPrintButton: boolean;
  saving: boolean;
  onSaveMarkdown: () => void;
  onCancelMarkdownEdit: () => void;
  onEnterMarkdownEdit: () => void;
  onRebuildPageIndex: () => void;
  pageIndexRebuilding: boolean;
  pageIndex: { structure: PageIndexNode[]; doc_name?: string | null } | null;
  pageIndexLoading: boolean;
  pageIndexError: string | null;
  markdownComponents: Components;
  restoring: boolean;
  fileHash: string;
  onRestoreMarkdown: () => void;
  markdownBaseUrl: string;
  onToggleMarkdownExtend: () => void;
}

export function DocumentDetailSplitPanel({
  extendedPanel,
  isSpreadsheetLayout,
  isMindmapLayout,
  isStructuredNonVlmLayout,
  parsingResult,
  spreadsheetSheets,
  spreadsheetSheetIndex,
  onSpreadsheetSheetIndex,
  activeSpreadsheetSheet,
  mindmapSheets,
  mindmapAttachments,
  deferLargeDocImages,
  pageImageItems,
  pageBlocks,
  pageDimensions,
  hoveredBlockKey,
  selectedBlock,
  onHoveredBlockKey,
  onSelectedBlock,
  onPageMouseMove,
  onPageImageLoad,
  getImageUrl,
  folderId,
  onLoadDeferredImages,
  onToggleImagesPanel,
  rightPanelView,
  onRightPanelView,
  markdownEditMode,
  onMarkdownEditMode: _onMarkdownEditMode,
  markdown,
  onMarkdownChange,
  document,
  docConfig,
  showPrintButton,
  saving,
  onSaveMarkdown,
  onCancelMarkdownEdit,
  onEnterMarkdownEdit,
  onRebuildPageIndex,
  pageIndexRebuilding,
  pageIndex,
  pageIndexLoading,
  pageIndexError,
  markdownComponents,
  restoring,
  fileHash,
  onRestoreMarkdown,
  markdownBaseUrl,
  onToggleMarkdownExtend,
}: DocumentDetailSplitPanelProps) {
  const { t } = useTranslation('documents');

  return (
    <div
      className="ds-document-split"
      data-extended-images={extendedPanel === 'images'}
      data-extended-markdown={extendedPanel === 'markdown'}
    >
      <section className="ds-document-panel ds-document-images">
        <PanelToolbar
          leading={
            <>
              {isSpreadsheetLayout ? <Table size={16} /> : isMindmapLayout ? <ListTree size={16} /> : <ImageIcon size={16} />}
              <span>
                {isSpreadsheetLayout
                  ? t('detail.panelWorkbook')
                  : isMindmapLayout
                    ? t('detail.panelMindmap')
                    : t('detail.panelPages')}
              </span>
            </>
          }
          actions={
            <button
              type="button"
              className="ds-document-extend-btn ds-panel-toolbar__extend"
              onClick={onToggleImagesPanel}
              title={extendedPanel === 'images' ? t('detail.restoreSplit') : t('detail.extendView')}
              aria-label={extendedPanel === 'images' ? t('detail.restoreSplit') : t('detail.ariaExtendPages')}
            >
              {extendedPanel === 'images' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          }
        />
        <div className="ds-document-images-body">
          {isSpreadsheetLayout ? (
            <div className="ds-document-spreadsheet">
              {parsingResult?.error ? (
                <p className="ds-document-spreadsheet-error">{parsingResult.error}</p>
              ) : null}
              {spreadsheetSheets && spreadsheetSheets.length > 0 ? (
                <>
                  <div className="ds-document-spreadsheet-tabs" role="tablist">
                    {spreadsheetSheets.map((sh, i) => (
                      <button
                        key={sh.name + i}
                        type="button"
                        role="tab"
                        aria-selected={i === spreadsheetSheetIndex}
                        className={`ds-document-spreadsheet-tab ${i === spreadsheetSheetIndex ? 'ds-document-spreadsheet-tab--active' : ''}`}
                        onClick={() => onSpreadsheetSheetIndex(i)}
                      >
                        {sh.name}
                      </button>
                    ))}
                  </div>
                  {activeSpreadsheetSheet ? (
                    <>
                      {(activeSpreadsheetSheet.truncated_rows || activeSpreadsheetSheet.truncated_cols) && (
                        <p className="ds-document-spreadsheet-note">
                          {t('detail.spreadsheetPreview', {
                            rows: activeSpreadsheetSheet.truncated_rows ? t('detail.spreadsheetRowsTrunc') : '',
                            cols: activeSpreadsheetSheet.truncated_cols ? t('detail.spreadsheetColsTrunc') : '',
                          })}
                        </p>
                      )}
                      <div className="ds-document-spreadsheet-scroll">
                        <table className="ds-document-spreadsheet-table">
                          <tbody>
                            {activeSpreadsheetSheet.rows.map((row, ri) => (
                              <tr key={ri}>
                                {row.map((cell, ci) => (
                                  <td key={ci}>{cell}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : null}
                </>
              ) : !parsingResult?.error ? (
                <p className="ds-document-muted">{t('detail.noSheetData')}</p>
              ) : null}
            </div>
          ) : isMindmapLayout ? (
            <div className="ds-document-mindmap">
              {parsingResult?.error ? (
                <p className="ds-document-spreadsheet-error">{parsingResult.error}</p>
              ) : null}
              {mindmapSheets && mindmapSheets.length > 0 ? (
                <ul className="ds-document-mindmap-sheets">
                  {mindmapSheets.map((sheet, i) => (
                    <li key={`${sheet.name}-${i}`}>
                      <span className="ds-document-mindmap-sheet-name">{sheet.name}</span>
                      {typeof sheet.topic_count === 'number' ? (
                        <span className="ds-document-mindmap-sheet-meta">
                          {t('detail.mindmapTopicCount', { count: sheet.topic_count })}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : !parsingResult?.error ? (
                <p className="ds-document-muted">{t('detail.noMindmapData')}</p>
              ) : null}
              {mindmapAttachments && mindmapAttachments.length > 0 ? (
                <div className="ds-document-mindmap-attachments">
                  <h3>{t('detail.mindmapAttachments')}</h3>
                  <ul>
                    {mindmapAttachments.map((att) => (
                      <li key={att.path}>
                        <code>{att.path}</code>
                        {typeof att.size_bytes === 'number' ? (
                          <span>{t('detail.mindmapAttachmentSize', { size: att.size_bytes })}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : deferLargeDocImages && pageImageItems.length > 0 ? (
            <div className="ds-document-large-doc-notice">
              <p className="ds-document-large-doc-title">{t('detail.largeDocImagesDeferredTitle')}</p>
              <p className="ds-document-muted">{t('detail.largeDocImagesDeferredBody', { count: pageImageItems.length })}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm ds-document-large-doc-btn"
                onClick={onLoadDeferredImages}
              >
                {t('detail.loadPageImages')}
              </button>
            </div>
          ) : pageImageItems.length > 0 ? (
            pageImageItems.map((item, pageIndex) => {
              const dims = pageDimensions[pageIndex];
              const blocks = pageBlocks.filter((b) => b.pageIndex === pageIndex);
              return (
                <div key={pageIndex} className="ds-document-page-item">
                  <span className="ds-document-page-no">{t('detail.pageN', { n: pageIndex + 1 })}</span>
                  <div
                    className="ds-document-page-img-wrap"
                    onMouseMove={(e) => onPageMouseMove(e, pageIndex)}
                    onMouseLeave={() => onHoveredBlockKey(null)}
                  >
                    <img
                      onLoad={(e) => onPageImageLoad(pageIndex, e.currentTarget)}
                      src={folderId ? `/examples/${item.input_img}` : (item.input_img ? getImageUrl(item.input_img) : '')}
                      alt={t('detail.pageAlt', { n: pageIndex + 1 })}
                      className="ds-document-layout-img"
                      loading="lazy"
                      crossOrigin={!folderId ? 'use-credentials' : undefined}
                    />
                    {dims && blocks.map((block, bi) => {
                      const [x1, y1, x2, y2] = block.coordinate;
                      const left = (x1 / dims.w) * 100;
                      const top = (y1 / dims.h) * 100;
                      const width = ((x2 - x1) / dims.w) * 100;
                      const height = ((y2 - y1) / dims.h) * 100;
                      const blockKey = `${pageIndex}-${bi}`;
                      const isSelected = selectedBlock === block;
                      const isHovered = hoveredBlockKey === blockKey;
                      const isHighlighted = isSelected || isHovered;
                      return (
                        <div
                          key={bi}
                          className={`ds-document-bbox ${isHighlighted ? 'ds-document-bbox--visible' : ''} ${isSelected ? 'ds-document-bbox--selected' : ''}`}
                          style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
                          onMouseEnter={() => onHoveredBlockKey(blockKey)}
                          onMouseLeave={() => onHoveredBlockKey(null)}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectedBlock(block);
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && onSelectedBlock(block)}
                          title={block.parsingItem.content?.slice(0, 50) || block.label}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="ds-document-muted">{t('detail.noLayoutImages')}</p>
          )}
        </div>
      </section>
      <section className="ds-document-panel ds-document-markdown">
        <PanelToolbar
          tabs={
            <>
              <button
                type="button"
                className={`ds-document-panel-tab ${rightPanelView === 'markdown' ? 'ds-document-panel-tab--active' : ''}`}
                onClick={() => onRightPanelView('markdown')}
                aria-pressed={rightPanelView === 'markdown'}
              >
                <FileText size={14} />
                <span>{t('detail.tabMarkdown')}</span>
              </button>
              {!isStructuredNonVlmLayout ? (
                <button
                  type="button"
                  className={`ds-document-panel-tab ${rightPanelView === 'pageIndex' ? 'ds-document-panel-tab--active' : ''}`}
                  onClick={() => onRightPanelView('pageIndex')}
                  aria-pressed={rightPanelView === 'pageIndex'}
                >
                  <ListTree size={14} />
                  <span>{t('detail.tabPageIndex')}</span>
                </button>
              ) : null}
            </>
          }
          actions={
            <>
              {rightPanelView === 'markdown' && !docConfig && (
                markdownEditMode ? (
                  <>
                    <button
                      type="button"
                      className="ds-document-edit-toggle ds-document-save-btn"
                      onClick={onSaveMarkdown}
                      disabled={saving}
                      title={t('detail.titleSaveMarkdown')}
                      aria-label={t('detail.titleSaveMarkdown')}
                    >
                      {saving ? (
                        <Spinner size={14} />
                      ) : (
                        <Save size={14} aria-hidden />
                      )}
                      <span className="ds-compact-label">{saving ? t('detail.savingInfo') : t('detail.saveInfo')}</span>
                    </button>
                    <button
                      type="button"
                      className="ds-document-edit-toggle"
                      onClick={onCancelMarkdownEdit}
                      disabled={saving}
                      title={t('detail.titleCancelEdit')}
                      aria-label={t('detail.titleCancelEdit')}
                    >
                      <XIcon size={14} />
                      <span className="ds-compact-label">{t('common.cancel')}</span>
                    </button>
                  </>
                ) : (
                  <>
                    {showPrintButton && (
                      <button
                        type="button"
                        className="ds-document-edit-toggle"
                        onClick={() => window.print()}
                        title={t('detail.titlePrintMarkdown')}
                        aria-label={t('detail.titlePrintMarkdown')}
                      >
                        <Printer size={14} />
                        <span className="ds-compact-label">{t('detail.printMarkdown')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="ds-document-edit-toggle"
                      onClick={onEnterMarkdownEdit}
                      title={t('detail.titleEditMarkdown')}
                      aria-label={t('detail.titleEditMarkdown')}
                      aria-pressed={false}
                    >
                      <Edit3 size={14} />
                      <span className="ds-compact-label">{t('common.edit')}</span>
                    </button>
                  </>
                )
              )}
              {rightPanelView === 'pageIndex' && !docConfig && (
                <button
                  type="button"
                  className="ds-document-edit-toggle"
                  onClick={onRebuildPageIndex}
                  disabled={pageIndexRebuilding}
                  title={t('detail.titleRebuildPageIndex')}
                  aria-label={t('detail.ariaRebuildPageIndex')}
                >
                  {pageIndexRebuilding ? (
                    <Spinner size={14} />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                </button>
              )}
              <button
                type="button"
                className="ds-document-extend-btn ds-panel-toolbar__extend"
                onClick={onToggleMarkdownExtend}
                title={extendedPanel === 'markdown' ? t('detail.restoreSplit') : t('detail.extendView')}
                aria-label={extendedPanel === 'markdown' ? t('detail.restoreSplit') : t('detail.ariaExtendMarkdown')}
              >
                {extendedPanel === 'markdown' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </>
          }
        />
        <div className="ds-document-markdown-body">
          {rightPanelView === 'pageIndex' ? (
            <PageIndexTree
              pageIndex={pageIndex}
              loading={pageIndexLoading}
              error={pageIndexError}
              docConfig={docConfig}
              markdown={markdown}
              markdownComponents={markdownComponents}
            />
          ) : selectedBlock && !markdownEditMode ? (
            <div key="block-view" className="ds-document-block-view">
              <button
                type="button"
                className="ds-document-block-back"
                onClick={() => onSelectedBlock(null)}
              >
                {t('detail.blockBack')}
              </button>
              <div className="ds-document-block-meta">
                <span className="ds-document-block-label">{selectedBlock.label}</span>
              </div>
              {selectedBlock.parsingItem.image_path ? (
                <img
                  src={folderId ? `/examples/${selectedBlock.parsingItem.image_path}` : getImageUrl(selectedBlock.parsingItem.image_path)}
                  alt={selectedBlock.parsingItem.label || t('detail.blockAlt')}
                  className="ds-document-block-img"
                  loading="lazy"
                  crossOrigin={!folderId ? 'use-credentials' : undefined}
                />
              ) : selectedBlock.parsingItem.content ? (
                <div className="ds-document-block-content">
                  <RichMarkdown components={markdownComponents}>
                    {selectedBlock.parsingItem.content}
                  </RichMarkdown>
                </div>
              ) : (
                <p className="ds-document-muted">{t('detail.noBlockContent')}</p>
              )}
            </div>
          ) : markdownEditMode && !docConfig ? (
            <div key="edit-view" className="ds-document-markdown-edit">
              <textarea
                className="ds-document-markdown-textarea"
                value={markdown ?? ''}
                onChange={(e) => onMarkdownChange(e.target.value)}
                placeholder={t('detail.placeholderMarkdown')}
              />
              <div className="ds-document-markdown-actions">
                <button
                  type="button"
                  className="ds-document-restore-btn"
                  onClick={onRestoreMarkdown}
                  disabled={restoring || !fileHash}
                  title={!fileHash ? t('detail.noFileHashRestore') : t('detail.restoreFromStorage')}
                >
                  {restoring ? <Spinner size={14} /> : <RotateCcw size={14} />}
                  <span>{restoring ? t('common.restoring') : t('detail.restoreVersion')}</span>
                </button>
              </div>
            </div>
          ) : markdown && (folderId || markdownBaseUrl) ? (
            <div key="markdown-view">
              {document && (
                <div className="ds-document-print-header" aria-hidden>
                  <h1 className="ds-document-print-title">{document.name}</h1>
                  <p className="ds-document-print-subtitle">
                    {document.file_type}
                    {document.created_at ? ` • ${new Date(document.created_at).toLocaleString()}` : ''}
                  </p>
                </div>
              )}
              <RichMarkdown components={markdownComponents}>
                {markdown}
              </RichMarkdown>
            </div>
          ) : (
            <p key="empty-view" className="ds-document-muted">{t('detail.noMarkdownContent')}</p>
          )}
        </div>
      </section>
    </div>
  );
}
