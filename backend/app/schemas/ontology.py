"""Pydantic schemas for ontology (object types, link types, instances)."""
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

# Keep in sync with app.services.catalog.property_types.ONTOLOGY_PROPERTY_TYPES
OntologyPropertyType = Literal["string", "number", "boolean", "date", "datetime", "uuid"]


# --- Property definition (for object type schema) ---

class PropertyDef(BaseModel):
    name: str
    type: OntologyPropertyType = "string"
    required: bool = False


# --- Object Type ---

class ObjectTypeCreate(BaseModel):
    name: str
    #: The properties that identify an object (1..n). One for a natural key, several for a
    #: table that is unique on the tuple.
    key_properties: list[str] = []
    # Frozen identifier code/Cypher use. Generated from `name` when it has ASCII parts;
    # required explicitly for a name without them (e.g. 中文).
    api_name: str | None = None
    description: str | None = None
    dataset_id: str | None = None
    is_master_data: bool = False
    display_property: str | None = None
    #: Extra properties the keyword search looks in; the display property and the key are always searched.
    search_properties: list[str] = []
    #: Not listed in the explorer (home page, groups, search results). Direct links still open it.
    is_hidden: bool = False
    properties: list[PropertyDef] = []


class ObjectTypeUpdate(BaseModel):
    name: str | None = None
    key_properties: list[str] | None = None
    # Only claimable while unset (rows that predate the column); renaming is refused.
    api_name: str | None = None
    description: str | None = None
    dataset_id: str | None = None
    is_master_data: bool | None = None
    display_property: str | None = None
    search_properties: list[str] | None = None
    is_hidden: bool | None = None
    properties: list[PropertyDef] | None = None


class ObjectTypeResponse(BaseModel):
    id: str
    name: str
    api_name: str | None = None  # frozen identifier for Function code and Cypher; NULL on legacy rows
    neo4j_label: str | None = None  # stable graph identity; unchanged when `name` is renamed
    description: str | None = None
    dataset_id: str | None = None
    dataset_name: str | None = None
    key_properties: list[str] = []
    is_master_data: bool = False
    display_property: str | None = None
    #: Which extra properties the keyword search looks in (beyond the display property and the key).
    search_properties: list[str] = []
    #: Curated out of the explorer's lists. Not an access rule: a hidden type is still readable and linkable.
    is_hidden: bool = False
    properties: list[dict] = []  # e.g. [{"name": "icd_code", "type": "string", "required": False}]
    instance_count: int = 0
    created_at: datetime
    updated_at: datetime
    #: When the graph mirror was last written; None means never indexed.
    last_indexed_at: datetime | None = None

    model_config = {"from_attributes": True}


class ObjectTypeListResponse(BaseModel):
    items: list[ObjectTypeResponse]
    total: int


# --- Object Instance ---

class ObjectInstanceCreate(BaseModel):
    data: dict = {}  # property values keyed by property name


class ObjectInstanceUpdate(BaseModel):
    data: dict | None = None


class ObjectInstanceResponse(BaseModel):
    id: str
    object_type_id: str
    data: dict = {}
    created_at: datetime | None = None  # None when from dataset
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class LinkedObjectResponse(BaseModel):
    """One object on the other side of a link, as an Object View shows it: an id, the name it reads as, its keys."""

    id: str
    label: str
    data: dict = {}


class ObjectLinkGroupResponse(BaseModel):
    link_type_id: str
    api_name: str
    name: str
    direction: str
    target_type_id: str
    target_type_name: str
    objects: list[LinkedObjectResponse]
    #: Total neighbours in this group (not just this page) — what a Search Around menu shows next to the relation.
    count: int = 0
    has_more: bool = False


class ObjectPathNode(BaseModel):
    id: str
    type_id: str | None = None
    type_name: str
    label: str = ""


class ObjectPathLink(BaseModel):
    """One step of the chain: the relationship between the previous node and the next."""

    link_type_id: str | None = None
    name: str
    #: True when the relationship runs from the previous node to the next (the walk is undirected).
    forward: bool = True


class ObjectPathResponse(BaseModel):
    found: bool
    nodes: list[ObjectPathNode] = []
    links: list[ObjectPathLink] = []


class ObjectRef(BaseModel):
    type_id: str
    object_id: str


class ObjectLinksBetweenRequest(BaseModel):
    objects: list[ObjectRef]


class ObjectLinkBetweenEdge(BaseModel):
    link_type_id: str
    name: str
    source: ObjectRef
    target: ObjectRef


class ObjectLinksBetweenResponse(BaseModel):
    edges: list[ObjectLinkBetweenEdge] = []


class ObjectWalkStep(BaseModel):
    link_type_id: str
    direction: str = "out"
    filters: list[str] = []
    #: Intersection objects: the step may only land on these (api ids of the step's target type).
    object_ids: list[str] = []


class ObjectWalkRequest(BaseModel):
    steps: list[ObjectWalkStep]


class ObjectWalkNode(BaseModel):
    type_id: str
    object_id: str
    label: str = ""
    data: dict = {}


class ObjectWalkEdge(BaseModel):
    link_type_id: str
    name: str
    source: ObjectRef
    target: ObjectRef


class ObjectWalkResponse(BaseModel):
    counts: list[int] = []
    nodes: list[ObjectWalkNode] = []
    edges: list[ObjectWalkEdge] = []


class ObjectActionLogEntry(BaseModel):
    id: str
    action_type_id: str
    action_name: str
    status: str
    caller_user_id: str | None = None
    error: str | None = None
    created_at: datetime


class ObjectActionLogResponse(BaseModel):
    items: list[ObjectActionLogEntry] = []


class UndeclaredPropertiesResponse(BaseModel):
    """What the graph holds versus what the type declares."""

    declared: list[str] = []
    in_graph: list[str] = []
    #: In the graph, not declared — a chart cannot use them.
    missing: list[str] = []


class ObjectSearchRequest(BaseModel):
    """One query over the whole ontology: `q` in the documented search syntax."""

    q: str
    #: Narrows the search; empty means every type the caller may read.
    type_ids: list[str] = Field(default_factory=list)
    per_type: int | None = None


class ObjectSearchHit(BaseModel):
    id: str
    label: str
    #: The field the query hit, so the sample can say why it is here (`name`, `city`, …).
    matched: str | None = None


class ObjectSearchTypeResult(BaseModel):
    object_type_id: str
    name: str
    api_name: str | None = None
    #: Matches of this type, capped — past the cap the number only means "more than that".
    total: int
    #: True when `total` is the ceiling rather than the count: the UI must not say "all 1000".
    capped: bool = False
    sample: list[ObjectSearchHit] = []


class ObjectSearchResponse(BaseModel):
    items: list[ObjectSearchTypeResult] = []


class ObjectLinksResponse(BaseModel):
    items: list[ObjectLinkGroupResponse] = []


class ObjectInstanceListResponse(BaseModel):
    items: list[ObjectInstanceResponse]
    total: int
    # False when the type has rows to index but the graph shows none (never indexed / stale).
    # None when no verdict was made (a filtered page, or a non-empty result).
    indexed: bool | None = None


# --- Link Type ---

CARDINALITY_CHOICES = ("one-to-one", "one-to-many", "many-to-one", "many-to-many")


class LinkTypeCreate(BaseModel):
    name: str
    # See ObjectTypeCreate.api_name.
    api_name: str | None = None
    description: str | None = None
    source_object_type_id: str
    target_object_type_id: str
    cardinality: str = "one-to-many"
    #: The relation composes with itself (see `LinkType.is_transitive`).
    is_transitive: bool = False
    dataset_id: str | None = None
    source_key_property: str | None = None  # Property in source object type for FK
    target_key_property: str | None = None  # Property in target object type for FK
    source_dataset_column: str | None = None  # Column in junction table for source FK
    target_dataset_column: str | None = None  # Column in junction table for target FK


class LinkTypeUpdate(BaseModel):
    name: str | None = None
    is_transitive: bool | None = None
    # Only claimable while unset; renaming is refused.
    api_name: str | None = None
    description: str | None = None
    source_object_type_id: str | None = None
    target_object_type_id: str | None = None
    cardinality: str | None = None
    dataset_id: str | None = None
    source_key_property: str | None = None
    target_key_property: str | None = None
    source_dataset_column: str | None = None
    target_dataset_column: str | None = None


class LinkTypeResponse(BaseModel):
    id: str
    name: str
    api_name: str | None = None  # frozen identifier for Function code and Cypher
    neo4j_rel_type: str | None = None  # stable graph identity; unchanged when `name` is renamed
    description: str | None = None
    source_object_type_id: str
    target_object_type_id: str
    source_object_type_name: str | None = None
    target_object_type_name: str | None = None
    cardinality: str = "one-to-many"
    #: The relation composes with itself; a reader may walk more than one hop.
    is_transitive: bool = False
    dataset_id: str | None = None
    dataset_name: str | None = None
    source_key_property: str | None = None
    target_key_property: str | None = None
    source_dataset_column: str | None = None
    target_dataset_column: str | None = None
    link_count: int = 0
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class LinkTypeListResponse(BaseModel):
    items: list[LinkTypeResponse]
    total: int


# --- Link Instance ---

class LinkInstanceCreate(BaseModel):
    source_object_id: str
    target_object_id: str


class LinkInstanceResponse(BaseModel):
    id: str
    link_type_id: str
    source_object_id: str = ""  # Empty when from dataset junction table
    target_object_id: str = ""  # Empty when from dataset junction table
    source_key_value: str | None = None  # FK value when from dataset
    target_key_value: str | None = None  # FK value when from dataset
    source_data: dict | None = None  # for display
    target_data: dict | None = None
    created_at: datetime | None = None  # None when from dataset
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class LinkInstanceListResponse(BaseModel):
    items: list[LinkInstanceResponse]
    total: int
    # False when the link type has source rows to index but the graph shows no edges.
    indexed: bool | None = None
