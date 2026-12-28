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
  <a href="https://rentgen.dev/license/sdk"><img src="https://img.shields.io/badge/license-RentGen%20SDK-blue" alt="License"></a>
</p>

<p align="center"><a href="https://rentgen.dev/docs/integrations/react-native">Docs</a> · <a href="https://rentgen.dev/docs/protocol">Protocol</a> · <a href="https://rentgen.dev/download">macOS app</a> · <a href="https://rentgen.dev/download#windows">Windows app</a> · <a href="https://rentgen.dev/docs/integrations/ios">iOS</a> · <a href="https://rentgen.dev/docs/integrations/android">Android</a> · <a href="https://rentgen.dev/docs/integrations/kmp">KMP</a> · <a href="https://rentgen.dev">rentgen.dev</a></p>

---

RentGen is a desktop debugger for mobile apps in the spirit of Flipper and Proxyman. It shows what an app is doing right now and lets you change it while it runs:

- **Network**: every request with headers and bodies, JSON tree and search, cURL, HAR export, repeat and edit-and-repeat.
- **Rules**: mock responses, breakpoints on request and response with editing, delays and simulated failures.
- **Logs and errors**: console and system logs, uncaught JS errors and rejections, native crashes on iOS and Android and ANRs, with the stacks of all threads. Native crashes are reported on the next launch.
- **Performance**: FPS, slow frames, CPU, memory, threads, view and layer counts, React renders.
- **State and storage**: Redux, Zustand or any value, action feed with diffs and dispatch; AsyncStorage, MMKV, editable; with the native module, also UserDefaults (and App Group suites), SharedPreferences and DataStore (read only), found without any setup.
- **Cache**: cached images and files on the device with sizes by type and source, image preview, delete (React Native).
- **Databases**: SQLite (expo-sqlite, op-sqlite), WatermelonDB, Realm or your own adapter; with the native module, every SQLite file of the app (Core Data, Room, raw SQLite) is listed on its own. Tables and SQL queries from the debugger.
- **Layout**: component tree with props, flattened styles and frames, the live contents of the screen and a 3D view of its layers.
- **WebSocket and GraphQL**: frames in both directions; GraphQL operations parsed out of network requests.
- **Navigation and queries**: React Navigation stack with navigate and back; caches of TanStack Query, RTK Query, Apollo Client, SWR, urql, Relay or your own layer, with invalidate, refetch, reset and remove.
- **Native logs**: OSLog on iOS 15+ and logcat on Android, from inside the app.
- **Analytics**: events sent to Firebase, Sentry, Amplitude, AppMetrica, AppsFlyer, Mixpanel, PostHog, Adjust and others, in one feed.
- **Push and deep links**: send a test push payload to your handler or open a deep link.
- **Commands and plugins**: run code in the app from the debugger, or add your own tab without touching the desktop app.

This package is the client that goes into your app. It only runs in development: in a release build `connect()` does nothing and intercepts nothing. No dependencies.

Full documentation: **[rentgen.dev/docs](https://rentgen.dev/docs/integrations/react-native)**.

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

The client ships a small native module for the Performance tab (CPU, memory, UI frames, slow frames, view and layer counts, threads) and for native storage and database files. It is linked automatically (autolinking); rebuild the app after installing:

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
| `trackUserDefaults(suite, name?)` | Adds a UserDefaults suite, such as an App Group (iOS) |
| `command(name, title, run, { arg })` | Registers a command for the Commands tab |
| `log(...args)` | Writes to RentGen logs without touching the console |
| `trackSQLite(name, db)` | expo-sqlite or op-sqlite database: tables and SQL |
| `trackWatermelonDB(database, name?)` | WatermelonDB tables and raw SQL |
| `trackRealm(realm, name?)` | Realm objects, queried as `Type where <filter>` |
| `trackDatabase(name, adapter)` | Any database via `{ kind, tables, query }` |
| `trackNavigation(navigationRef)` | React Navigation stack, navigate and back from the debugger |
| `trackQueryClient(queryClient)` | TanStack Query cache, invalidate and refetch from the debugger |
| `trackRTKQuery(store, api)` | RTK Query cache: queries, mutations, tags |
| `trackApolloClient(client)` | Apollo Client 3 and 4: queries, mutations, normalized cache |
| `trackSWR(SWRConfig.defaultValue)` | SWR keys, data and errors |
| `trackUrql(client)` | urql queries, mutations and subscriptions |
| `trackRelay(environment)` | Relay operations and store records |
| `trackQueries(name, adapter)` | Any other cache through `{ list, subscribe, actions }` |
| `wrapAnalytics(provider, instance)` | Mirrors the calls of an analytics SDK |
| `analytics(provider, name, params, kind?)` | Sends one analytics event by hand |
| `onPush(handler)` | Receives test pushes sent from the debugger |
| `pushSamples(list)` | Push payloads of your app, offered in the debugger's Samples menu |
| `setPushToken(token, { env? })` | Sends the device push token (APNs hex or FCM) to RentGen, again after every reconnect; `env` is `'sandbox'` or `'production'` |
| `subscribeToTopic(topic)`, `unsubscribeFromTopic(topic)` | Calls Firebase if the app has it and records the topic for the debugger; the promise rejects if Firebase fails |
| `trackTopicSubscribe(topic, error?)`, `trackTopicUnsubscribe(topic, error?)` | Only records a subscription you made yourself |
| `trackFirebaseMessaging(messaging())` | Records every `subscribeToTopic` and `unsubscribeFromTopic` call of `@react-native-firebase/messaging` |

`connect` options: `name`, `host`, `port` (9797), `console`, `network`, `errors`, `websocket`, `layout`, `testing`, `nativeStorage`, `nativeDatabases`, `ignoreUrls`, `maxBodySize`, `force`. Native storage and SQLite files show up on their own; set `nativeStorage: false` or `nativeDatabases: false` to hide them.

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

### Navigation, queries, databases, analytics

```ts
const navigationRef = createNavigationContainerRef();
rentgen.trackNavigation(navigationRef);
rentgen.trackQueryClient(queryClient);
rentgen.trackSQLite('app.db', db);
rentgen.wrapAnalytics('Firebase', analytics());
rentgen.wrapAnalytics('Amplitude', amplitude);
rentgen.wrapAnalytics('Sentry', Sentry);
rentgen.wrapAnalytics('AppMetrica', AppMetrica);
rentgen.wrapAnalytics('AppsFlyer', appsFlyer);
rentgen.onPush((payload) => handleNotification(payload));
rentgen.pushSamples([
  { name: 'Open notifications', payload: { title: 'Hi', body: 'You have news', data: { to_screen: 'notifications' } } },
  { name: 'Open a car', payload: { title: 'New price', body: 'Tap to open', data: { action: 'open_car', car_id: '42' } } },
]);
rentgen.setPushToken(token);
```

In RentGen the Push tab can also send a system push: a real notification with a banner through the iOS Simulator (`xcrun simctl push`) or an Android emulator (an FCM message over `adb`, which needs `adb root`), so it goes through your app's own notification code.

`wrapAnalytics` knows the methods of Firebase Analytics, Crashlytics, Sentry, Amplitude, AppMetrica, AppsFlyer, Mixpanel, PostHog, Adjust, Facebook App Events, CleverTap and Braze. The provider is chosen by the name you pass. Any other SDK works through common names such as `logEvent`, `track` or `reportEvent`, and a third argument maps its own methods: `wrapAnalytics('MyTracker', tracker, { send: 'event' })`. Sentry console and network breadcrumbs are skipped, because Logs and Network already show them.

The layout inspector needs no setup: it reads the React tree from the commits that happen after `connect()`, so call `connect()` before `AppRegistry.registerComponent`.

### Query libraries

Call these once, right after the client is created. Every library gets its own source in the Queries tab, and you can track several at the same time.

```ts
import { SWRConfig } from 'swr';

rentgen.trackQueryClient(queryClient);
rentgen.trackRTKQuery(store, api);
rentgen.trackApolloClient(apolloClient);
rentgen.trackSWR(SWRConfig.defaultValue);
rentgen.trackUrql(urqlClient);
rentgen.trackRelay(environment);
```

With a custom SWR `provider`, pass the result of `useSWRConfig()` from a component inside it. urql and Relay show operations started after the call.

| Library | Actions |
| --- | --- |
| TanStack Query | invalidate, refetch, reset, remove, invalidate all |
| RTK Query | refetch, remove, invalidate for queries with tags, invalidate all |
| Apollo Client | refetch, remove a cache object, refetch all active queries |
| SWR | refetch, reset, remove, revalidate all |
| urql | refetch, refetch all active queries |
| Relay | refetch, invalidate or remove a record, invalidate the store |

Your own cache or repository layer:

```ts
const off = rentgen.trackQueries('Repository', {
  list: () => cache.entries().map(([id, item]) => ({ id, data: item.value, updatedAt: item.savedAt, stale: item.expired })),
  subscribe: (changed) => cache.onChange(changed),
  actions: { refetch: (id) => cache.reload(id), remove: (id) => cache.delete(id) },
  invalidateAll: () => cache.clear(),
});
```

### Pushes to real devices

In the Push tab choose System push and the Device target. On iOS RentGen sends a real APNs push with your APNs key to the token from `setPushToken`. On Android it sends the payload to the SDK over the debugger connection, no FCM and no root needed: the SDK calls your `onPush` handlers, then hands the message to your app's `FirebaseMessagingService.onMessageReceived` if the app has one (found by reflection, the SDK has no Firebase dependency), otherwise posts a local notification on the `rentgen_push` channel. On iOS the same message posts a local notification and calls `application(_:didReceiveRemoteNotification:fetchCompletionHandler:)` if your app delegate implements it. In Expo Go or without the native module only the `onPush` handlers run.

### Push topics

Google keeps topic subscriptions and does not let anyone read them back, so the SDK remembers them itself and reports them to the debugger. If the app uses `@react-native-firebase/messaging`, one line is enough and your own calls stay as they are:

```ts
import messaging from '@react-native-firebase/messaging';
rentgen.trackFirebaseMessaging(messaging());
```

Otherwise call `rentgen.subscribeToTopic('news')`: the native module finds Firebase Messaging in the app and calls it, or only records the topic when there is none. A failed call does not change the list. The list is kept by the native module between launches (without it, only in memory) and sent again after every reconnect. Subscriptions made before the SDK was added, or on your server, are not in it.

### Network rules

Mocks, breakpoints, delays and failures are set up in RentGen on the Rules tab; nothing is needed in the app code. A request matched by a rule is sent through a separate `XMLHttpRequest`, and the app receives the finished response. Other requests go through as usual.

### E2E tests

The Tests tab in RentGen runs scenarios against the connected app: mocks, deep links, commands, taps, typing, waits for requests and screens, checks on state, logs and errors. Taps and typing find the element by its `testID`, so give the buttons and inputs a test uses a `testID`:

```tsx
<Pressable testID="checkout.pay" onPress={pay} />
<TextInput testID="login.email" onChangeText={setEmail} onSubmitEditing={submit} />
```

`test.tap` calls the nearest `onPress`, `test.type` calls `onChangeText` and, if asked, `onSubmitEditing`. While RentGen records, presses and text changes on elements with a `testID` are reported back and become test steps. Recording wraps `onPress` and `onChangeText` of elements created with a `testID` after `connect()`; pass `testing: false` to `connect` to turn it off.

| Message | Direction | Fields |
| --- | --- | --- |
| `test.tap` | RentGen → app | `id`, `testID` |
| `test.type` | RentGen → app | `id`, `testID`, `text`, `submit?` |
| `test.exists` | RentGen → app | `id`, `testID` |
| `test.record` | RentGen → app | `on` |
| `test.result` | app → RentGen | `id`, `ok`, `error` |
| `test.event` | app → RentGen | `kind` (`tap` or `type`), `testID`, `text?` |

Android emulator and USB device: `adb reverse tcp:9797 tcp:9797`.

#### E2E tests in CI

`rentgen e2e` runs the same tests without the desktop app, on an Android emulator or an iOS simulator that shows no window:

```sh
rentgen e2e e2e/ --app android/app/build/outputs/apk/release/app-release.apk --junit reports/android.xml
rentgen e2e e2e/ --app build/Build/Products/Release-iphonesimulator/App.app --junit reports/ios.xml
```

CI has no Metro, so build the app with a bundled JS file. `__DEV__` is `false` there, and `connect()` does nothing unless you pass `force`. Turn it on only in the build for tests, never in the one you ship:

```ts
rentgen.connect({ name: 'MyApp', force: E2E_BUILD });
```

A release build of Android blocks plain connections to localhost by default. Allow them in the test build with `android:usesCleartextTraffic="true"`. On iOS the CLI passes its port to the app with the launch argument `-RentgenPort`, so it works while RentGen is open on the same Mac.

### Simulated location

The Location tab of RentGen puts the app at any point on the map or moves it along a route. Emulators and phones with Android 12 or newer connected over adb need nothing from the SDK. On other phones the SDK feeds the GPS and network providers itself. Android asks you to allow it once:

```sh
adb shell appops set <your.package> android:mock_location allow
```

The app still needs permission to use location. Reset the location in RentGen when you are done; if the app was killed, the SDK removes the simulated point on the next connection.

In the iOS Simulator this needs nothing from the SDK. On a real iPhone the SDK answers instead of Core Location: `startUpdatingLocation()`, `requestLocation()`, significant changes and `CLLocationManager.location` return the simulated point. `CLLocationUpdate.liveUpdates` and region monitoring are not simulated there.

Rebuild the native app after updating the package.

## Security

The client only talks to the official RentGen desktop app. On connect it asks the app for its certificate, checks that it is signed by RentGen and that the app holds the certified key, then encrypts every message (X25519, HKDF-SHA256, ChaCha20-Poly1305). A debugger that cannot prove it is RentGen receives nothing. The desktop app gets its certificate once online and keeps it for 90 days.

The protocol is described in the [docs](https://rentgen.dev/docs/protocol).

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
│   ├── crashes.ts           native crash reports from the previous launch
│   ├── errors.ts            global errors and unhandled rejections
│   ├── location.ts          simulated GPS location
│   ├── nativeLogs.ts        OSLog and logcat polling
│   ├── plugins.ts           plugin API
│   ├── push.ts              test pushes, push token, device pushes, deep links
│   ├── topics.ts            push topic subscriptions
│   ├── state.ts             Redux, Zustand, state diffs
│   ├── storage.ts           AsyncStorage, MMKV, custom storage
│   ├── nativeStores.ts      UserDefaults, SharedPreferences, DataStore, SQLite files
│   ├── analytics/           analytics feed and wrappers
│   ├── database/            database adapters and SQL runner
│   ├── layout/              component tree, frames, live pictures, highlight
│   ├── navigation/          React Navigation state
│   ├── network/             XHR inspector, rules, mocks, breakpoints
│   ├── performance/         FPS, JS lag, Hermes heap, React renders
│   ├── query/               query caches: TanStack, RTK, Apollo, SWR, urql, Relay, custom
│   ├── testing/             e2e driver: tap, type, exists, recording
│   └── websocket/           WebSocket frames
└── utils/                   serialization, diffs, globals, React internals
ios/                         Objective-C native module
├── RentgenNative.h/.m       bridge module
├── Cache/                   cache inspector, file kinds
├── Crash/                   signals, NSException, thread stacks
├── Inspect/                 on-device highlight
├── Location/                CLLocationManager with a simulated point
├── Logs/                    OSLogStore reader
├── Metrics/                 frame monitor, CPU/RAM, view counter
└── Push/                    local notification, app delegate delivery, Firebase topics
android/src/main/java/com/rentgen/   Kotlin native module
├── RentgenNativeModule.kt, RentgenNativePackage.kt
├── cache/                   cache inspector, file kinds, sources
├── crash/                   exceptions, ANRs, native crashes
├── inspect/                 on-device highlight
├── location/                mock location providers
├── logs/                    logcat reader
├── metrics/                 frame monitor, process stats, display, views
└── push/                    FirebaseMessagingService and topics by reflection, local notification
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

The SDK is free to use with RentGen under the [RentGen SDK License](LICENSE). Versions before 0.6.0 were released under the Apache License 2.0. Third-party notices are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
