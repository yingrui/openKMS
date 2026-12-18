import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from './AuthContext';
import { apiHealth } from '../data/apiHealth';
import {
  fetchToggles,
  updateToggles,
  type FeatureToggles,
  type FeatureToggleKey,
} from '../data/featureTogglesApi';

export type { FeatureToggles, FeatureToggleKey } from '../data/featureTogglesApi';

const defaults: FeatureToggles = {
  evaluations: false,
  connectors: true,
  agents: true,
  media: false,
  knowledge_map: true,
  hasNeo4jDataSource: false,
};

interface FeatureTogglesContextValue {
  toggles: FeatureToggles;
  /**
   * Whether `toggles` is the deployment's answer rather than the placeholder set.
   *
   * The defaults disable `evaluations` and `media`. A gate that reads them before the fetch answers turns a deep link
   * or a refresh on those pages into a redirect home, which is why opening `/evaluations/...` directly used to land on
   * the home page even though the deployment has the feature on.
   */
  ready: boolean;
  setToggle: (key: FeatureToggleKey, enabled: boolean) => void;
  isEnabled: (key: FeatureToggleKey) => boolean;
}

const FeatureTogglesContext = createContext<FeatureTogglesContextValue | null>(null);

export function FeatureTogglesProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const [toggles, setToggles] = useState<FeatureToggles>(defaults);
  const [fetched, setFetched] = useState(false);
  /* Signed out — and done asking — there is nothing to wait for. Signed *out* is not the same as *not known yet*: while
     auth is still resolving `isAuthenticated` is false and the defaults would bounce every gated deep link home. */
  const ready = fetched || (!isAuthenticated && !isLoading);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let cancelled = false;
    fetchToggles()
      .then((data) => {
        if (cancelled) return;
        setToggles(data);
        setFetched(true);
      })
      .catch((e) => {
        if (cancelled) return;
        /* The service-down page (or the top strip) already says why; a toast would repeat it. */
        if (apiHealth().reachable) {
          toast.error(e instanceof Error ? e.message : 'Failed to load feature toggles');
        }
        /* The defaults stand in for an answer the deployment could not give; the gates must stop waiting either way. */
        setFetched(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading]);

  const setToggle = useCallback((key: FeatureToggleKey, enabled: boolean) => {
    setToggles((prev) => {
      const previous = prev;
      const next = { ...prev, [key]: enabled };
      updateToggles({ [key]: enabled })
        .then((data) => setToggles(data))
        .catch((e) => {
          setToggles(previous);
          toast.error(e instanceof Error ? e.message : 'Failed to update feature toggle');
        });
      return next;
    });
  }, []);

  const isEnabled = useCallback(
    (key: FeatureToggleKey) => Boolean(toggles[key]),
    [toggles],
  );

  return (
    <FeatureTogglesContext.Provider value={{ toggles, ready, setToggle, isEnabled }}>
      {children}
    </FeatureTogglesContext.Provider>
  );
}

export function useFeatureToggles() {
  const ctx = useContext(FeatureTogglesContext);
  if (!ctx) {
    return {
      toggles: defaults,
      ready: false,
      setToggle: () => {},
      isEnabled: () => true,
    };
  }
  return ctx;
}
