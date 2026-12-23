export type RentgenOptions = {
  name?: string;
  host?: string;
  port?: number;
  force?: boolean;
  console?: boolean;
  network?: boolean;
  ignoreUrls?: Array<string | RegExp>;
  maxBodySize?: number;
  errors?: boolean;
  websocket?: boolean;
  layout?: boolean;
  testing?: boolean;
  nativeStorage?: boolean;
  nativeDatabases?: boolean;
};

export type ResolvedOptions = Required<Pick<RentgenOptions, 'port' | 'maxBodySize'>> & RentgenOptions;

export type StorageAdapter = {
  all: () => Promise<Record<string, string>> | Record<string, string>;
  set: (key: string, value: string) => Promise<void> | void;
  remove: (key: string) => Promise<void> | void;
};

export type PluginOptions = {
  id: string;
  title?: string;
  icon?: string;
  columns?: string[];
};

export type Plugin = {
  event: (row: Record<string, unknown> | unknown) => void;
  set: (value: unknown) => void;
  clear: () => void;
  action: (name: string, title: string, run: (arg: string) => unknown, options?: { arg?: boolean }) => void;
};

export type Store = { getState: () => unknown; subscribe: (fn: (...args: any[]) => void) => unknown };

export type Command = { title: string; arg: boolean; run: (arg: string) => unknown };

export type Message = Record<string, unknown>;
