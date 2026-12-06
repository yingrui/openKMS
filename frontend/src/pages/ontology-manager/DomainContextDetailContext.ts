import { createContext, useContext } from "react";
import type {
  DomainContextObjectAssociationRef,
  DomainContextObjectRef,
  DomainContextRelationResponse,
  DomainContextResponse,
  DomainServiceResponse,
} from "../../data/externalServicesApi";

export type DomainContextDetailValue = {
  context: DomainContextResponse;
  contextId: string;
  services: DomainServiceResponse[];
  allContexts: DomainContextResponse[];
  relations: DomainContextRelationResponse[];
  domainObjects: DomainContextObjectRef[];
  associations: DomainContextObjectAssociationRef[];
  displayName: string;
  setDisplayName: (v: string) => void;
  description: string;
  setDescription: (v: string) => void;
  saving: boolean;
  onSave: () => Promise<void>;
  reload: () => Promise<void>;
  openCreateService: () => void;
  openEditService: (service: DomainServiceResponse) => void;
  onDeleteService: (service: DomainServiceResponse) => Promise<void>;
};

export const DomainContextDetailCtx =
  createContext<DomainContextDetailValue | null>(null);

export function useDomainContextDetail(): DomainContextDetailValue {
  const ctx = useContext(DomainContextDetailCtx);
  if (!ctx) {
    throw new Error("useDomainContextDetail requires DomainContextDetailPage");
  }
  return ctx;
}
