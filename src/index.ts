import { RentgenClient } from './client';

export type { Plugin, PluginOptions, RentgenOptions, StorageAdapter } from './types';
export type { DatabaseAdapter, QueryResult } from './features/database/adapters';
export type { PushHandler, PushSample } from './features/push';
export { expoSQLiteAdapter, opSQLiteAdapter, realmAdapter, watermelonAdapter } from './features/database/adapters';
export { RentgenClient };

export const rentgen = new RentgenClient();
export default rentgen;
