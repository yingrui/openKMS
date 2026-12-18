import { type ReactNode, useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { RouteSuspense } from '../DelayedLoading';
import { X, LogIn, Home } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isConsoleShellPath } from '../../config/appModules';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { useAuth } from '../../contexts/AuthContext';
import { SidebarLayoutProvider } from '../../contexts/SidebarLayoutContext';
import { ImmersiveShellProvider } from '../../contexts/ImmersiveShellContext';
import { OntologyMobileRailProvider, useOntologyMobileRail } from '../../contexts/OntologyMobileRailContext';
import { ConsoleMobileNavProvider, useConsoleMobileNav } from '../../contexts/ConsoleMobileNavContext';
import { ConfirmProvider } from '../../contexts/ConfirmContext';
import { ManagerNavRail } from '../ontology/ManagerNavRail';
import { FunctionEditorNavRail } from '../ontology/FunctionEditorNavRail';
import {
  getOntologySubApp,
  isFunctionEditorWorkspacePath,
  isObjectExplorerExplorePath,
  isOntologySuitePath,
} from '../ontology/getOntologySubApp';
import '../../App.scss';
import { ApiUnreachableBanner } from '../ApiUnreachableBanner';

function OntologyRail({ subApp }: { subApp: ReturnType<typeof getOntologySubApp> }) {
  if (subApp === 'ontology-manager') return <ManagerNavRail />;
  if (subApp === 'function-editor') return <FunctionEditorNavRail />;
  return null;
}

function OntologySection({
  subApp,
  children,
}: {
  subApp: ReturnType<typeof getOntologySubApp>;
  children: ReactNode;
}) {
  const { t } = useTranslation('layout');
  const { ontologyRailOpen, setOntologyRailAvailable, closeRails } = useOntologyMobileRail();

  useEffect(() => {
    setOntologyRailAvailable(true);
    return () => setOntologyRailAvailable(false);
  }, [setOntologyRailAvailable]);

  return (
    <div className="ontology-section-layout">
      {ontologyRailOpen ? (
        <button
          type="button"
          className="mobile-rail-backdrop"
          aria-label={t('closeNavRail')}
          onClick={closeRails}
        />
      ) : null}
      <div
        className={`ontology-section-layout__rail${ontologyRailOpen ? ' is-open' : ''}`}
        id="ontology-nav-rail-drawer"
      >
        <OntologyRail subApp={subApp} />
      </div>
      <div className="ontology-section-layout__main app-page-pane">{children}</div>
    </div>
  );
}

function MainLayoutInner() {
  const { t } = useTranslation('layout');
  const location = useLocation();
  const navigate = useNavigate();
  const {
    isAuthenticated,
    isLoading,
    authError,
    clearAuthError,
    retryAuth,
    login,
    canAccessPath,
    canAccessConsole,
    permissionPatternsReady,
  } = useAuth();
  const { consoleNavOpen, closeConsoleNav } = useConsoleMobileNav();
  const isHome = location.pathname === '/';
  const showAuthRequired = !isLoading && !isAuthenticated && !isHome;
  const showPathDenied =
    !isLoading && isAuthenticated && permissionPatternsReady && !canAccessPath(location.pathname);

  const isAgentsWorkspace =
    /^\/projects\/[^/]+\/sessions\/[^/]+$/.test(location.pathname) ||
    /^\/projects\/[^/]+\/sessions\/[^/]+\/review$/.test(location.pathname) ||
    /^\/projects\/[^/]+$/.test(location.pathname);
  const isDetailPage =
    location.pathname.startsWith('/documents/view') ||
    location.pathname.startsWith('/articles/view') ||
    location.pathname.startsWith('/knowledge-bases/') ||
    location.pathname.startsWith('/wikis/') ||
    isAgentsWorkspace;
  const isSearchPage = location.pathname === '/search';

  const ontologySubApp = getOntologySubApp(location.pathname);
  /* The object explorer has two sections, so a 220px rail to list them wasted the width that the charts need;
     it carries a two-item strip instead (see `ExplorerSectionSwitch`). */
  const showOntologyRail =
    isOntologySuitePath(location.pathname) &&
    !isFunctionEditorWorkspacePath(location.pathname) &&
    ontologySubApp !== 'object-explorer';
  const isExplorePage = isObjectExplorerExplorePath(location.pathname);
  const isEditorWorkspace = isFunctionEditorWorkspacePath(location.pathname);
  const isChamberRun = /^\/chamber\/[^/]+$/.test(location.pathname);

  const sidebarCollapsed = true;
  const onArticles =
    location.pathname === '/articles' || location.pathname.startsWith('/articles/');
  const onDocuments =
    location.pathname === '/documents' || location.pathname.startsWith('/documents/');
  const onMedia = location.pathname === '/media' || location.pathname.startsWith('/media/');
  const showChannelRail = onArticles || onDocuments || onMedia;
  // A page with its own left rail: the rail runs to the window edge, the gutter moves onto the main column.
  const showRail = location.pathname === '/audit-log';
  const consoleShell = isConsoleShellPath(location.pathname);
  const showConsoleMobileNav = consoleShell && canAccessConsole && consoleNavOpen;

  let ontologyRailModifier = '';
  if (ontologySubApp === 'ontology-manager') ontologyRailModifier = ' app-content--with-ontology-manager-rail';
  else if (ontologySubApp === 'function-editor') ontologyRailModifier = ' app-content--with-function-editor-rail';

  // A lazy route suspends inside the shell, so its fallback fills the content area — the same place the page's own
  // loader will appear. Outside the shell (login, signup) the top-level boundary still covers the window.
  let ontologyOutlet: ReactNode = (
    <RouteSuspense>
      <Outlet />
    </RouteSuspense>
  );
  if (showOntologyRail) {
    ontologyOutlet = (
      <OntologySection subApp={ontologySubApp}>
        <RouteSuspense>
          <Outlet />
        </RouteSuspense>
      </OntologySection>
    );
  }

  return (
    <div
      className={`app-layout ${consoleShell ? 'app-layout--console' : 'app-layout--sidebar-collapsed'}`}
    >
      <Header />
      {/* Only inside the shell: at boot an unreachable service gets the whole page, not a strip. */}
      <ApiUnreachableBanner />
      <div className="app-shell-body">
        {showConsoleMobileNav ? (
          <button
            type="button"
            className="mobile-rail-backdrop"
            aria-label={t('closeNavRail')}
            onClick={closeConsoleNav}
          />
        ) : null}
        <Sidebar />
        <main className="app-main">
        {showAuthRequired && (
          <div className="auth-required-message" role="alert">
            <h2 className="auth-required-title">{t('authRequiredTitle')}</h2>
            <p className="auth-required-text">{t('authRequiredBody')}</p>
            <button type="button" onClick={login} className="auth-required-btn">
              <LogIn size={20} />
              <span>{t('logIn')}</span>
            </button>
          </div>
        )}
        {authError && (
          <div className="auth-error-banner" role="alert">
            <span>{authError}</span>
            <div className="auth-error-banner-actions">
              <button type="button" onClick={retryAuth} className="auth-error-banner-retry">
                {t('authErrorRetry')}
              </button>
              <button
                type="button"
                onClick={clearAuthError}
                className="auth-error-banner-dismiss"
                aria-label={t('dismiss')}
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}
        {!showAuthRequired && showPathDenied && (
          <div className="auth-required-message" role="alert">
            <h2 className="auth-required-title">{t('accessDeniedTitle')}</h2>
            <p className="auth-required-text">{t('accessDeniedBody')}</p>
            <button type="button" onClick={() => navigate('/', { replace: true })} className="auth-required-btn">
              <Home size={20} />
              <span>{t('home')}</span>
            </button>
          </div>
        )}
        {/* While the session probe is in flight the page is not mounted: every page mounts its own fetch,
            and against a service that is down that burst of requests produced a toast per failure before
            the answer ("signed in" or "unavailable") had arrived. */}
        {!isLoading && !showAuthRequired && !showPathDenied && (
          <SidebarLayoutProvider sidebarCollapsed={sidebarCollapsed}>
            <div
              className={`app-content ${isDetailPage ? 'app-content--compact' : ''}${isHome ? ' app-content--home' : ''}${isSearchPage ? ' app-content--search' : ''}${isExplorePage ? ' app-content--object-explorer' : ''}${isEditorWorkspace ? ' app-content--function-editor-workspace' : ''}${isChamberRun ? ' app-content--chamber-run' : ''}${showChannelRail ? ' app-content--with-channel-rail' : ''}${showRail ? ' app-content--with-rail' : ''}${ontologyRailModifier}`}
            >
              {ontologyOutlet}
            </div>
          </SidebarLayoutProvider>
        )}
        </main>
      </div>
    </div>
  );
}

export function MainLayout() {
  return (
    <ImmersiveShellProvider>
      <OntologyMobileRailProvider>
        <ConsoleMobileNavProvider>
          <ConfirmProvider>
            <MainLayoutInner />
          </ConfirmProvider>
        </ConsoleMobileNavProvider>
      </OntologyMobileRailProvider>
    </ImmersiveShellProvider>
  );
}
