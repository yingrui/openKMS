import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, FolderTree, MessagesSquare, Settings } from 'lucide-react';
import { AgentChatMain } from '../../components/agents/AgentChatMain';
import { AgentFilesPanel } from '../../components/agents/AgentFilesPanel';
import { AgentSessionSidebar } from '../../components/agents/AgentSessionSidebar';
import { AgentsWorkspaceSkeleton } from '../../components/agents/AgentsPageSkeleton';
import {
  createProjectConversation,
  deleteProjectAttachment,
  getProject,
  projectWorkspacePath,
  uploadProjectAttachment,
} from '../../data/projectsApi';
import type { ProjectResponse } from '../../data/projectsApi';
import type { AgentAttachment } from '../../data/agentApi';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useFilesRailWidth } from '../../hooks/useFilesRailWidth';
import { PanelToolbar } from '../../styles/design-system';
import { useImmersiveView } from '../../contexts/ImmersiveShellContext';
import { useProjectAgentStream } from './useProjectAgentStream';
import { useProjectSessionRouting } from './useProjectSessionRouting';
import '../../components/agents/AgentsWorkspace.scss';
import '../../styles/files-rail.scss';

type HomeHandoffState = { homeDraft?: string; homeAttachments?: AgentAttachment[] };

const SESSIONS_WIDTH_PX = 240;
const CHAT_MIN_PX = 300;
const FILES_RAIL_MIN_PX = 200;
const FILES_RAIL_DEFAULT_PX = 400;
const FILES_RAIL_WIDTH_KEY = 'openkms_agents_files_rail_width_px_v1';
const FILES_RAIL_OPEN_KEY = 'openkms_agents_files_rail_open_v1';

/** Collapsed or not, remembered per browser. Default open: the rail was always there before it could be hidden. */
function readFilesRailOpen(): boolean {
  try {
    return localStorage.getItem(FILES_RAIL_OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

function persistFilesRailOpen(open: boolean): void {
  try {
    localStorage.setItem(FILES_RAIL_OPEN_KEY, open ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function ProjectWorkspace() {
  const { projectId = '', sessionId } = useParams<{ projectId: string; sessionId?: string }>();
  const { t } = useTranslation('agents');
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [project, setProject] = useState<ProjectResponse | null>(null);
  const [planMode, setPlanMode] = useState(false);
  const [filesRailOpen, setFilesRailOpen] = useState(readFilesRailOpen);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const homeDraftConsumedRef = useRef(false);

  const session = useProjectSessionRouting(projectId, sessionId);
  // Live NDJSON vs durable poll: stream.loading = browser stream; turnInProgress = server last_turn.
  const stream = useProjectAgentStream({
    projectId,
    convId: session.convId,
    activeConv: session.activeConv,
    planMode,
    messages: session.messages,
    setMessages: session.setMessages,
    refreshConversations: session.refreshConversations,
    loadMessages: session.loadMessages,
    ensureConv: session.ensureConv,
    beginLiveStream: session.beginLiveStream,
    endLiveStream: session.endLiveStream,
    markTurnRunning: session.markTurnRunning,
    turnInProgress: session.turnInProgress,
    t,
  });
  const onSendRef = useRef(stream.onSend);
  useEffect(() => {
    onSendRef.current = stream.onSend;
  }, [stream.onSend]);

  /**
   * Send from the project-home composer (no session in the URL yet).
   *
   * Creating the conversation navigates to `/projects/:id/sessions/:cid`, which is a different
   * route element — this component unmounts. Posting the turn from *here* then updates state on
   * a dead instance: the request reaches the server but the UI shows nothing until a refresh.
   * So create the session, hand the draft to the destination instance, and let that one send.
   */
  const handleSend = useCallback(
    async (text: string, attachments: AgentAttachment[] = []) => {
      const activeConv = session.convId ?? sessionId ?? null;
      if (activeConv) {
        await stream.onSend(text, attachments);
        return;
      }
      try {
        const conv = await createProjectConversation(projectId);
        navigate(projectWorkspacePath(projectId, conv.id), {
          state: { homeDraft: text, homeAttachments: attachments },
        });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    },
    [session.convId, sessionId, stream, projectId, navigate],
  );

  // Home composer: create session then land here with `{ homeDraft }` to send once.
  useEffect(() => {
    if (homeDraftConsumedRef.current) return;
    if (!session.conversationsReady || !session.convId) return;
    if (sessionId && session.convId !== sessionId) return;
    const handoff = location.state as HomeHandoffState | null;
    const draft = handoff?.homeDraft?.trim();
    if (!draft) return;
    homeDraftConsumedRef.current = true;
    navigate(
      { pathname: location.pathname, search: location.search },
      { replace: true, state: {} },
    );
    void onSendRef.current(draft, handoff?.homeAttachments ?? []);
  }, [
    session.conversationsReady,
    session.convId,
    sessionId,
    location.state,
    location.pathname,
    location.search,
    navigate,
  ]);

  /** Pure: the available width comes in as an argument, so this is safe to call while
   *  rendering (reading `bodyRef.current` here would be a ref read during render). */
  const clampFilesRailWidth = useCallback((w: number, bodyWidth: number) => {
    const max = Math.max(FILES_RAIL_MIN_PX, bodyWidth - SESSIONS_WIDTH_PX - CHAT_MIN_PX - 8);
    return Math.round(Math.min(max, Math.max(FILES_RAIL_MIN_PX, w)));
  }, []);

  const filesRail = useFilesRailWidth({
    storageKey: FILES_RAIL_WIDTH_KEY,
    defaultPx: FILES_RAIL_DEFAULT_PX,
    containerRef: bodyRef,
    clamp: clampFilesRailWidth,
  });

  useEffect(() => {
    getProject(projectId)
      .then(setProject)
      .catch((e) => toast.error(String(e)));
  }, [projectId]);

  useImmersiveView('openkms-agents-fullpage');

  useEffect(() => {
    if (!isMobile || (!sessionsOpen && !filesOpen)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSessionsOpen(false);
        setFilesOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobile, sessionsOpen, filesOpen]);

  // Leaving the mobile layout closes the drawers, and switching session resets them.
  // Adjusting state during render (not in an effect) keeps behaviour identical without a
  // first render that still shows the stale drawer.
  if (!isMobile && (sessionsOpen || filesOpen)) {
    setSessionsOpen(false);
    setFilesOpen(false);
  }
  const [sessionsForSession, setSessionsForSession] = useState(sessionId);
  if (sessionId !== sessionsForSession) {
    setSessionsForSession(sessionId);
    setSessionsOpen(false);
  }

  const openSessions = () => {
    setFilesOpen(false);
    setSessionsOpen(true);
  };

  const openFiles = () => {
    setSessionsOpen(false);
    setFilesOpen(true);
  };

  const closeOverlays = () => {
    setSessionsOpen(false);
    setFilesOpen(false);
  };

  const setFilesRailOpenPersisted = (open: boolean) => {
    setFilesRailOpen(open);
    persistFilesRailOpen(open);
  };

  const loadProject = useCallback(async () => {
    setProject(await getProject(projectId));
  }, [projectId]);

  const onDeleteConv = (id: string) => {
    void session.onDeleteConv(id, t('sessions.deleteError')).then((result) => {
      if (result?.deletedActive) stream.clearStreamUi();
    });
  };

  if (!project) return <AgentsWorkspaceSkeleton />;

  const filesRailWidth = filesRail.width;
  const toolbarTitle = session.sessionTitle?.trim() || project.name;

  // A live stream delivering parts is itself proof of progress: while polling is skipped the
  // persisted heartbeat is stale by design, so trusting it made every streaming turn look
  // stalled and hid "Thinking…" between tools. Judge staleness only without a live connection
  // (reopening a session, or waking from sleep).
  const stalledVisible = session.turnStalled && !stream.liveStreamingVisible;

  const chat = (
    <AgentChatMain
      sessionTitle={session.sessionTitle}
      messages={session.messages}
      loading={stream.liveStreamingVisible || session.turnInProgress}
      stalled={stalledVisible}
      planMode={planMode}
      onPlanModeChange={setPlanMode}
      onSend={handleSend}
      onUploadAttachment={async (file) => {
        const cid = await session.ensureConv();
        return uploadProjectAttachment(projectId, cid, file);
      }}
      onDiscardAttachment={(a) => {
        if (!session.convId) return;
        void deleteProjectAttachment(projectId, session.convId, a.id, a.mime).catch(() => {
          /* best-effort; the sweep on the next send reclaims it */
        });
      }}
      todos={stream.todos}
      todoRevision={stream.todoRevision}
      onDismissPlan={stream.dismissPlan}
      interruptSummary={stream.interrupt}
      interruptBusy={stream.hitlBusy}
      onInterruptApprove={stream.interrupt ? stream.onInterruptApprove : undefined}
      onInterruptReject={stream.interrupt ? stream.onInterruptReject : undefined}
      prefillInput={stream.prefillInput}
      onPrefillApplied={() => stream.setPrefillInput(null)}
      onRevertUserMessage={session.convId ? stream.onRevertUserMessage : undefined}
      reverting={stream.reverting}
      hasMoreOlder={session.hasMoreOlder}
      loadingOlder={session.loadingOlder}
      onLoadOlderMessages={
        session.convId
          ? () => session.loadOlderMessages(session.convId!)
          : undefined
      }
      hideSessionHeader={isMobile}
    />
  );

  const sidebar = (
    <AgentSessionSidebar
      projectId={projectId}
      projectName={project.name}
      projectSlug={project.description?.trim() || project.slug}
      conversations={session.conversations}
      activeId={session.convId}
      onNewChat={session.onNewChat}
      onRename={(id, title) => void session.onRenameConv(id, title, t('sessions.renameError'))}
      onAutoRename={(id) => void session.onAutoRenameConv(id, t('sessions.autoRenameError'))}
      onDelete={onDeleteConv}
      onSessionActivate={isMobile ? closeOverlays : undefined}
      hideBackLink={isMobile}
    />
  );

  return (
    <div className={`ds-agents-workspace${isMobile ? ' ds-agents-workspace--mobile' : ''}`}>
      {isMobile ? (
        <PanelToolbar
          as="div"
          className="agents-mobile-toolbar"
          leading={
            <>
              <Link to="/agents" className="agents-mobile-back" aria-label={t('sessions.back')}>
                <ArrowLeft size={18} />
                <span className="ds-compact-label">{t('sessions.back')}</span>
              </Link>
              <span className="agents-mobile-title" title={toolbarTitle}>
                {toolbarTitle}
              </span>
            </>
          }
          actions={
            <>
              <button
                type="button"
                className={`agents-mobile-chrome-btn${sessionsOpen ? ' is-active' : ''}`}
                onClick={() => (sessionsOpen ? closeOverlays() : openSessions())}
                aria-expanded={sessionsOpen}
                aria-controls="agents-sessions-drawer"
              >
                <MessagesSquare size={18} aria-hidden />
                <span className="ds-compact-label">{t('workspace.sessions')}</span>
              </button>
              <button
                type="button"
                className={`agents-mobile-chrome-btn${filesOpen ? ' is-active' : ''}`}
                onClick={() => (filesOpen ? closeOverlays() : openFiles())}
                aria-expanded={filesOpen}
                aria-controls="agents-files-sheet"
              >
                <FolderTree size={18} aria-hidden />
                <span className="ds-compact-label">{t('workspace.files')}</span>
              </button>
              <Link
                to={`/projects/${projectId}/settings`}
                className="agents-mobile-chrome-btn"
                aria-label={t('settings.title')}
                title={t('settings.title')}
              >
                <Settings size={18} aria-hidden />
                <span className="ds-compact-label">{t('settings.title')}</span>
              </Link>
            </>
          }
        />
      ) : null}

      <div className="ds-agents-workspace-body" ref={bodyRef}>
        {isMobile ? (
          <>
            <div
              id="agents-sessions-drawer"
              className={`agents-sessions-drawer${sessionsOpen ? ' is-open' : ''}`}
              aria-hidden={!sessionsOpen}
            >
              {sidebar}
            </div>
            {chat}
            <div
              id="agents-files-sheet"
              className={`agents-files-sheet${filesOpen ? ' is-open' : ''}`}
              aria-hidden={!filesOpen}
            >
              {filesOpen ? (
                <AgentFilesPanel
                  projectId={projectId}
                  gitInitialized={project.git_initialized}
                  onGitChange={loadProject}
                  railWidthPx={filesRailWidth}
                  variant="sheet"
                  onCollapse={closeOverlays}
                />
              ) : null}
            </div>
          </>
        ) : (
          <>
            {sidebar}
            {chat}
            {filesRailOpen ? (
              <>
                <div
                  className="ds-files-rail-resize-handle"
                  role="separator"
                  aria-orientation="vertical"
                  aria-valuenow={filesRailWidth}
                  aria-valuemin={FILES_RAIL_MIN_PX}
                  aria-valuemax={clampFilesRailWidth(9999, filesRail.containerWidthPx)}
                  aria-label={t('workspace.resizeFilesRail')}
                  title={t('workspace.resizeFilesRailHint')}
                  onMouseDown={filesRail.onResizePointerDown}
                />
                <AgentFilesPanel
                  id="agents-files-rail"
                  projectId={projectId}
                  gitInitialized={project.git_initialized}
                  onGitChange={loadProject}
                  railWidthPx={filesRailWidth}
                  onRailWidthChange={filesRail.setWidth}
                  onCollapse={() => setFilesRailOpenPersisted(false)}
                />
              </>
            ) : (
              // Collapsed: one chip over the chat's top-right, the mirror of the head's collapse button.
              <button
                type="button"
                className="ds-files-rail-toggle ds-files-rail-chip"
                onClick={() => setFilesRailOpenPersisted(true)}
                aria-expanded={false}
                aria-controls="agents-files-rail"
                title={t('workspace.files')}
                aria-label={t('workspace.files')}
              >
                <FolderTree size={14} aria-hidden />
                {t('workspace.files')}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
