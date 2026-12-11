import type { Connection } from '../core/connection';
import type { Command, Message, Plugin, PluginOptions } from '../types';
import { toJSON } from '../utils/serialize';
import { runCommand } from './commands';

type PluginState = {
  options: PluginOptions;
  actions: Map<string, Command>;
  data: unknown;
  hasData: boolean;
  early: Message[];
};

const MAX_EARLY_EVENTS = 200;

export class Plugins {
  private readonly connection: Connection;
  private readonly list = new Map<string, PluginState>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  create(options: PluginOptions): Plugin {
    const id = String(options.id);
    let state = this.list.get(id);
    if (!state) {
      state = { options: { ...options, id }, actions: new Map(), data: undefined, hasData: false, early: [] };
      this.list.set(id, state);
    } else {
      state.options = { ...state.options, ...options, id };
    }
    const current = state;
    this.send(current);
    return {
      event: (row) => {
        let value: unknown;
        try {
          value = toJSON(row, 6);
        } catch (e) {
          value = String(row);
        }
        const message = { t: 'plugin.event', id, row: value, ts: Date.now() };
        if (this.connection.started) {
          this.connection.emit(message);
        } else if (current.early.length < MAX_EARLY_EVENTS) {
          current.early.push(message);
        }
      },
      set: (value) => {
        current.data = value;
        current.hasData = true;
        if (this.connection.open) this.connection.emit({ t: 'plugin.data', id, value: toJSON(value, 12) });
      },
      clear: () => this.connection.emit({ t: 'plugin.clear', id }),
      action: (name, title, run, actionOptions = {}) => {
        current.actions.set(String(name), { title, arg: !!actionOptions.arg, run });
        this.send(current);
      },
    };
  }

  sendAll(): void {
    this.list.forEach((state) => this.send(state));
  }

  run(id: string, name: string, arg: string): void {
    const state = this.list.get(id);
    runCommand(this.connection, id + '.' + name, state ? state.actions.get(name) : undefined, arg, 'unknown action');
  }

  private send(state: PluginState): void {
    if (!this.connection.open) return;
    const actions: Array<Record<string, unknown>> = [];
    state.actions.forEach((command, name) => actions.push({ name, title: command.title, arg: command.arg }));
    this.connection.emit({
      t: 'plugin',
      id: state.options.id,
      title: state.options.title || state.options.id,
      icon: state.options.icon || '',
      columns: state.options.columns || [],
      actions,
    });
    if (state.hasData) this.connection.emit({ t: 'plugin.data', id: state.options.id, value: toJSON(state.data, 12) });
    const early = state.early;
    state.early = [];
    for (const message of early) this.connection.emit(message);
  }
}
