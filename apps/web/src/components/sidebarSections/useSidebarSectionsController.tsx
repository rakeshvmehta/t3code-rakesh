import * as Schema from "effect/Schema";
import { useState, type ReactNode } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";

import {
  resolveSidebarDropTarget,
  type SidebarListItem,
  type SidebarListMarker,
} from "../Sidebar.logic";
import { SidebarCustomSectionHeader } from "./SidebarSectionHeader";
import {
  buildActiveSectionItems,
  withNativeRows,
  orderSidebarThreadKeys,
  parseCustomSectionMarker,
  resolveDropSectionId,
} from "./sidebarSections.list";
import { groupActiveThreadKeys, placeThread, sectionIdForThread } from "./sidebarSections.logic";
import { useSidebarSections } from "./useSidebarSections";

const NEW_SECTION_NAME = "New section";
const PINNED_COLLAPSED_STORAGE_KEY = "t3code:rakesh:sidebar-pinned-collapsed:v1";
type SidebarDropTarget = NonNullable<ReturnType<typeof resolveSidebarDropTarget>>;

// Everything Sidebar.tsx needs for custom sections, so its own edits stay a
// handful of call sites. With no custom sections every output matches upstream.
export function useSidebarSectionsController(input: {
  readonly groupByThread: ReadonlyMap<string, string>;
  readonly activeKeys: readonly string[];
  readonly routeThreadKey: string | null;
}) {
  const { activeKeys, routeThreadKey } = input;
  const sections = useSidebarSections(activeKeys);
  const { state } = sections;
  const [editing, setEditing] = useState<{ id: string; isNew: boolean } | null>(null);
  // undefined: the pointer is not over the active area.
  const [dropTargetSectionId, setDropTargetSectionId] = useState<string | null | undefined>();
  const hasCustomSections = state.sections.length > 0;
  const [pinnedCollapsed, setPinnedCollapsed] = useLocalStorage(
    PINNED_COLLAPSED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const groups = groupActiveThreadKeys(state, activeKeys, input.groupByThread);
  const visibleActiveItems = buildActiveSectionItems(groups, routeThreadKey, "visible");

  const resolveChange = (
    fullItems: readonly SidebarListItem[],
    activeKey: string,
    overId: string,
  ) => {
    const sectionId = resolveDropSectionId(fullItems, activeKey, overId);
    const target = resolveSidebarDropTarget(fullItems, activeKey, overId);
    if (sectionId === undefined || target === null || !sections.canChangeThread(activeKey))
      return null;
    return placeThread(state, activeKey, sectionId, target.activeOrder) !== state
      ? { sectionId, orderedKeys: target.activeOrder }
      : null;
  };

  const renderHeader = (marker: SidebarListMarker, dragging: boolean): ReactNode | null => {
    const sectionId = marker === "chats-header" ? null : parseCustomSectionMarker(marker);
    if (sectionId === null && marker !== "chats-header") return null;
    const index = groups.findIndex((group) => group.sectionId === sectionId);
    const group = groups[index];
    if (group === undefined) return null;
    const customCount = groups.length - 1;
    return (
      <SidebarCustomSectionHeader
        name={group.name}
        count={group.threadKeys.length}
        expanded={!group.collapsed}
        onToggle={() => sections.toggle(sectionId ?? "chats")}
        dragging={dragging}
        isDropTarget={dragging && dropTargetSectionId === sectionId}
        testId={
          sectionId === null ? "sidebar-chats-section-toggle" : "sidebar-custom-section-toggle"
        }
        menu={
          sectionId === null || !sections.canManage
            ? null
            : {
                canMoveUp: index > 0,
                canMoveDown: index < customCount - 1,
                onRename: () => setEditing({ id: sectionId, isNew: false }),
                onMoveUp: () => sections.move(sectionId, -1),
                onMoveDown: () => sections.move(sectionId, 1),
                onDelete: () => sections.remove(sectionId),
              }
        }
        editing={sectionId !== null && editing?.id === sectionId}
        onCommitName={(name) => {
          if (sectionId !== null)
            void sections.rename(sectionId, name).then((saved) => {
              if (saved) setEditing(null);
            });
        }}
        onCancelEdit={() => {
          if (sectionId !== null && editing?.isNew) sections.remove(sectionId);
          setEditing(null);
        }}
      />
    );
  };

  return {
    hasCustomSections,
    canManage: sections.canManage,
    hasCustomDropTarget: typeof dropTargetSectionId === "string",
    isCustomDrop: (fullItems: readonly SidebarListItem[], activeKey: string, overId: string) =>
      typeof resolveDropSectionId(fullItems, activeKey, overId) === "string",
    displayOrder: groups.flatMap((group) => group.threadKeys),
    isFiled: (key: string) => sectionIdForThread(state, key) !== null,
    groupDrop: (
      items: readonly SidebarListItem[],
      key: string,
      over: string,
      members: readonly string[],
      target: SidebarDropTarget,
    ) => {
      const destination = resolveDropSectionId(items, key, over);
      if (
        destination === undefined ||
        members.length === 0 ||
        !members.every(sections.canChangeThread)
      )
        return null;
      const origin = groups.find((group) => group.threadKeys.includes(members[0]!))?.sectionId;
      if (origin === destination && (destination === null || target.stays)) return null;
      return () => sections.placeGroup(members, destination, target.activeOrder);
    },
    activeItems: (mode: "visible" | "full", rows: readonly SidebarListItem[]) =>
      withNativeRows(
        mode === "visible"
          ? visibleActiveItems
          : buildActiveSectionItems(groups, routeThreadKey, "full"),
        rows,
      ),
    orderThreadKeys: (orderedKeys: readonly string[]) =>
      hasCustomSections
        ? orderSidebarThreadKeys(
            orderedKeys,
            activeKeys,
            visibleActiveItems.flatMap((item) => (item.kind === "thread" ? [item.key] : [])),
          )
        : orderedKeys,
    changesSection: (fullItems: readonly SidebarListItem[], activeKey: string, overId: string) =>
      resolveChange(fullItems, activeKey, overId) !== null,
    trackDragOver: (
      fullItems: readonly SidebarListItem[],
      activeKey: string,
      overId: string | null,
    ) =>
      setDropTargetSectionId(
        overId === null ? undefined : resolveDropSectionId(fullItems, activeKey, overId),
      ),
    // Applies the section half of a drop; the upstream plan still handles
    // pin, settle, wake and ordering.
    applyDrop: (fullItems: readonly SidebarListItem[], activeKey: string, overId: string) => {
      setDropTargetSectionId(undefined);
      const change = resolveChange(fullItems, activeKey, overId);
      if (change) sections.place(activeKey, change.sectionId, change.orderedKeys);
    },
    // A collapsed Pinned shelf hides its rows except the open chat; the "full"
    // list keeps them all so drops still plan against every pinned chat.
    showsPinnedRow: (threadKey: string, mode: "visible" | "full") =>
      mode === "full" || !pinnedCollapsed || threadKey === routeThreadKey,
    // Pinned's header is a plain row above the sortable boundary marker, so the
    // drag projection is unchanged.
    renderPinnedHeader: (count: number, dragging: boolean, isDropTarget: boolean) =>
      count === 0 ? null : (
        <li key="rakesh-pinned-header" className="mx-0.5 h-8 list-none" data-thread-selection-safe>
          <SidebarCustomSectionHeader
            name="Pinned"
            count={count}
            expanded={!pinnedCollapsed}
            onToggle={() => setPinnedCollapsed((collapsed) => !collapsed)}
            dragging={dragging}
            isDropTarget={isDropTarget}
            testId="sidebar-pinned-section-toggle"
            menu={null}
            editing={false}
            onCommitName={() => {}}
            onCancelEdit={() => {}}
          />
        </li>
      ),
    startNewSection: () => {
      if (!sections.canManage) return;
      void sections.add(NEW_SECTION_NAME).then((id) => {
        if (id !== null) setEditing({ id, isNew: true });
      });
    },
    renderHeader,
  };
}
