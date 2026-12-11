<p align="center">
  <img src="https://raw.githubusercontent.com/gennadysx/rentgen-react-native/main/.github/logo.png" alt="RentGen" width="128" height="128">
</p>

<h1 align="center">RentGen for React Native</h1>

<p align="center">Network, state, storage, logs and performance of your React Native app in the RentGen debugger.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/rentgen-react-native"><img src="https://img.shields.io/npm/v/rentgen-react-native?label=npm&color=cb3837" alt="npm"></a>
  <img src="https://img.shields.io/badge/React%20Native-0.70%2B-61dafb" alt="React%20Native">
  <img src="https://img.shields.io/badge/iOS-13%2B-lightgrey" alt="iOS">
  <img src="https://img.shields.io/badge/Android-API%2021%2B-3ddc84" alt="Android">
  <a href="https://github.com/gennadysx/rentgen-react-native/actions/workflows/ci.yml"><img src="https://github.com/gennadysx/rentgen-react-native/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/gennadysx/rentgen-react-native/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License"></a>
</p>

<p align="center"><a href="https://github.com/gennadysx/rentgen-docs">Docs</a> · <a href="https://github.com/gennadysx/rentgen-macos">macOS app</a> · <a href="https://github.com/gennadysx/rentgen-windows">Windows app</a> · <a href="https://github.com/gennadysx/rentgen-react-native">React Native</a> · <a href="https://github.com/gennadysx/rentgen-ios">iOS</a> · <a href="https://github.com/gennadysx/rentgen-android">Android</a> · <a href="https://github.com/gennadysx/rentgen-kmp">KMP</a></p>

---

RentGen is a desktop debugger for mobile apps in the spirit of Flipper and Proxyman. It shows what an app is doing right now and lets you change it while it runs:

- **Network**: every request with headers and bodies, JSON tree and search, cURL, HAR export, repeat and edit-and-repeat.
- **Rules**: mock responses, breakpoints on request and response with editing, delays and simulated failures.
- **Logs and errors**: console and system logs, uncaught errors and crashes with stacks.
- **Performance**: FPS, slow frames, CPU, memory, threads, view and layer counts, React renders.
- **State and storage**: Redux, Zustand or any value, action feed with diffs and dispatch; AsyncStorage, MMKV, UserDefaults, SharedPreferences, editable.
- **Cache**: cached images and files on the device with sizes by type and source, image preview, delete (React Native).
- **Commands and plugins**: run code in the app from the debugger, or add your own tab without touching the desktop app.

This package is the client that goes into your app. It only runs in development: in a release build `connect()` does nothing and intercepts nothing. No dependencies.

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

## Project structure

```
src/                         TypeScript client
├── index.ts                 public entry: rentgen, types
├── client.ts                RentgenClient facade and message routing
├── types.ts, constants.ts
├── core/
│   ├── connection.ts        WebSocket, queue, reconnect
│   └── device.ts            React Native access, host detection, hello
├── features/
│   ├── cache.ts             cached files: list, preview, delete
│   ├── commands.ts          custom and built-in commands
│   ├── console.ts           console capture
│   ├── errors.ts            global errors and unhandled rejections
│   ├── plugins.ts           plugin API
│   ├── state.ts             Redux, Zustand, state diffs
│   ├── storage.ts           AsyncStorage, MMKV, custom storage
│   ├── network/             XHR inspector, rules, mocks, breakpoints
│   └── performance/         FPS, JS lag, Hermes heap, React renders
└── utils/                   serialization, diffs, globals
ios/                         Objective-C native module
├── RentgenNative.h/.m       bridge module
├── Cache/                   cache inspector, file kinds
└── Metrics/                 frame monitor, CPU/RAM, view counter
android/src/main/java/com/rentgen/   Kotlin native module
├── RentgenNativeModule.kt, RentgenNativePackage.kt
├── cache/                   cache inspector, file kinds, sources
└── metrics/                 frame monitor, process stats, display, views
```

## Development

```bash
npm install
npm test
npm run typecheck
```

`scripts/check-native.sh` compiles the iOS and Android sources against a local React Native install.

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; every pull request runs CI.

## License

RentGen is [Apache 2.0 licensed](LICENSE).
