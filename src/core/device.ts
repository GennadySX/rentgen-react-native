import { VERSION } from '../constants';
import type { Message } from '../types';

declare const require: (name: string) => any;

export function reactNative(): any {
  try {
    return require('react-native');
  } catch (e) {
    return null;
  }
}

export function nativeModule(): any {
  const RN = reactNative();
  return RN && RN.NativeModules ? RN.NativeModules.RentgenNative : null;
}

export function detectHost(): string {
  try {
    const RN = reactNative();
    const sc = RN && RN.NativeModules ? RN.NativeModules.SourceCode : null;
    const constants = sc && typeof sc.getConstants === 'function' ? sc.getConstants() : null;
    const url: string | undefined = (constants && constants.scriptURL) || (sc && sc.scriptURL);
    if (url) {
      const m = /^https?:\/\/([^:/]+)/.exec(url);
      if (m && m[1]) return m[1];
    }
  } catch (e) {
  }
  return 'localhost';
}

export function launchPort(): number | null {
  try {
    const RN = reactNative();
    if (!RN || !RN.Platform || RN.Platform.OS !== 'ios' || !RN.Settings) return null;
    const port = Number(RN.Settings.get('RentgenPort'));
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch (e) {
    return null;
  }
}

export function canCaptureLayout(): boolean {
  const native = nativeModule();
  return !!native && typeof native.captureLayout === 'function';
}

export function hello(appName: string | undefined): Message {
  const RN = reactNative();
  const platform = RN && RN.Platform ? RN.Platform : null;
  const constants = platform && platform.constants ? platform.constants : {};
  const v = constants.reactNativeVersion;
  return {
    t: 'hello',
    client: VERSION,
    app: appName || 'React Native',
    platform: platform ? platform.OS : '',
    os: platform ? String(platform.Version) : '',
    device: constants.Model || constants.Brand || (platform && platform.OS === 'ios' ? (constants.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone') : ''),
    rn: v ? v.major + '.' + v.minor + '.' + v.patch : '',
    caps: canCaptureLayout() ? ['layout.capture'] : [],
  };
}
