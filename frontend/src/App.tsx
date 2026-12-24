import { lazy, Suspense } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Outlet,
  Navigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthProvider } from './contexts/AuthContext';
import { BootLoading } from './components/DelayedLoading';
import { SystemPublicProvider } from './contexts/SystemPublicContext';
import { FeatureTogglesProvider } from './contexts/FeatureTogglesContext';
import { DocumentChannelsProvider } from './contexts/DocumentChannelsContext';
import { ArticleChannelsProvider } from './contexts/ArticleChannelsContext';
import { MediaChannelsProvider } from './contexts/MediaChannelsContext';
import { MainLayout } from './components/Layout/MainLayout';
import { savedExplorationPath } from './pages/shared/explorationPath';
import { PagePaneLayout } from './components/Layout/PagePaneLayout';
import {
  ArticlesSectionLayout,
  DocumentsSectionLayout,
  MediaSectionLayout,
} from './components/channels/ChannelSectionLayout';
import { BuildStamp } from './components/Layout/BuildStamp';
import { Profile } from './pages/Profile';
import { UserSettings } from './pages/UserSettings';
import { Login } from './pages/auth/Login';
import { Signup } from './pages/auth/Signup';
import { KnowledgeBaseList } from './pages/knowledge-bases/KnowledgeBaseList';
import { WikiSpaceList } from './pages/wiki-spaces/WikiSpaceList';
import { GlossaryList } from './pages/glossaries/GlossaryList';
import { GlossaryDetail } from './pages/glossaries/GlossaryDetail';
import { GlossarySettings } from './pages/glossaries/GlossarySettings';
import { ConsoleLayout } from './pages/console/ConsoleLayout';
import { ConsoleOverview } from './pages/console/operations/ConsoleOverview';
import { ConsoleSettings } from './pages/console/operations/ConsoleSettings';
import { ConsoleUsers } from './pages/console/permissions/ConsoleUsers';
import { ConsoleFeatureToggles } from './pages/console/operations/ConsoleFeatureToggles';
import { ConsoleStorage } from './pages/console/data/ConsoleStorage';
import { ConsoleHealth } from './pages/console/operations/ConsoleHealth';
import { ObjectTypesPage } from './pages/ontology-manager/ObjectTypesPage';
import { LinkTypesPage } from './pages/ontology-manager/LinkTypesPage';
import { ConsoleDataSources } from './pages/console/data/ConsoleDataSources';
import { ConsoleKubernetes } from './pages/console/kubernetes/ConsoleKubernetes';
import { ConsoleKubernetesDetail } from './pages/console/kubernetes/ConsoleKubernetesDetail';
import { ConnectorsPage } from './pages/connectors/ConnectorsPage';
import { ConnectorDetailPage } from './pages/connectors/ConnectorDetailPage';
import { DatasetsListPage } from './pages/catalog/DatasetsListPage';
import { ConsolePermissionManagement } from './pages/console/permissions/ConsolePermissionManagement';
import { ConsoleAccessGroups } from './pages/console/permissions/ConsoleAccessGroups';
import { ConsoleDataSecurityIssues } from './pages/console/data/ConsoleDataSecurityIssues';
import { EvaluationDatasetList } from './pages/evaluations/EvaluationDatasetList';
import { EvaluationDatasetDetailPage } from './pages/evaluations/EvaluationDatasetDetailPage';
import { EvaluationSharingTab } from './pages/evaluations/EvaluationSharingTab';
import { EvaluationOverviewTab } from './pages/evaluations/EvaluationOverviewTab';
import { EvaluationItemsTab } from './pages/evaluations/EvaluationItemsTab';
import { EvaluationRunsTab } from './pages/evaluations/EvaluationRunsTab';
import { EvaluationRunDetailPage } from './pages/evaluations/EvaluationRunDetailPage';
import { EvaluationDatasetSettings } from './pages/evaluations/EvaluationDatasetSettings';
import { FeatureGate } from './components/FeatureGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  GroupMembersLegacyRedirect,
  LegacyJobRunRedirect,
  AgentProjectSettingsRedirect,
  AgentProjectWorkspaceRedirect,
  LegacyConsoleDatasetRedirect,
  LegacyOntologyDatasetRedirect,
  LegacyOntologyActionsRedirect,
  LegacyExplorerObjectRedirect,
  LegacyExplorerLinkRedirect,
  LegacyOntologyRedirect,
  LegacyObjectsRedirect,
  LegacyLinksRedirect,
  LegacyChamberSettingsRedirect,
  LegacyAppsRedirect,
} from './routes-legacy-redirects';

function AppLoadingFallback() {
  return <BootLoading />;
}

const Home = lazy(() => import('./pages/Home').then((m) => ({ default: m.Home })));
const AuditLogPage = lazy(() =>
  import('./pages/console/operations/AuditLogPage').then((m) => ({ default: m.AuditLogPage })),
);
const GlobalSearch = lazy(() => import('./pages/GlobalSearch').then((m) => ({ default: m.GlobalSearch })));
const DocumentsIndex = lazy(() => import('./pages/documents/DocumentsIndex').then((m) => ({ default: m.DocumentsIndex })));
const DocumentChannel = lazy(() => import('./pages/documents/DocumentChannel').then((m) => ({ default: m.DocumentChannel })));
const DocumentChannels = lazy(() => import('./pages/documents/DocumentChannels').then((m) => ({ default: m.DocumentChannels })));
const ArticlesIndex = lazy(() => import('./pages/articles/ArticlesIndex').then((m) => ({ default: m.ArticlesIndex })));
const ArticleChannel = lazy(() => import('./pages/articles/ArticleChannel').then((m) => ({ default: m.ArticleChannel })));
const ArticleChannels = lazy(() => import('./pages/articles/ArticleChannels').then((m) => ({ default: m.ArticleChannels })));
const MediaIndex = lazy(() => import('./pages/media/MediaIndex').then((m) => ({ default: m.MediaIndex })));
const MediaChannel = lazy(() => import('./pages/media/MediaChannel').then((m) => ({ default: m.MediaChannel })));
const MediaChannels = lazy(() => import('./pages/media/MediaChannels').then((m) => ({ default: m.MediaChannels })));
const MediaDetail = lazy(() => import('./pages/media/MediaDetail').then((m) => ({ default: m.MediaDetail })));
const MediaChannelSettings = lazy(() =>
  import('./pages/media/MediaChannelSettings').then((m) => ({ default: m.MediaChannelSettings })),
);
const MediaGenerate = lazy(() => import('./pages/media/MediaGenerate').then((m) => ({ default: m.MediaGenerate })));
const KnowledgeBaseDetail = lazy(() =>
  import('./pages/knowledge-bases/KnowledgeBaseDetail').then((m) => ({ default: m.KnowledgeBaseDetail })),
);
const KbSection = lazy(() =>
  import('./pages/knowledge-bases/detail/KbSection').then((m) => ({ default: m.KbSection })),
);
import { WORKFORCE_DETAIL_ROUTE, WORKFORCE_ROUTES } from './pages/workforce/workforceRoutes';
const Pipelines = lazy(() => import('./pages/pipelines/Pipelines').then((m) => ({ default: m.Pipelines })));
const JobRuns = lazy(() => import('./pages/job-runs/JobRuns').then((m) => ({ default: m.JobRuns })));
const SchedulesPage = lazy(() => import('./pages/job-runs/SchedulesPage').then((m) => ({ default: m.SchedulesPage })));
const JobDetail = lazy(() => import('./pages/job-runs/JobDetail').then((m) => ({ default: m.JobDetail })));
const Models = lazy(() => import('./pages/models/Models').then((m) => ({ default: m.Models })));
const ModelDetail = lazy(() => import('./pages/models/ModelDetail').then((m) => ({ default: m.ModelDetail })));
const OntologyList = lazy(() => import('./pages/ontology-manager/OntologyList').then((m) => ({ default: m.OntologyList })));
const ObjectsList = lazy(() => import('./pages/object-explorer/ObjectsList').then((m) => ({ default: m.ObjectsList })));
const FunctionsListPage = lazy(() =>
  import('./pages/ontology-manager/FunctionsListPage').then((m) => ({ default: m.FunctionsListPage })),
);
const FunctionDetailPage = lazy(() =>
  import('./pages/ontology-manager/FunctionDetailPage').then((m) => ({ default: m.FunctionDetailPage })),
);
const FunctionOverviewTab = lazy(() =>
  import('./pages/ontology-manager/FunctionDetailPage').then((m) => ({ default: m.FunctionOverviewTab })),
);
const FunctionObservabilityTab = lazy(() =>
  import('./pages/ontology-manager/FunctionDetailPage').then((m) => ({ default: m.FunctionObservabilityTab })),
);
const GroupsListPage = lazy(() =>
  import('./pages/ontology-manager/GroupsListPage').then((m) => ({ default: m.GroupsListPage })),
);
const RulesPage = lazy(() =>
  import('./pages/catalog/rules/RulesPage').then((m) => ({ default: m.RulesPage })),
);
const RuleDetailPage = lazy(() =>
  import('./pages/catalog/rules/RuleDetailPage').then((m) => ({ default: m.RuleDetailPage })),
);
const RuleNewPage = lazy(() =>
  import('./pages/catalog/rules/RuleNewPage').then((m) => ({ default: m.RuleNewPage })),
);
const RuleOverviewTab = lazy(() =>
  import('./pages/catalog/rules/RuleOverviewTab').then((m) => ({ default: m.RuleOverviewTab })),
);
const RuleEventsTab = lazy(() =>
  import('./pages/catalog/rules/RuleEventsTab').then((m) => ({ default: m.RuleEventsTab })),
);
const RuleSettingsTab = lazy(() =>
  import('./pages/catalog/rules/RuleSettingsTab').then((m) => ({ default: m.RuleSettingsTab })),
);
const ActionsListPage = lazy(() =>
  import('./pages/ontology-manager/ActionsListPage').then((m) => ({ default: m.ActionsListPage })),
);
const ActionDetailPage = lazy(() =>
  import('./pages/ontology-manager/ActionDetailPage').then((m) => ({ default: m.ActionDetailPage })),
);
const ActionOverviewTab = lazy(() =>
  import('./pages/ontology-manager/ActionDetailPage').then((m) => ({ default: m.ActionOverviewTab })),
);
const ActionWebhookTab = lazy(() =>
  import('./pages/ontology-manager/ActionDetailPage').then((m) => ({ default: m.ActionWebhookTab })),
);
const ActionRulesTab = lazy(() =>
  import('./pages/ontology-manager/ActionDetailPage').then((m) => ({ default: m.ActionRulesTab })),
);
const ActionLogTab = lazy(() =>
  import('./pages/ontology-manager/ActionDetailPage').then((m) => ({ default: m.ActionLogTab })),
);
const GroupDetailPage = lazy(() =>
  import('./pages/ontology-manager/GroupDetailPage').then((m) => ({ default: m.GroupDetailPage })),
);
const GroupOverviewTab = lazy(() =>
  import('./pages/ontology-manager/GroupDetailPage').then((m) => ({ default: m.GroupOverviewTab })),
);
const GroupRelatedTab = lazy(() =>
  import('./pages/ontology-manager/GroupDetailPage').then((m) => ({ default: m.GroupRelatedTab })),
);
const ObjectTypeManagerDetailPage = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypeDetailPage })),
);
const ObjectTypeOverviewTab = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeOverviewTab').then((m) => ({
    default: m.ObjectTypeOverviewTab,
  })),
);
const ObjectTypeInstancesTab = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypeInstancesTab })),
);
const LinkTypeInstancesTab = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeInstancesTab })),
);
const ObjectTypePropertiesTab = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypePropertiesTab })),
);
const ObjectTypeDatasourcesTab = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypeDatasourcesTab })),
);
const ObjectTypeSharingTab = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypeSharingTab })),
);
const ObjectTypeSettingsRedirect = lazy(() =>
  import('./pages/ontology-manager/ObjectTypeDetailPage').then((m) => ({ default: m.ObjectTypeSettingsRedirect })),
);
const LinkTypeManagerDetailPage = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeDetailPage })),
);
const LinkTypeOverviewTab = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeOverviewTab })),
);
const LinkTypeDatasourcesTab = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeDatasourcesTab })),
);
const LinkTypeSharingTab = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeSharingTab })),
);
const LinkTypeSettingsRedirect = lazy(() =>
  import('./pages/ontology-manager/LinkTypeDetailPage').then((m) => ({ default: m.LinkTypeSettingsRedirect })),
);
const FunctionEditorListPage = lazy(() =>
  import('./pages/function-editor/FunctionEditorListPage').then((m) => ({ default: m.FunctionEditorListPage })),
);
const FunctionEditorWorkspacePage = lazy(() =>
  import('./pages/function-editor/FunctionEditorWorkspacePage').then((m) => ({ default: m.FunctionEditorWorkspacePage })),
);
const DomainServicesPage = lazy(() =>
  import('./pages/domain-services/ExternalServicesPage').then((m) => ({ default: m.ExternalServicesPage })),
);
const DomainContextDetailPage = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextDetailPage })));
const DomainContextOverviewTab = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextOverviewTab })));
const DomainContextSettingsTab = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextSettingsTab })));
const DomainContextObjectsTab = lazy(() => import('./pages/domain-services/DomainContextObjectsTab').then((m) => ({ default: m.DomainContextObjectsTab })));
const DomainContextServicesTab = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextServicesTab })));
const DomainContextRelationsTab = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextRelationsTab })));
const DomainContextConsumersTab = lazy(() => import('./pages/domain-services/DomainContextDetailPage').then((m) => ({ default: m.DomainContextConsumersTab })));
const ChamberGalleryPage = lazy(() =>
  import('./pages/chamber/ChamberGalleryPage').then((m) => ({ default: m.ChamberGalleryPage })),
);
const ChamberRegisterPage = lazy(() =>
  import('./pages/chamber/ChamberRegisterPage').then((m) => ({ default: m.ChamberRegisterPage })),
);
const ChamberRunPage = lazy(() =>
  import('./pages/chamber/ChamberRunPage').then((m) => ({ default: m.ChamberRunPage })),
);
const ChamberSettingsPage = lazy(() =>
  import('./pages/chamber/ChamberSettingsPage').then((m) => ({ default: m.ChamberSettingsPage })),
);
const ObjectGraphBrowser = lazy(() => import('./pages/object-explorer/graph/ObjectGraphBrowser').then((m) => ({ default: m.ObjectGraphBrowser })));
const OntologyRulesPage = lazy(() => import('./pages/ontology-rules/RulesListPage').then((m) => ({ default: m.RulesListPage })));
const OntologyRuleDetailPage = lazy(() => import('./pages/ontology-rules/RuleDetailPage').then((m) => ({ default: m.RuleDetailPage })));
const OntologyRuleOverviewTab = lazy(() => import('./pages/ontology-rules/RuleDetailPage').then((m) => ({ default: m.RuleOverviewTab })));
const OntologyRuleResultsTab = lazy(() => import('./pages/ontology-rules/RuleResultsTab').then((m) => ({ default: m.RuleResultsTab })));
const ObjectExplorationPage = lazy(() =>
  import('./pages/object-explorer/ObjectExplorationPage').then((m) => ({ default: m.ObjectExplorationPage })),
);
const DocumentDetail = lazy(() => import('./pages/documents/DocumentDetail').then((m) => ({ default: m.DocumentDetail })));
const WikiSpaceSettings = lazy(() =>
  import('./pages/wiki-spaces/WikiSpaceSettings').then((m) => ({ default: m.WikiSpaceSettings })),
);
const WikiWorkspace = lazy(() => import('./pages/wiki-spaces/WikiWorkspace').then((m) => ({ default: m.WikiWorkspace })));
const DocumentChannelSettings = lazy(() =>
  import('./pages/documents/DocumentChannelSettings').then((m) => ({ default: m.DocumentChannelSettings })),
);
const ArticleDetail = lazy(() => import('./pages/articles/ArticleDetail').then((m) => ({ default: m.ArticleDetail })));
const ArticleChannelSettings = lazy(() =>
  import('./pages/articles/ArticleChannelSettings').then((m) => ({ default: m.ArticleChannelSettings })),
);
const DatasetManagerDetailPage = lazy(() =>
  import('./pages/catalog/DatasetDetailPage').then((m) => ({ default: m.DatasetDetailPage })),
);
const DataModelPage = lazy(() =>
  import('./pages/catalog/model/DataModelPage').then((m) => ({ default: m.DataModelPage })),
);
const MetricsListPage = lazy(() =>
  import('./pages/catalog/model/MetricsListPage').then((m) => ({ default: m.MetricsListPage })),
);
const SemanticModelDetailPage = lazy(() =>
  import('./pages/catalog/model/SemanticModelDetailPage').then((m) => ({
    default: m.SemanticModelDetailPage,
  })),
);
const ModelMetricsSection = lazy(() =>
  import('./pages/catalog/model/ModelMetricsSection').then((m) => ({
    default: m.ModelMetricsSection,
  })),
);
const ModelDatasetsSection = lazy(() =>
  import('./pages/catalog/model/ModelDatasetsSection').then((m) => ({
    default: m.ModelDatasetsSection,
  })),
);
const ModelRelationshipsSection = lazy(() =>
  import('./pages/catalog/model/ModelRelationshipsSection').then((m) => ({
    default: m.ModelRelationshipsSection,
  })),
);
const ModelPlaygroundSection = lazy(() =>
  import('./pages/catalog/model/ModelPlaygroundSection').then((m) => ({
    default: m.ModelPlaygroundSection,
  })),
);
const ModelSettingsTab = lazy(() =>
  import('./pages/catalog/model/ModelSettingsTab').then((m) => ({
    default: m.ModelSettingsTab,
  })),
);
const ModelDataResourcesSection = lazy(() =>
  import('./pages/catalog/model/ModelDataResourcesSection').then((m) => ({
    default: m.ModelDataResourcesSection,
  })),
);
const ModelDataResourceDetail = lazy(() =>
  import('./pages/catalog/model/ModelDataResourceDetail').then((m) => ({
    default: m.ModelDataResourceDetail,
  })),
);
const ModelSharingTab = lazy(() =>
  import('./pages/catalog/model/ModelSharingTab').then((m) => ({
    default: m.ModelSharingTab,
  })),
);
const DataInsightsPage = lazy(() =>
  import('./pages/data-insights/DataInsightsPage').then((m) => ({ default: m.DataInsightsPage })),
);
const KnowledgeExtractorApp = lazy(() => import('./pages/knowledge-extractor/KnowledgeExtractorApp').then((m) => ({ default: m.KnowledgeExtractorApp })));
const DatasetSourcesPage = lazy(() =>
  import('./pages/catalog/DatasetSourcesPage').then((m) => ({ default: m.DatasetSourcesPage })),
);
const QualityIssuesPage = lazy(() =>
  import('./pages/catalog/QualityIssuesPage').then((m) => ({ default: m.QualityIssuesPage })),
);
const StoryDetailPage = lazy(() =>
  import('./pages/data-insights/StoryDetailPage').then((m) => ({
    default: m.StoryDetailPage,
  })),
);
const DatasetOverviewTab = lazy(() =>
  import('./pages/catalog/DatasetDetailPage').then((m) => ({ default: m.DatasetOverviewTab })),
);
const DatasetDataRoute = lazy(() =>
  import('./pages/catalog/FileDatasetData').then((m) => ({
    default: m.DatasetDataRoute,
  })),
);
const DatasetColumnsRoute = lazy(() =>
  import('./pages/catalog/FileDatasetData').then((m) => ({
    default: m.DatasetColumnsRoute,
  })),
);
const DatasetRelationshipsTab = lazy(() =>
  import('./pages/catalog/DatasetRelationshipsTab').then((m) => ({
    default: m.DatasetRelationshipsTab,
  })),
);
const DatasetQualityTab = lazy(() =>
  import('./pages/catalog/DatasetQualityTab').then((m) => ({
    default: m.DatasetQualityTab,
  })),
);
const DatasetVersionsTab = lazy(() =>
  import('./pages/catalog/DatasetVersionsTab').then((m) => ({
    default: m.DatasetVersionsTab,
  })),
);
const QualityRuleEditorPage = lazy(() =>
  import('./pages/catalog/QualityRuleEditorPage').then((m) => ({
    default: m.QualityRuleEditorPage,
  })),
);
const DatasetSharingTab = lazy(() =>
  import('./pages/catalog/DatasetDetailPage').then((m) => ({ default: m.DatasetSharingTab })),
);
const DatasetSettingsTab = lazy(() =>
  import('./pages/catalog/DatasetSettingsTab').then((m) => ({ default: m.DatasetSettingsTab })),
);
const KnowledgeMap = lazy(() => import('./pages/knowledge-map/KnowledgeMap').then((m) => ({ default: m.KnowledgeMap })));
const ProjectList = lazy(() => import('./pages/agents/ProjectList').then((m) => ({ default: m.ProjectList })));
const ProjectWorkspace = lazy(() => import('./pages/agents/ProjectWorkspace').then((m) => ({ default: m.ProjectWorkspace })));
const SessionReviewPage = lazy(() => import('./pages/agents/SessionReviewPage').then((m) => ({ default: m.SessionReviewPage })));
const ProjectSettings = lazy(() => import('./pages/agents/ProjectSettings').then((m) => ({ default: m.ProjectSettings })));
const AgentSkillsPage = lazy(() => import('./pages/agents/AgentSkillsPage').then((m) => ({ default: m.AgentSkillsPage })));
const AgentSkillSettings = lazy(() =>
  import('./pages/agents/AgentSkillSettings').then((m) => ({ default: m.AgentSkillSettings })),
);
function WikiSpacePagesGate() {
  const { id } = useParams();
  return <WikiWorkspace key={id ?? ''} />;
}

function WikiSpaceRootToGraph() {
  const { id } = useParams();
  return <Navigate to={`/wikis/${id ?? ''}/pages/graph`} replace />;
}

/**
 * `?saved=<id>` on a type address named two subjects at once. Redirected **before the page mounts**, so the old URL never
 * paints; the rest of the query carries through, so a link that also carries conditions keeps them.
 */
function SavedOrTypeExploration() {
  const [params] = useSearchParams();
  const savedId = params.get('saved');
  if (!savedId) return <ObjectExplorationPage />;
  const rest = new URLSearchParams(params);
  rest.delete('saved');
  const query = rest.toString();
  return (
    <Navigate
      to={`${savedExplorationPath(savedId)}${query ? `?${query}` : ''}`}
      replace
    />
  );
}

function App() {
  return (
    <BrowserRouter>
      <Toaster position="top-right" richColors closeButton />
      <AuthProvider>
      <SystemPublicProvider>
      <FeatureTogglesProvider>
      <DocumentChannelsProvider>
      <ArticleChannelsProvider>
      <MediaChannelsProvider>
      <ErrorBoundary>
      <Suspense fallback={<AppLoadingFallback />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/" element={<MainLayout />}>
          <Route index element={<Home />} />
          <Route path="knowledge-map" element={<FeatureGate feature="knowledge_map"><KnowledgeMap /></FeatureGate>} />
          <Route path="search" element={<GlobalSearch />} />
          <Route path="documents" element={<DocumentsSectionLayout />}>
            <Route index element={<DocumentsIndex />} />
            <Route path="channels/:channelId/settings" element={<DocumentChannelSettings />} />
            <Route path="channels/:channelId" element={<DocumentChannel />} />
            <Route path="channels" element={<DocumentChannels />} />
            <Route path="view/:id" element={<DocumentDetail />} />
          </Route>
          <Route path="articles" element={<ArticlesSectionLayout />}>
            <Route index element={<ArticlesIndex />} />
            <Route path="channels/:channelId/settings" element={<ArticleChannelSettings />} />
            <Route path="channels/:channelId" element={<ArticleChannel />} />
            <Route path="channels" element={<ArticleChannels />} />
            <Route path="view/:id" element={<ArticleDetail />} />
          </Route>
          <Route path="media" element={<FeatureGate feature="media"><MediaSectionLayout /></FeatureGate>}>
            <Route index element={<MediaIndex />} />
            <Route path="channels/:channelId/settings" element={<MediaChannelSettings />} />
            <Route path="channels/:channelId/generate" element={<MediaGenerate />} />
            <Route path="channels/:channelId" element={<MediaChannel />} />
            <Route path="channels" element={<MediaChannels />} />
            <Route path="view/:id" element={<MediaDetail />} />
          </Route>
          <Route path="knowledge-bases" element={<KnowledgeBaseList />} />
          {WORKFORCE_ROUTES}
          <Route path="agents" element={<FeatureGate feature="agents"><ProjectList /></FeatureGate>} />
          <Route path="agents/skills/:skillId/settings" element={<FeatureGate feature="agents"><AgentSkillSettings /></FeatureGate>} />
          <Route path="agents/skills" element={<FeatureGate feature="agents"><AgentSkillsPage /></FeatureGate>} />
          <Route path="projects/:projectId/settings" element={<FeatureGate feature="agents"><ProjectSettings /></FeatureGate>} />
          <Route path="projects/:projectId/sessions/:sessionId/review" element={<FeatureGate feature="agents"><SessionReviewPage /></FeatureGate>} />
          <Route path="projects/:projectId/sessions/:sessionId" element={<FeatureGate feature="agents"><ProjectWorkspace /></FeatureGate>} />
          <Route path="projects/:projectId" element={<FeatureGate feature="agents"><ProjectWorkspace /></FeatureGate>} />
          <Route path="agents/:projectId/settings" element={<AgentProjectSettingsRedirect />} />
          <Route path="agents/:projectId" element={<AgentProjectWorkspaceRedirect />} />
          <Route path="wikis" element={<WikiSpaceList />} />
          <Route path="wikis/:id/pages/graph" element={<WikiSpacePagesGate />} />
          <Route path="wikis/:id/pages/:pageId" element={<WikiSpacePagesGate />} />
          <Route path="wikis/:id/settings" element={<WikiSpaceSettings />} />
          <Route path="wikis/:id" element={<WikiSpaceRootToGraph />} />
          <Route path="glossaries" element={<GlossaryList />} />
          <Route path="glossaries/:id/settings" element={<GlossarySettings />} />
          <Route path="glossaries/:id" element={<GlossaryDetail />} />
          <Route path="connectors" element={<FeatureGate feature="connectors"><Outlet /></FeatureGate>}>
            <Route index element={<ConnectorsPage />} />
            <Route path=":id" element={<ConnectorDetailPage />} />
          </Route>
          <Route path="profile" element={<Profile />} />
          <Route path="settings" element={<UserSettings />} />
          <Route path="pipelines" element={<Pipelines />} />
          <Route path="job-runs/schedules" element={<SchedulesPage />} />
          <Route path="job-runs" element={<JobRuns />} />
          <Route path="job-runs/:jobId" element={<JobDetail />} />
          <Route path="jobs" element={<Navigate to="/job-runs" replace />} />
          <Route path="jobs/:jobId" element={<LegacyJobRunRedirect />} />
          <Route path="models" element={<Models />} />
          <Route path="models/:modelId" element={<ModelDetail />} />
          <Route path="data-model" element={<DataModelPage />} />
          <Route path="data-metrics" element={<MetricsListPage />} />
          {/* app-layout-exception: entity detail needs the pane (gutter + scroll + full height) */}
          <Route element={<PagePaneLayout />}>
            {/* app-layout-exception: entity detail needs the pane (shell + one route per section) */}
            {/* Sections are `/knowledge-bases/:id/<section>`; the shell names them (`TAB_PATHS`) and
                sends an unknown one back to the documents list. */}
            <Route path="knowledge-bases/:id" element={<KnowledgeBaseDetail />}>
              <Route index element={<KbSection />} />
              <Route path=":section" element={<KbSection />} />
            </Route>
            <Route path="data-model/:modelId" element={<SemanticModelDetailPage />}>
              <Route index element={<ModelMetricsSection />} />
              <Route path="datasets" element={<ModelDatasetsSection />} />
              <Route path="relationships" element={<ModelRelationshipsSection />} />
              <Route path="playground" element={<ModelPlaygroundSection />} />
              <Route path="resources" element={<ModelDataResourcesSection />} />
              <Route path="resources/:resourceId" element={<ModelDataResourceDetail />} />
              <Route path="sharing" element={<ModelSharingTab />} />
              <Route path="settings" element={<ModelSettingsTab />} />
            </Route>
            {WORKFORCE_DETAIL_ROUTE}
            <Route path="data-rules/new" element={<RuleNewPage />} />
            <Route path="data-rules/:ruleId" element={<RuleDetailPage />}>
              <Route index element={<RuleOverviewTab />} />
              <Route path="events" element={<RuleEventsTab />} />
              <Route path="settings" element={<RuleSettingsTab />} />
            </Route>
            <Route path="datasets/:id" element={<DatasetManagerDetailPage />}>
              <Route index element={<DatasetOverviewTab />} />
              <Route path="data" element={<DatasetDataRoute />} />
              <Route path="columns" element={<DatasetColumnsRoute />} />
              <Route path="relationships" element={<DatasetRelationshipsTab />} />
              <Route path="quality" element={<DatasetQualityTab />} />
              <Route path="versions" element={<DatasetVersionsTab />} />
              <Route path="quality/new" element={<QualityRuleEditorPage />} />
              <Route path="quality/:ruleId" element={<QualityRuleEditorPage />} />
              <Route path="settings" element={<DatasetSettingsTab />} />
              <Route path="sharing" element={<DatasetSharingTab />} />
            </Route>
            {/* app-layout-exception: entity detail needs the pane (gutter + scroll + full height) */}
            <Route path="data-insights/:id" element={<StoryDetailPage />} />
            <Route
              path="evaluations/:id"
              element={<FeatureGate feature="evaluations"><EvaluationDatasetDetailPage /></FeatureGate>}
            >
              <Route index element={<EvaluationOverviewTab />} />
              <Route path="items" element={<EvaluationItemsTab />} />
              <Route path="runs" element={<EvaluationRunsTab />} />
              <Route path="runs/:runId" element={<EvaluationRunDetailPage />} />
              <Route path="settings" element={<EvaluationDatasetSettings />} />
              <Route path="sharing" element={<EvaluationSharingTab />} />
            </Route>
            <Route path="domain-services/contexts/:contextId" element={<DomainContextDetailPage />}>
              <Route index element={<DomainContextOverviewTab />} />
              <Route path="settings" element={<DomainContextSettingsTab />} />
              <Route path="objects" element={<DomainContextObjectsTab />} />
              <Route path="model" element={<Navigate to="../objects" relative="path" replace />} />
              <Route path="services" element={<DomainContextServicesTab />} />
              <Route path="relations" element={<DomainContextRelationsTab />} />
              <Route path="consumers" element={<DomainContextConsumersTab />} />
            </Route>
          </Route>
          <Route path="data-insights" element={<DataInsightsPage />} />
          <Route path="knowledge-extractor/*" element={<KnowledgeExtractorApp />} />
          <Route path="evaluations" element={<FeatureGate feature="evaluations"><EvaluationDatasetList /></FeatureGate>} />
          <Route path="data-rules" element={<RulesPage />} />
          <Route path="datasets/sources" element={<DatasetSourcesPage />} />
          <Route path="datasets/quality-issues" element={<QualityIssuesPage />} />
          <Route path="datasets" element={<DatasetsListPage />} />
          <Route path="ontology-manager" element={<Outlet />}>
            <Route index element={<OntologyList />} />
            <Route path="datasets/*" element={<LegacyOntologyDatasetRedirect />} />
            <Route path="object-types" element={<ObjectTypesPage />} />
            <Route path="object-types/:typeId/settings" element={<ObjectTypeSettingsRedirect />} />
            <Route path="object-types/:typeId" element={<ObjectTypeManagerDetailPage />}>
              <Route index element={<ObjectTypeOverviewTab />} />
              <Route path="properties" element={<ObjectTypePropertiesTab />} />
              <Route path="instances" element={<ObjectTypeInstancesTab />} />
              <Route path="datasources" element={<ObjectTypeDatasourcesTab />} />
              <Route path="sharing" element={<ObjectTypeSharingTab />} />
            </Route>
            <Route path="link-types" element={<LinkTypesPage />} />
            <Route path="link-types/:linkTypeId/settings" element={<LinkTypeSettingsRedirect />} />
            <Route path="link-types/:linkTypeId" element={<LinkTypeManagerDetailPage />}>
              <Route index element={<LinkTypeOverviewTab />} />
              <Route path="instances" element={<LinkTypeInstancesTab />} />
              <Route path="datasources" element={<LinkTypeDatasourcesTab />} />
              <Route path="sharing" element={<LinkTypeSharingTab />} />
            </Route>
            <Route path="functions" element={<FunctionsListPage />} />
            <Route path="functions/:functionId" element={<FunctionDetailPage />}>
              <Route index element={<FunctionOverviewTab />} />
              <Route path="observability" element={<FunctionObservabilityTab />} />
            </Route>
            <Route path="groups" element={<GroupsListPage />} />

            <Route path="groups/:groupId" element={<GroupDetailPage />}>
              <Route index element={<GroupOverviewTab />} />
              <Route path="related" element={<GroupRelatedTab />} />
            </Route>
            <Route path="action-types" element={<ActionsListPage />} />
            <Route path="action-types/:actionTypeId" element={<ActionDetailPage />}>
              <Route index element={<ActionOverviewTab />} />
              <Route path="rules" element={<ActionRulesTab />} />
              <Route path="webhook" element={<ActionWebhookTab />} />
              <Route path="log" element={<ActionLogTab />} />
              <Route path="logs" element={<Navigate to="../log" relative="path" replace />} />
            </Route>
            <Route path="actions" element={<Navigate to="/ontology-manager/action-types" replace />} />
            <Route path="actions/:actionId/*" element={<LegacyOntologyActionsRedirect />} />
          </Route>
          <Route path="ontology-rules" element={<Outlet />}>
            <Route index element={<OntologyRulesPage />} />
            <Route path=":ruleId" element={<OntologyRuleDetailPage />}>
              <Route index element={<OntologyRuleOverviewTab />} />
              <Route path="results" element={<OntologyRuleResultsTab />} />
            </Route>
          </Route>
          <Route path="object-explorer" element={<Outlet />}>
            {/* The explorer's home is the list of explorations; browsing a type's rows lives in the manager. */}
            <Route index element={<Navigate to="/object-explorer/explorations" replace />} />
            <Route path="explorations" element={<ObjectsList />} />
            <Route path="objects" element={<Navigate to="/object-explorer/explorations" replace />} />
            <Route path="objects/:typeId" element={<LegacyExplorerObjectRedirect />} />
            {/* A saved exploration is its own subject: the row says which type it belongs to. */}
            <Route path="explorations/saved/:savedId" element={<ObjectExplorationPage />} />
            <Route path="explorations/:typeId" element={<SavedOrTypeExploration />} />
            <Route path="links" element={<Navigate to="/ontology-manager/link-types" replace />} />
            <Route
              path="links/:typeId"
              element={<LegacyExplorerLinkRedirect />}
            />
            <Route path="explore" element={<ObjectGraphBrowser />} />
          </Route>
          <Route path="ontology-manager/external-services" element={<Navigate to="/domain-services" replace />} />
          <Route path="function-editor/external-services" element={<Navigate to="/domain-services" replace />} />
          <Route path="external-services" element={<Navigate to="/domain-services" replace />} />
          <Route path="domain-services" element={<DomainServicesPage />} />
          <Route path="function-editor" element={<Outlet />}>
            <Route index element={<FunctionEditorListPage />} />
            <Route path="logic" element={<FunctionEditorListPage />} />
            <Route path="new" element={<FunctionEditorWorkspacePage />} />
            <Route path="external-services" element={<Navigate to="/domain-services" replace />} />
            <Route path=":functionId" element={<FunctionEditorWorkspacePage />} />
          </Route>
          <Route path="app-builder" element={<Navigate to="/chamber" replace />} />
          <Route path="app-builder/:appId/settings" element={<LegacyChamberSettingsRedirect />} />
          <Route path="app-builder/*" element={<Navigate to="/chamber" replace />} />
          <Route path="apps" element={<LegacyAppsRedirect />} />
          <Route path="apps/*" element={<LegacyAppsRedirect />} />
          <Route path="chamber" element={<Outlet />}>
            <Route index element={<ChamberGalleryPage />} />
            <Route path="new" element={<ChamberRegisterPage />} />
            <Route path=":appId/settings" element={<ChamberSettingsPage />} />
            <Route path=":appId" element={<ChamberRunPage />} />
          </Route>
          <Route path="ontology/*" element={<LegacyOntologyRedirect />} />
          <Route path="objects/*" element={<LegacyObjectsRedirect />} />
          <Route path="links/*" element={<LegacyLinksRedirect />} />
          <Route path="console/datasets" element={<Navigate to="/datasets" replace />} />
          <Route path="console/datasets/:id" element={<LegacyConsoleDatasetRedirect />} />
          <Route path="console/object-types" element={<Navigate to="/ontology-manager/object-types" replace />} />
          <Route path="console/link-types" element={<Navigate to="/ontology-manager/link-types" replace />} />
          <Route path="console/connectors" element={<Navigate to="/connectors" replace />} />
          <Route path="console" element={<ConsoleLayout />}>
            <Route index element={<ConsoleOverview />} />
            <Route path="health" element={<ConsoleHealth />} />
            <Route path="permission-management" element={<ConsolePermissionManagement />} />
            <Route path="data-security/issues" element={<ConsoleDataSecurityIssues />} />
            <Route
              path="data-security/overview"
              element={<Navigate to="/console/data-security/issues" replace />}
            />
            <Route path="data-security/groups" element={<ConsoleAccessGroups />} />
            <Route path="data-security/groups/:groupId" element={<ConsoleAccessGroups />} />
            <Route
              path="data-security/groups/:groupId/members"
              element={<GroupMembersLegacyRedirect />}
            />
            <Route
              path="data-security/groups/:groupId/access"
              element={<GroupMembersLegacyRedirect />}
            />
            <Route path="data-sources" element={<ConsoleDataSources />} />
            <Route path="kubernetes" element={<ConsoleKubernetes />} />
            <Route path="kubernetes/:clusterId" element={<ConsoleKubernetesDetail />} />
            <Route path="settings" element={<ConsoleSettings />} />
            <Route path="users" element={<ConsoleUsers />} />

            <Route path="feature-toggles" element={<ConsoleFeatureToggles />} />
            <Route path="storage" element={<ConsoleStorage />} />
          </Route>
          <Route path="audit-log" element={<AuditLogPage />} />
        </Route>
      </Routes>
      </Suspense>
      </ErrorBoundary>
      </MediaChannelsProvider>
      </ArticleChannelsProvider>
      </DocumentChannelsProvider>
      </FeatureTogglesProvider>
      </SystemPublicProvider>
      </AuthProvider>
      <BuildStamp />
    </BrowserRouter>
  );
}

export default App;
