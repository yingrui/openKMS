import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ListPage } from '../../styles/design-system';
import { ProfileEditorForm } from './ProfileEditor';
import './KnowledgeExtractor.scss';

export function ProfileEditorPage() {
  const { t } = useTranslation('knowledgeExtractor');
  const navigate = useNavigate();
  return (
    <ListPage
      back={
        <Link to="/knowledge-extractor" className="btn btn-secondary">
          <ArrowLeft size={14} aria-hidden />
          {t('backToList')}
        </Link>
      }
      title={t('createProfile')}
    >
      <ProfileEditorForm
        onSaved={(saved) => navigate(`/knowledge-extractor/profiles/${saved.id}`)}
      />
    </ListPage>
  );
}
