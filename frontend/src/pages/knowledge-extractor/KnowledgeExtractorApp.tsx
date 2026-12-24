import { Route, Routes } from 'react-router-dom';
import { KnowledgeExtractorPage } from './KnowledgeExtractorPage';
import { ProfileEditorPage } from './ProfileEditorPage';
import { ProfileDetailPage } from './ProfileDetailPage';
import { RunReviewPage } from './RunReviewPage';

export function KnowledgeExtractorApp() {
  return (
    <Routes>
      <Route index element={<KnowledgeExtractorPage />} />
      <Route path="profiles/new" element={<ProfileEditorPage />} />
      <Route path="profiles/:profileId" element={<ProfileDetailPage />} />
      <Route path="runs/:runId" element={<RunReviewPage />} />
    </Routes>
  );
}
