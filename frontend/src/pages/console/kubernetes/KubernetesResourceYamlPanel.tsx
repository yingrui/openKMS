import { useEffect } from 'react';
import { useAsyncData } from '../../../hooks/useAsyncData';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  fetchClusterManifestYaml,
  type KubernetesManifestKind,
} from '../../../data/kubernetesClustersApi';
import { Loading } from "../../../styles/design-system";

type Props = {
  active: boolean;
  clusterId: string;
  namespace: string;
  kind: KubernetesManifestKind;
  name: string | null;
};

export function KubernetesResourceYamlPanel({
  active,
  clusterId,
  namespace,
  kind,
  name,
}: Props) {
  const { t } = useTranslation('console');
  const {
    data,
    loading,
    error: loadError,
  } = useAsyncData(
    () =>
      active && name
        ? fetchClusterManifestYaml(clusterId, kind, name, namespace)
        : Promise.resolve(null),
    [active, clusterId, kind, name, namespace],
  );
  /** Empty/false while loading or when nothing is fetched, as the previous state was. */
  const yaml = data?.yaml ?? '';
  const redacted = data?.redacted ?? false;

  useEffect(() => {
    if (loadError) {
      toast.error(
        loadError instanceof Error ? loadError.message : t('kubernetes.toastOperationFailed'),
      );
    }
  }, [loadError, t]);

  if (!active) return null;

  return (
    <div className="console-k8s-yaml">
      {redacted ? <p className="page-subtitle">{t('kubernetes.yamlRedactedHint')}</p> : null}
      {loading ? (
        <Loading label={t('kubernetes.loading')} inline />
      ) : (
        <pre className="ds-control--mono console-k8s-yaml__pre">{yaml || t('kubernetes.dash')}</pre>
      )}
    </div>
  );
}

type Tab = 'overview' | 'yaml';

type TabsProps = {
  tab: Tab;
  onTabChange: (tab: Tab) => void;
};

export function KubernetesDetailTabs({ tab, onTabChange }: TabsProps) {
  const { t } = useTranslation('console');
  return (
    <div className="console-k8s-detail-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'overview'}
        className={
          tab === 'overview'
            ? 'console-k8s-detail-tabs__btn is-active'
            : 'console-k8s-detail-tabs__btn'
        }
        onClick={() => onTabChange('overview')}
      >
        {t('kubernetes.detailTabOverview')}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tab === 'yaml'}
        className={
          tab === 'yaml'
            ? 'console-k8s-detail-tabs__btn is-active'
            : 'console-k8s-detail-tabs__btn'
        }
        onClick={() => onTabChange('yaml')}
      >
        {t('kubernetes.detailTabYaml')}
      </button>
    </div>
  );
}

export type { Tab as KubernetesDetailTab };
