import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { SearchClient } from 'algoliasearch/lite';

export type PlanStatus = 'interested' | 'committed';
export type PlanFilter = 'all' | PlanStatus;

export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  interested: 'interested',
  committed: 'going',
};

export const PLAN_STATUS_ICONS: Record<
  PlanStatus,
  { inactive: string; active: string }
> = {
  interested: {
    inactive: '☆',
    active: '★',
  },
  committed: {
    inactive: '○',
    active: '✓',
  },
};

const PLAN_STATUSES: PlanStatus[] = ['interested', 'committed'];

const STORAGE_KEY = 'brevet-plans-v1';
const MAX_FILTER_IDS = 1000;

type PlansByObjectID = Record<string, PlanStatus>;

type UndoState = {
  objectID: string;
  status: PlanStatus;
} | null;

type PlansContextValue = {
  plans: PlansByObjectID;
  getPlanStatus: (objectID: string) => PlanStatus | undefined;
  setPlanStatus: (objectID: string, status: PlanStatus | null) => void;
  objectIDsForFilter: (filter: PlanFilter, limit?: number) => string[];
  countByFilter: (filter: PlanFilter) => number;
  lastRemoved: UndoState;
  undo: () => void;
};

const PlansContext = createContext<PlansContextValue>({
  plans: {},
  getPlanStatus: () => undefined,
  setPlanStatus: () => {},
  objectIDsForFilter: () => [],
  countByFilter: () => 0,
  lastRemoved: null,
  undo: () => {},
});

function isPlanStatus(value: unknown): value is PlanStatus {
  return (
    typeof value === 'string' && PLAN_STATUSES.includes(value as PlanStatus)
  );
}

function readPlansFromStorage(): PlansByObjectID {
  if (typeof localStorage === 'undefined') {
    return {};
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {};
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).filter(([, status]) => isPlanStatus(status))
    );
  } catch {
    return {};
  }
}

function writePlansToStorage(plans: PlansByObjectID) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plans));
  } catch {
    // ignore write failures (private mode/quota)
  }
}

function getObjectIDsForFilter(
  plans: PlansByObjectID,
  filter: PlanFilter,
  limit: number = MAX_FILTER_IDS
) {
  if (filter === 'all') {
    return [];
  }

  const entries = Object.entries(plans);
  const ids = entries
    .filter(([, status]) => status === filter)
    .map(([objectID]) => objectID);

  return ids.slice(0, limit);
}

export function buildObjectIDFilters(objectIDs: string[]) {
  if (objectIDs.length === 0) {
    return '';
  }

  return objectIDs
    .map((objectID) => `objectID:"${escapeAlgoliaFilterValue(objectID)}"`)
    .join(' OR ');
}

function escapeAlgoliaFilterValue(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Filter for a record by objectID, or by an objectID of a deleted duplicate
 * it replaced (see `previousObjectIDs` in import.ts).
 */
export function buildObjectIDOrPreviousFilter(objectID: string) {
  const value = escapeAlgoliaFilterValue(objectID);
  return `objectID:"${value}" OR previousObjectIDs:"${value}"`;
}

type Redirect = { objectID: string; previousObjectIDs?: string[] };

/**
 * Move plans saved on the objectID of a deleted duplicate to the record that
 * replaced it. If both have a plan, keep the strongest status.
 */
export function migratePlans(plans: PlansByObjectID, records: Redirect[]): PlansByObjectID {
  const redirects = new Map<string, string>();
  for (const { objectID, previousObjectIDs = [] } of records) {
    for (const previous of previousObjectIDs) redirects.set(previous, objectID);
  }

  let next = plans;
  for (const [objectID, status] of Object.entries(plans)) {
    const target = redirects.get(objectID);
    if (!target || target === objectID) continue;
    const { [objectID]: _, ...rest } = next;
    next = {
      ...rest,
      [target]: rest[target] === 'committed' ? 'committed' : status === 'committed' ? status : rest[target] || status,
    };
  }
  return next;
}

const REDIRECT_BATCH_SIZE = 50;

async function fetchRedirects(searchClient: SearchClient, objectIDs: string[]) {
  const batches: string[][] = [];
  for (let i = 0; i < objectIDs.length; i += REDIRECT_BATCH_SIZE) {
    batches.push(objectIDs.slice(i, i + REDIRECT_BATCH_SIZE));
  }
  const { results } = await searchClient.search<Redirect>(
    batches.map((batch) => ({
      indexName: 'brevets',
      params: {
        filters: batch
          .map((id) => `previousObjectIDs:"${escapeAlgoliaFilterValue(id)}"`)
          .join(' OR '),
        hitsPerPage: REDIRECT_BATCH_SIZE,
        attributesToRetrieve: ['objectID', 'previousObjectIDs'],
        attributesToHighlight: [],
        analytics: false,
      },
    })),
  );
  return results.flatMap((result) => ('hits' in result ? result.hits : []));
}

export function PlanProvider({
  children,
  searchClient,
}: {
  children: React.ReactNode;
  searchClient: SearchClient;
}) {
  const [plans, setPlans] = useState<PlansByObjectID>(readPlansFromStorage);
  const [lastRemoved, setLastRemoved] = useState<UndoState>(null);

  useEffect(() => {
    const objectIDs = Object.keys(plans);
    if (objectIDs.length === 0) return;
    fetchRedirects(searchClient, objectIDs)
      .then((records) => setPlans((current) => migratePlans(current, records)))
      .catch(() => {
        // plans keep their old objectID, retried on the next visit
      });
    // only once, with the plans read from storage
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchClient]);

  useEffect(() => {
    writePlansToStorage(plans);
  }, [plans]);

  useEffect(() => {
    if (!lastRemoved) return;
    const timer = setTimeout(() => setLastRemoved(null), 5000);
    return () => clearTimeout(timer);
  }, [lastRemoved]);

  const getPlanStatus = useCallback(
    (objectID: string) => {
      return plans[objectID];
    },
    [plans]
  );

  const setPlanStatus = useCallback(
    (objectID: string, status: PlanStatus | null) => {
      setPlans((current) => {
        if (!status) {
          if (!(objectID in current)) {
            return current;
          }

          const removedStatus = current[objectID];
          setLastRemoved({ objectID, status: removedStatus });

          const { [objectID]: _, ...rest } = current;
          return rest;
        }

        if (current[objectID] === status) {
          return current;
        }

        return {
          ...current,
          [objectID]: status,
        };
      });
    },
    []
  );

  const undo = useCallback(() => {
    if (!lastRemoved) return;
    setPlanStatus(lastRemoved.objectID, lastRemoved.status);
    setLastRemoved(null);
  }, [lastRemoved, setPlanStatus]);

  const objectIDsForFilter = useCallback(
    (filter: PlanFilter, limit: number = MAX_FILTER_IDS) =>
      getObjectIDsForFilter(plans, filter, limit),
    [plans]
  );

  const countByFilter = useCallback(
    (filter: PlanFilter) => getObjectIDsForFilter(plans, filter).length,
    [plans]
  );

  const value = useMemo(
    () => ({
      plans,
      getPlanStatus,
      setPlanStatus,
      objectIDsForFilter,
      countByFilter,
      lastRemoved,
      undo,
    }),
    [
      plans,
      getPlanStatus,
      setPlanStatus,
      objectIDsForFilter,
      countByFilter,
      lastRemoved,
      undo,
    ]
  );

  return (
    <PlansContext.Provider value={value}>{children}</PlansContext.Provider>
  );
}

export function usePlans() {
  return useContext(PlansContext);
}
