import type { Connection } from '../core/connection';
import { reactNative } from '../core/device';
import type { Command } from '../types';
import { formatArg } from '../utils/serialize';

export function runCommand(connection: Connection, label: string, command: Command | undefined, arg: string, missing: string): void {
  if (!command) {
    connection.result(label, false, missing);
    return;
  }
  try {
    Promise.resolve(command.run(arg))
      .then((value) => connection.result(label, true, value === undefined ? '' : formatArg(value)))
      .catch((e) => connection.result(label, false, formatArg(e)));
  } catch (e) {
    connection.result(label, false, formatArg(e));
  }
}

export class Commands {
  private readonly connection: Connection;
  private readonly list = new Map<string, Command>();

  constructor(connection: Connection) {
    this.connection = connection;
  }

  add(name: string, title: string, run: (arg: string) => unknown, options: { arg?: boolean } = {}): void {
    this.list.set(name, { title, arg: !!options.arg, run });
    this.send();
  }

  registerBuiltins(): void {
    this.list.set('rentgen.reload', {
      title: 'Reload',
      arg: false,
      run: () => {
        reactNative().DevSettings.reload();
      },
    });
    this.list.set('rentgen.devMenu', {
      title: 'Dev menu',
      arg: false,
      run: () => {
        const RN = reactNative();
        const menu = RN.NativeModules ? RN.NativeModules.DevMenu : null;
        if (menu && typeof menu.show === 'function') menu.show();
        else throw new Error('Dev menu is not available');
      },
    });
    this.list.set('rentgen.openURL', {
      title: 'Open URL',
      arg: true,
      run: (arg) => reactNative().Linking.openURL(arg),
    });
  }

  send(): void {
    const list: Array<Record<string, unknown>> = [];
    this.list.forEach((command, name) => list.push({ name, title: command.title, arg: command.arg }));
    this.connection.emit({ t: 'commands', list });
  }

  run(name: string, arg: string): void {
    runCommand(this.connection, name, this.list.get(name), arg, 'unknown command');
  }
}
