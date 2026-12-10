import { Navigate } from 'react-router-dom';
import { useFeatureToggles } from '../contexts/FeatureTogglesContext';
import type { FeatureToggleKey } from '../data/featureTogglesApi';

type FeatureId = FeatureToggleKey;

export function FeatureGate({
  feature,
  children,
}: {
  feature: FeatureId;
  children: React.ReactNode;
}) {
  const { toggles, ready } = useFeatureToggles();
  /* Not yet known is not "off": redirecting on the placeholder set turned every refresh or deep link on a gated page
     into a bounce home. Render nothing for the moment it takes to ask. */
  if (!ready) return null;
  if (!toggles[feature]) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
