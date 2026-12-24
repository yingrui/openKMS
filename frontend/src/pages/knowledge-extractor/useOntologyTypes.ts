import { useEffect, useState } from 'react';
import {
  fetchObjectTypes,
  fetchLinkTypes,
  type LinkTypeResponse,
  type ObjectTypeResponse,
} from '../../data/ontologyApi';
import {
  fetchOntologyActionTypes,
  type OntologyActionTypeResponse,
} from '../../data/ontologyActionsApi';

/** The ontology declarations (object/link/action types) the extractor pages read for names and schemas. */
export function useOntologyTypes() {
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeResponse[]>([]);
  const [actionTypes, setActionTypes] = useState<OntologyActionTypeResponse[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const [ot, lt, at] = await Promise.all([
          fetchObjectTypes({ includeHidden: true }),
          fetchLinkTypes(),
          fetchOntologyActionTypes(),
        ]);
        setObjectTypes(ot.items);
        setLinkTypes(lt.items);
        setActionTypes(at);
      } catch {
        /* names fall back to ids */
      }
    })();
  }, []);

  return { objectTypes, linkTypes, actionTypes };
}
