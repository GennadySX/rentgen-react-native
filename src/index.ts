import { RentgenClient } from './client';

export type { Plugin, PluginOptions, RentgenOptions, StorageAdapter } from './types';
export type { PushHandler, PushSample, PushTokenOptions } from './features/push';
export type { DatabaseAdapter, QueryResult } from './features/database/adapters';
export type { QueryAction, QueryAdapter, QueryEntry } from './features/query/types';
export { expoSQLiteAdapter, opSQLiteAdapter, realmAdapter, watermelonAdapter } from './features/database/adapters';
export { RentgenClient };

export const rentgen = new RentgenClient();
export default rentgen;
