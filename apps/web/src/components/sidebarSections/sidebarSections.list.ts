import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
} from "../Sidebar.logic";
import type { ActiveSectionGroup } from "./sidebarSections.logic";

const CUSTOM_SECTION_PREFIX = "custom-section:";

export function customSectionMarker(sectionId: string): SidebarListMarker {
  return `${CUSTOM_SECTION_PREFIX}${sectionId}`;
}

export function parseCustomSectionMarker(marker: SidebarListMarker): string | null {
  return marker.startsWith(CUSTOM_SECTION_PREFIX)
    ? marker.slice(CUSTOM_SECTION_PREFIX.length)
    : null;
}

// The section a header row opens: its id, null for Chats, undefined for any
// other marker.
function headerSectionId(item: SidebarListItem | undefined): string | null | undefined {
  if (item?.kind !== "marker") return undefined;
  if (item.marker === "chats-header") return null;
  return parseCustomSectionMarker(item.marker) ?? undefined;
}

const isShelfHeader = (item: SidebarListItem) =>
  item.kind === "marker" &&
  (item.marker === "working-header" ||
    item.marker === "snoozed-header" ||
    item.marker === "settled-header");

export function buildActiveSectionItems(
  groups: readonly ActiveSectionGroup[],
  routeThreadKey: string | null,
  mode: "visible" | "full",
): SidebarListItem[] {
  const row = (key: string): SidebarListItem => ({ kind: "thread", key, section: "active" });
  // Chats always has its header, so it can collapse even with no custom sections.
  const items: SidebarListItem[] = [];
  for (const group of groups) {
    items.push({
      kind: "marker",
      marker: group.sectionId === null ? "chats-header" : customSectionMarker(group.sectionId),
    });
    const keys =
      mode === "full" || !group.collapsed
        ? group.threadKeys
        : group.threadKeys.filter((key) => key === routeThreadKey);
    items.push(...keys.map(row));
  }
  return items;
}

// Reuse the native outline heading, collapsed rows and group identities.
// A closed outer section can expose only the current chat.
export function withNativeRows(
  items: readonly SidebarListItem[],
  rows: readonly SidebarListItem[],
): SidebarListItem[] {
  const byKey = new Map<string, SidebarListItem[]>();
  let heading: SidebarListItem | undefined;
  for (const row of rows) {
    if (row.kind === "group") heading = row;
    if (row.kind !== "thread") continue;
    byKey.set(row.key, heading ? [heading, row] : [row]);
    heading = undefined;
  }
  return items.flatMap((item) =>
    item.kind === "thread" ? (byKey.get(item.key) ?? [item]) : [item],
  );
}

function sectionOwningSlot(items: readonly SidebarListItem[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = items[i]!;
    const sectionId = headerSectionId(item);
    if (sectionId !== undefined) return sectionId;
    if (item.kind === "marker" && item.marker === "pinned-divider") break;
  }
  // A slot above every header sits at the top of the first section shown.
  for (let i = index + 1; i < items.length; i += 1) {
    const item = items[i]!;
    const sectionId = headerSectionId(item);
    if (sectionId !== undefined) return sectionId;
    if (isShelfHeader(item)) break;
  }
  return null;
}

export function resolveDropSectionId(
  items: readonly SidebarListItem[],
  activeKey: string,
  overId: string,
): string | null | undefined {
  if (resolveSidebarDropTarget(items, activeKey, overId)?.section !== "active") return undefined;
  const overIndex = items.findIndex((item) => sidebarListItemId(item) === overId);
  // arrayMove would leave an upward drop just above the header, in the
  // previous section; a header always means "into this section".
  const overSectionId = headerSectionId(items[overIndex]);
  if (overSectionId !== undefined) return overSectionId;
  return sectionOwningSlot(items, overIndex);
}

// The active area as it would look after the drop, for the drag preview.
// Null when there are no section headers, so the upstream projection applies.
export function projectSectionedActiveArea(input: {
  readonly items: readonly SidebarListItem[];
  readonly activeKey: string;
  readonly overId: string;
  readonly projectedRows?: readonly SidebarListItem[];
  readonly targetSection: "pinned" | "active" | "settled";
  readonly order: readonly string[];
}): SidebarListItem[] | null {
  const { items, activeKey } = input;
  if (!items.some((item) => headerSectionId(item) !== undefined)) return null;
  if (input.projectedRows && items.some((item) => item.kind === "group")) {
    const destinations = new Map<string, string | null>();
    const headers: SidebarListItem[] = [];
    let current: string | null = null;
    const source = items.find((item) => sidebarListItemId(item) === activeKey);
    const destination = resolveDropSectionId(items, activeKey, input.overId);
    for (const item of items) {
      const header = headerSectionId(item);
      if (header !== undefined) {
        current = header;
        headers.push(item);
      }
      if (item.kind !== "marker") destinations.set(item.key, current);
    }
    const buckets = new Map<string | null, SidebarListItem[]>();
    for (const row of input.projectedRows) {
      if (row.kind === "marker") continue;
      const moving =
        row.key === activeKey || (source?.kind === "group" && row.group === source.group);
      const id =
        moving && destination !== undefined ? destination : (destinations.get(row.key) ?? null);
      const bucket = buckets.get(id) ?? [];
      bucket.push(row);
      buckets.set(id, bucket);
    }
    return headers.flatMap((header) => [
      header,
      ...(buckets.get(headerSectionId(header) ?? null) ?? []),
    ]);
  }
  const area: SidebarListItem[] = [];
  const start = items.findIndex(
    (item) => item.kind === "marker" && item.marker === "pinned-divider",
  );
  for (const item of items.slice(start + 1)) {
    if (isShelfHeader(item)) break;
    if (item.kind === "marker" ? item.marker === "active-placeholder" : item.key === activeKey) {
      continue;
    }
    area.push(item);
  }
  if (input.targetSection !== "active") return area;
  const sectionId = resolveDropSectionId(items, activeKey, input.overId) ?? null;
  const headerIndex = area.findIndex((item) => headerSectionId(item) === sectionId);
  const ranks = new Map(input.order.map((key, index) => [key, index]));
  const rankOf = (item: SidebarListItem) =>
    item.kind === "thread" ? (ranks.get(item.key) ?? Number.POSITIVE_INFINITY) : -1;
  const rank = ranks.get(activeKey) ?? Number.POSITIVE_INFINITY;
  let at = headerIndex + 1;
  while (at < area.length && area[at]!.kind === "thread" && rankOf(area[at]!) <= rank) at += 1;
  area.splice(at, 0, { kind: "thread", key: activeKey, section: "active" });
  return area;
}

// Keyboard traversal and jump hints walk this list, so it must follow the
// rendered section order. The active chats are one contiguous run in it.
export function orderSidebarThreadKeys(
  orderedKeys: readonly string[],
  activeKeys: readonly string[],
  visibleActiveKeys: readonly string[],
): readonly string[] {
  const activeKeySet = new Set(activeKeys);
  const first = orderedKeys.findIndex((key) => activeKeySet.has(key));
  if (first === -1) return orderedKeys;
  return [
    ...orderedKeys.slice(0, first),
    ...visibleActiveKeys,
    ...orderedKeys.slice(first + activeKeys.length),
  ];
}

const CUSTOM_SECTION_ID_PREFIX = sidebarMarkerId(customSectionMarker(""));
const CHATS_HEADER_ID = sidebarMarkerId("chats-header");

export function isSectionHeaderId(id: string): boolean {
  return id === CHATS_HEADER_ID || id.startsWith(CUSTOM_SECTION_ID_PREFIX);
}
