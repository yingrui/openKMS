import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FormField } from '../../styles/design-system';
import { fetchObjectTypes, fetchLinkTypes } from '../../data/ontologyApi';
import { fetchOntologyActionTypes } from '../../data/ontologyActionsApi';
import { fetchAllModels } from '../../data/modelsApi';
import { documentChannelTreeApi } from '../../data/channelsApi';
import { articleChannelTreeApi } from '../../data/articleChannelsApi';
import type { ChannelNode } from '../../data/channelUtils';
import {
  createExtractorProfile,
  updateExtractorProfile,
  type ExtractorProfile,
  type ExtractorSourceKind,
} from '../../data/knowledgeExtractorApi';
import { ActionMappingEditor, LinkMappingEditor, ObjectMappingEditor } from './MappingEditors';
import {
  parseMapping,
  toMappingPayload,
  type ExtractionMapping,
} from './mappingModel';

function flattenChannels(nodes: ChannelNode[]): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const walk = (list: ChannelNode[]) => {
    for (const node of list) {
      out.push({ id: node.id, name: node.name });
      walk(node.children ?? []);
    }
  };
  walk(nodes);
  return out;
}

export function ProfileEditorForm({
  profile,
  onSaved,
}: {
  profile?: ExtractorProfile;
  onSaved: (saved: ExtractorProfile) => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const [name, setName] = useState(profile?.name ?? '');
  const [description, setDescription] = useState(profile?.description ?? '');
  const [sourceKind, setSourceKind] = useState<ExtractorSourceKind>(
    profile?.source_kind ?? 'document_channel',
  );
  const [channelId, setChannelId] = useState(profile?.source_channel_id ?? '');
  const [modelId, setModelId] = useState(profile?.model_id ?? '');
  const [mapping, setMapping] = useState<ExtractionMapping>(() => parseMapping(profile?.mapping));

  const [docChannels, setDocChannels] = useState<{ id: string; name: string }[]>([]);
  const [articleChannels, setArticleChannels] = useState<{ id: string; name: string }[]>([]);
  const [objectTypes, setObjectTypes] = useState<Awaited<ReturnType<typeof fetchObjectTypes>>['items']>([]);
  const [linkTypes, setLinkTypes] = useState<Awaited<ReturnType<typeof fetchLinkTypes>>['items']>([]);
  const [actionTypes, setActionTypes] = useState<Awaited<ReturnType<typeof fetchOntologyActionTypes>>>([]);
  const [models, setModels] = useState<{ id: string; label: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const loadReference = useCallback(async () => {
    try {
      const [docTree, artTree, otRes, ltRes, actionsRes, modelsRes] = await Promise.all([
        documentChannelTreeApi.fetchAll(),
        articleChannelTreeApi.fetchAll(),
        fetchObjectTypes({ includeHidden: true }),
        fetchLinkTypes(),
        fetchOntologyActionTypes(),
        fetchAllModels({ api_kind: 'chat-completions' }),
      ]);
      setDocChannels(flattenChannels(docTree));
      setArticleChannels(flattenChannels(artTree));
      setObjectTypes(otRes.items);
      setLinkTypes(ltRes.items);
      setActionTypes(actionsRes);
      setModels(
        modelsRes.map((m) => ({
          id: m.id,
          label: m.name || m.model_name || m.id,
        })),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('saveFailed'));
    }
  }, [t]);

  useEffect(() => {
    void loadReference();
  }, [loadReference]);

  const channels = useMemo(
    () => (sourceKind === 'document_channel' ? docChannels : articleChannels),
    [sourceKind, docChannels, articleChannels],
  );

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error(t('requiredName'));
      return;
    }
    if (!channelId) {
      toast.error(t('requiredChannel'));
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim() || null,
        source_kind: sourceKind,
        source_channel_id: channelId,
        model_id: modelId || null,
        mapping: toMappingPayload(mapping),
      };
      const saved = profile
        ? await updateExtractorProfile(profile.id, body)
        : await createExtractorProfile(body);
      toast.success(t('saved'));
      onSaved(saved);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ke-profile-form">
      <FormField label={t('name')}>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </FormField>
      <FormField label={t('description')}>
        <input value={description} onChange={(e) => setDescription(e.target.value)} />
      </FormField>
      <FormField label={t('source')}>
        <div className="ke-inline-fields">
          <select
            className="ds-control"
            aria-label={t('source')}
            value={sourceKind}
            onChange={(e) => {
              setSourceKind(e.target.value as ExtractorSourceKind);
              setChannelId('');
            }}
          >
            <option value="document_channel">{t('sourceDocumentChannel')}</option>
            <option value="article_channel">{t('sourceArticleChannel')}</option>
          </select>
          <select
            className="ds-control"
            aria-label={t('channel')}
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
          >
            <option value="">{t('channelPlaceholder')}</option>
            {channels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
      </FormField>
      <FormField label={t('model')}>
        <select
          className="ds-control"
          aria-label={t('model')}
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
        >
          <option value="">{t('modelFollowChannel')}</option>
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </FormField>

      <section className="ke-form-section">
        <h2>{t('objectsSection')}</h2>
        <ObjectMappingEditor
          mappings={mapping.objects}
          objectTypes={objectTypes}
          onChange={(objects) => setMapping({ ...mapping, objects })}
        />
      </section>
      <section className="ke-form-section">
        <h2>{t('linksSection')}</h2>
        <LinkMappingEditor
          mappings={mapping.links}
          linkTypes={linkTypes}
          objectTypes={objectTypes}
          onChange={(links) => setMapping({ ...mapping, links })}
        />
      </section>
      <section className="ke-form-section">
        <h2>{t('actionsSection')}</h2>
        <ActionMappingEditor
          mappings={mapping.actions}
          actions={actionTypes}
          objectTypes={objectTypes}
          onChange={(actions) => setMapping({ ...mapping, actions })}
        />
      </section>

      <div className="ke-form-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? t('saving') : t('save')}
        </button>
      </div>
    </div>
  );
}
