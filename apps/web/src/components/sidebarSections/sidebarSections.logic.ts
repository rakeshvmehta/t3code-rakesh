import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const SIDEBAR_SECTIONS_STORAGE_KEY = "t3code:rakesh:sidebar-sections:v1";

const CHATS_SECTION_NAME = "Chats";

export type SidebarCustomSection = {
  readonly id: string;
  readonly name: string;
  readonly collapsed: boolean;
};

export type SidebarSectionsState = {
  readonly sections: readonly SidebarCustomSection[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly chatsCollapsed: boolean;
  readonly threadOrder?: readonly string[];
};

export const EMPTY_SIDEBAR_SECTIONS_STATE: SidebarSectionsState = {
  sections: [],
  assignments: {},
  chatsCollapsed: false,
};

export const SidebarSectionsStateSchema = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.String, collapsed: Schema.Boolean }),
  ),
  assignments: Schema.Record(Schema.String, Schema.String),
  chatsCollapsed: Schema.Boolean,
  threadOrder: Schema.optionalKey(Schema.Array(Schema.String)),
});

const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(SidebarSectionsStateSchema));

// Mirrors useLocalStorage's read path: anything unreadable means "no sections".
export function decodeSidebarSectionsState(raw: string | null): SidebarSectionsState {
  if (raw === null) return EMPTY_SIDEBAR_SECTIONS_STATE;
  return Option.getOrElse(decodeStored(raw), () => EMPTY_SIDEBAR_SECTIONS_STATE);
}

const hasSection = (state: SidebarSectionsState, id: string) =>
  state.sections.some((section) => section.id === id);

export function addSection(
  state: SidebarSectionsState,
  id: string,
  name: string,
): SidebarSectionsState {
  const trimmed = name.trim();
  if (trimmed.length === 0 || hasSection(state, id)) return state;
  return { ...state, sections: [...state.sections, { id, name: trimmed, collapsed: false }] };
}

export function renameSection(
  state: SidebarSectionsState,
  id: string,
  name: string,
): SidebarSectionsState {
  const trimmed = name.trim();
  if (trimmed.length === 0 || !hasSection(state, id)) return state;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.id === id ? { ...section, name: trimmed } : section,
    ),
  };
}

export function deleteSection(state: SidebarSectionsState, id: string): SidebarSectionsState {
  if (!hasSection(state, id)) return state;
  return retainThreadOrder({
    ...state,
    sections: state.sections.filter((section) => section.id !== id),
    assignments: Object.fromEntries(
      Object.entries(state.assignments).filter(([, sectionId]) => sectionId !== id),
    ),
  });
}

export function moveSection(
  state: SidebarSectionsState,
  id: string,
  delta: -1 | 1,
): SidebarSectionsState {
  const index = state.sections.findIndex((section) => section.id === id);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= state.sections.length) return state;
  const sections = [...state.sections];
  [sections[index], sections[target]] = [sections[target]!, sections[index]!];
  return { ...state, sections };
}

export function toggleSectionCollapsed(
  state: SidebarSectionsState,
  id: string | "chats",
): SidebarSectionsState {
  if (id === "chats") return { ...state, chatsCollapsed: !state.chatsCollapsed };
  if (!hasSection(state, id)) return state;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.id === id ? { ...section, collapsed: !section.collapsed } : section,
    ),
  };
}

export function assignThread(
  state: SidebarSectionsState,
  threadKey: string,
  sectionId: string | null,
): SidebarSectionsState {
  if (sectionId === null) {
    if (!(threadKey in state.assignments)) return state;
    const { [threadKey]: _removed, ...assignments } = state.assignments;
    return retainThreadOrder({ ...state, assignments });
  }
  if (!hasSection(state, sectionId) || state.assignments[threadKey] === sectionId) return state;
  return { ...state, assignments: { ...state.assignments, [threadKey]: sectionId } };
}

// Drops assignments whose chat is gone or whose section was deleted. Only call
// with a fully loaded thread list, or live assignments would be lost.
export function pruneAssignments(
  state: SidebarSectionsState,
  liveThreadKeys: ReadonlySet<string>,
): SidebarSectionsState {
  const entries = Object.entries(state.assignments);
  const kept = entries.filter(
    ([threadKey, sectionId]) => liveThreadKeys.has(threadKey) && hasSection(state, sectionId),
  );
  return kept.length === entries.length
    ? state
    : retainThreadOrder({ ...state, assignments: Object.fromEntries(kept) });
}

function retainThreadOrder(state: SidebarSectionsState): SidebarSectionsState {
  if (state.threadOrder === undefined) return state;
  const threadOrder = [...new Set(state.threadOrder)].filter(
    (key) => sectionIdForThread(state, key) !== null,
  );
  return threadOrder.length === state.threadOrder.length ? state : { ...state, threadOrder };
}

export function rememberThreadOrder(
  state: SidebarSectionsState,
  activeKeys: readonly string[],
): SidebarSectionsState {
  const retained = retainThreadOrder(state);
  const threadOrder = [...(retained.threadOrder ?? [])];
  const known = new Set(threadOrder);
  for (const key of activeKeys) {
    if (!known.has(key) && sectionIdForThread(state, key) !== null) {
      threadOrder.push(key);
      known.add(key);
    }
  }
  return threadOrder.length === (retained.threadOrder?.length ?? 0)
    ? retained
    : { ...retained, threadOrder };
}

export function placeThread(
  state: SidebarSectionsState,
  threadKey: string,
  sectionId: string | null,
  orderedKeys: readonly string[],
): SidebarSectionsState {
  const assigned = assignThread(state, threadKey, sectionId);
  if (sectionId === null || !hasSection(assigned, sectionId)) return assigned;
  const remembered = rememberThreadOrder(assigned, orderedKeys);
  const siblings = orderedKeys.filter((key) => sectionIdForThread(remembered, key) === sectionId);
  if (sectionIdForThread(state, threadKey) === sectionId) {
    const visible = new Set(siblings);
    const previousOrder = (remembered.threadOrder ?? []).filter((key) => visible.has(key));
    if (
      previousOrder.length === siblings.length &&
      previousOrder.every((key, i) => key === siblings[i])
    ) {
      return remembered;
    }
  }
  const index = siblings.indexOf(threadKey);
  if (index === -1) return remembered;
  const rest = (remembered.threadOrder ?? []).filter((key) => key !== threadKey);
  const next = siblings[index + 1];
  const previous = siblings[index - 1];
  const at =
    next !== undefined
      ? rest.indexOf(next)
      : previous !== undefined
        ? rest.indexOf(previous) + 1
        : rest.length;
  const threadOrder = [...rest.slice(0, at), threadKey, ...rest.slice(at)];
  return threadOrder.every((key, i) => key === remembered.threadOrder?.[i])
    ? remembered
    : { ...remembered, threadOrder };
}

const environmentOfThreadKey = (threadKey: string) => threadKey.slice(0, threadKey.indexOf(":"));

// The keys pruneAssignments may keep: every loaded chat, plus any assigned chat
// whose environment has no loaded chats at all, since it may only be offline.
export function resolveLiveThreadKeys(
  state: SidebarSectionsState,
  loadedThreadKeys: readonly string[],
): ReadonlySet<string> {
  const live = new Set(loadedThreadKeys);
  const loadedEnvironments = new Set(loadedThreadKeys.map(environmentOfThreadKey));
  for (const threadKey of Object.keys(state.assignments)) {
    if (!loadedEnvironments.has(environmentOfThreadKey(threadKey))) live.add(threadKey);
  }
  return live;
}

export function sectionIdForThread(state: SidebarSectionsState, threadKey: string): string | null {
  const sectionId = state.assignments[threadKey];
  return sectionId !== undefined && hasSection(state, sectionId) ? sectionId : null;
}

export type ActiveSectionGroup = {
  readonly sectionId: string | null;
  readonly name: string;
  readonly collapsed: boolean;
  readonly threadKeys: readonly string[];
};

export function groupActiveThreadKeys(
  state: SidebarSectionsState,
  orderedActiveKeys: readonly string[],
  groupByThread: ReadonlyMap<string, string> = new Map(),
): readonly ActiveSectionGroup[] {
  // The saved member anchors the entire block, even when it is temporarily
  // snoozed. Never write the inherited placement back to a fork or a peer.
  const anchors = new Map<string, string>();
  for (const key of state.threadOrder ?? Object.keys(state.assignments)) {
    const group = groupByThread.get(key);
    if (group && !anchors.has(group) && sectionIdForThread(state, key) !== null)
      anchors.set(group, key);
  }
  const anchor = (key: string) => anchors.get(groupByThread.get(key) ?? "") ?? key;
  const keysBySection = new Map<string | null, string[]>([[null, []]]);
  for (const section of state.sections) keysBySection.set(section.id, []);
  for (const key of orderedActiveKeys) {
    keysBySection.get(sectionIdForThread(state, anchor(key)))!.push(key);
  }
  const ranks = new Map((state.threadOrder ?? []).map((key, index) => [key, index]));
  for (const [sectionId, keys] of keysBySection) {
    if (sectionId !== null)
      keys.sort((left, right) => {
        // Match the native groups-first layout and preserve native member order.
        const grouped = Number(groupByThread.has(right)) - Number(groupByThread.has(left));
        return (
          grouped || (ranks.get(anchor(left)) ?? Infinity) - (ranks.get(anchor(right)) ?? Infinity)
        );
      });
  }
  return [
    ...state.sections.map((section) => ({
      sectionId: section.id,
      name: section.name,
      collapsed: section.collapsed,
      threadKeys: keysBySection.get(section.id)!,
    })),
    {
      sectionId: null,
      name: CHATS_SECTION_NAME,
      collapsed: state.chatsCollapsed,
      threadKeys: keysBySection.get(null)!,
    },
  ];
}

// Maps a drop's rendered (grouped) active order back onto upstream's order,
// moving only the dropped chat: it lands just before its new next neighbour in
// its section, or just after the previous one. Upstream's planner then writes
// one order key instead of re-spreading every active chat.
export function upstreamActiveOrder(input: {
  readonly state: SidebarSectionsState;
  readonly upstreamKeys: readonly string[];
  readonly groupedOrder: readonly string[];
  readonly movedKey: string;
  readonly movedSectionId: string | null;
}): readonly string[] {
  const { state, upstreamKeys, groupedOrder, movedKey, movedSectionId } = input;
  const siblings = groupedOrder.filter(
    (key) => key === movedKey || sectionIdForThread(state, key) === movedSectionId,
  );
  const index = siblings.indexOf(movedKey);
  if (index === -1) return groupedOrder;
  const rest = upstreamKeys.filter((key) => key !== movedKey);
  const next = siblings[index + 1];
  const previous = siblings[index - 1];
  const at =
    next !== undefined
      ? rest.indexOf(next)
      : previous !== undefined
        ? rest.indexOf(previous) + 1
        : upstreamKeys.includes(movedKey)
          ? upstreamKeys.indexOf(movedKey)
          : 0;
  if (at < 0) return groupedOrder;
  return [...rest.slice(0, at), movedKey, ...rest.slice(at)];
}
