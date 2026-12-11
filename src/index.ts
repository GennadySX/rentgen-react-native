import { RentgenClient } from './client';

export type { Plugin, PluginOptions, RentgenOptions, StorageAdapter } from './types';
export { RentgenClient };

export const rentgen = new RentgenClient();
export default rentgen;
