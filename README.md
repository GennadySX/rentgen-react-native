# rentgen-react-native

Client for the RentGen debugger. It only runs in development: in a release build `connect()` does nothing and intercepts nothing. No dependencies.

## Requirements

| | Supported |
| --- | --- |
| React Native | 0.70 and newer, tested on 0.81 |
| Architecture | Old and New; on the New Architecture the native module runs through React Native's interop layer |
| iOS | 13.0 and newer |
| Android | API 21 (Android 5.0) and newer |
| Expo | Development builds. In Expo Go the client works without the native module, and CPU and RAM are measured from outside |
| Hermes, JSC | Both |

## Installation

```bash
npm install rentgen-react-native
# or
yarn add rentgen-react-native
```

### Native module

The client ships a small native module for the Performance tab: CPU, memory, UI frames, slow frames, view and layer counts, threads. It is linked automatically (autolinking); rebuild the app after installing:

```bash
cd ios && pod install && cd ..
npx react-native run-ios   # or run-android
```

Without a rebuild the client works as before, and CPU and RAM are measured from outside: in the iOS simulator, and on Android via adb. The module stays idle until the Performance tab is open in RentGen.

To check that the native code compiles: `scripts/check-native.sh`.

## Usage

```ts
import rentgen from 'rentgen-react-native';

if (__DEV__) {
  rentgen.connect({ name: 'MyApp' });
}
```

Call it as early as possible, before the rest of the app code, so the first logs and requests reach the debugger.

| Call | What it does |
| --- | --- |
| `connect(options)` | Connects to RentGen, intercepts console and network |
| `trackRedux(store, name?)` | Redux state, action feed with changes, dispatch from the debugger |
| `reduxMiddleware(name?)` | Middleware to also see actions dispatched inside thunks |
| `trackZustand(name, store)` | Zustand store: state, change feed, setState from the debugger |
| `state(name, value)` | Shows any value |
| `trackAsyncStorage(AsyncStorage)` | Shows AsyncStorage, editable |
| `trackMMKV(storage, name?)` | Shows an MMKV instance, editable |
| `trackStorage(name, adapter)` | Custom storage via `all`, `set`, `remove` |
| `command(name, title, run, { arg })` | Registers a command for the Commands tab |
| `log(...args)` | Writes to RentGen logs without touching the console |

`connect` options: `name`, `host`, `port` (9797), `console`, `network`, `errors`, `ignoreUrls`, `maxBodySize`, `force`.

After the first snapshot, Redux and Zustand state is sent only as changes, so a large tree does not slow the app down.

### Redux Toolkit

```ts
const store = configureStore({
  reducer,
  middleware: (getDefault) => getDefault().concat(rentgen.reduxMiddleware()),
});
rentgen.trackRedux(store);
```

Without the middleware actions are still visible, except those dispatched inside thunks.

### Network rules

Mocks, breakpoints, delays and failures are set up in RentGen on the Rules tab; nothing is needed in the app code. A request matched by a rule is sent through a separate `XMLHttpRequest`, and the app receives the finished response. Other requests go through as usual.

Android emulator and USB device: `adb reverse tcp:9797 tcp:9797`.

## Plugins

You can add your own tab to RentGen from the app or from a separate npm package; no desktop code is needed. A plugin has an event feed (a table with JSON details), a data tree and buttons.

```ts
const analytics = rentgen.plugin({
  id: 'analytics',
  title: 'Analytics',
  icon: 'chart.bar',              // SF Symbols icon name
  columns: ['event', 'screen'],   // fields shown as columns
});

analytics.event({ event: 'purchase', screen: 'Cart', price: 10 });
analytics.set({ userId, featureFlags });         // tree on the Data tab
analytics.action('flush', 'Send now', () => flushQueue());
analytics.action('track', 'Event', (name) => track(name), { arg: true });
analytics.clear();
```

A plugin can be created before `connect()`: it shows up as soon as the app connects. A plugin package just exports a function that takes `rentgen` and calls `rentgen.plugin(...)`.

## Type check

```bash
npx tsc --noEmit -p .
```

## License

[Apache-2.0](./LICENSE) © GennadySX
