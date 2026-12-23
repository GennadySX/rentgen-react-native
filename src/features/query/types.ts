export type QueryAction = 'invalidate' | 'refetch' | 'reset' | 'remove';

export type QueryEntry = {
  id: string;
  key?: unknown;
  title?: string;
  type?: 'query' | 'mutation' | 'subscription' | 'cache';
  status?: string;
  fetchStatus?: string;
  observers?: number;
  stale?: boolean;
  updatedAt?: number;
  errorUpdatedAt?: number;
  error?: unknown;
  data?: unknown;
  actions?: QueryAction[];
};

export type QueryList = QueryEntry[] | { entries: QueryEntry[]; total: number };

export type QueryAdapter = {
  kind?: string;
  list: () => QueryList;
  subscribe?: (changed: () => void) => (() => void) | void;
  pollMs?: number;
  actions?: Partial<Record<QueryAction, (id: string) => unknown>>;
  invalidateAll?: () => unknown;
};
