import { g } from '../../utils/global';

export interface AnalyticsCall {
  name: string;
  params?: unknown;
  kind?: string;
}

export type CallReader = (args: any[], method: string) => AnalyticsCall | null;
export type EmitCall = (call: AnalyticsCall) => void;

export interface AnalyticsPreset {
  aliases: string[];
  methods?: Record<string, CallReader | null>;
  nested?: (target: any) => { target: any; methods: Record<string, CallReader> } | null;
  attach?: (target: any, emit: EmitCall) => boolean;
}

const isObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object';

const compact = (value: Record<string, unknown>): Record<string, unknown> | undefined => {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    out[key] = v;
  }
  return Object.keys(out).length ? out : undefined;
};

export const call = (kind: string): CallReader => (args, method) => {
  const [first, second] = args;
  return typeof first === 'string' ? { name: first, params: second, kind } : { name: method, params: first, kind };
};

const payload = (kind: string): CallReader => (args, method) => ({ name: method, params: args[0], kind });

const pair = (kind: string): CallReader => ([key, value], method) =>
  isObject(key) ? { name: method, params: key, kind } : { name: String(key), params: value, kind };

const error: CallReader = ([thrown, extra], method) => {
  if (!isObject(thrown)) return { name: thrown === undefined ? method : String(thrown), params: extra, kind: 'error' };
  const name = [thrown.name, thrown.message].filter(Boolean).join(': ') || method;
  return { name, params: compact({ stack: thrown.stack, extra }), kind: 'error' };
};

const flatPairs = (list: unknown): Record<string, unknown> | undefined => {
  if (!Array.isArray(list)) return undefined;
  const out: Record<string, unknown> = {};
  for (let i = 0; i + 1 < list.length; i += 2) out[String(list[i])] = list[i + 1];
  return Object.keys(out).length ? out : undefined;
};

export const GENERIC_METHODS: Record<string, CallReader> = {
  logEvent: call('event'),
  track: call('event'),
  trackEvent: call('event'),
  reportEvent: call('event'),
  recordEvent: call('event'),
  sendEvent: call('event'),
  capture: call('event'),
  logCustomEvent: call('event'),
  logScreenView: call('screen'),
  trackScreenView: call('screen'),
  screen: call('screen'),
  page: call('screen'),
  identify: call('identify'),
  setUserId: call('identify'),
  setUserID: call('identify'),
  alias: call('identify'),
  setUserProperties: call('user'),
  setUserProperty: call('user'),
  group: call('user'),
  logPurchase: call('revenue'),
  logRevenue: call('revenue'),
  revenue: call('revenue'),
};

const REVENUE_EVENTS = ['purchase', 'refund', 'ecommerce_purchase', 'in_app_purchase'];

const firebase: AnalyticsPreset = {
  aliases: ['firebase', 'ga4', 'googleanalytics'],
  methods: {
    logEvent: ([name, params]) => ({
      name: String(name),
      params,
      kind: name === 'screen_view' ? 'screen' : REVENUE_EVENTS.indexOf(name) >= 0 ? 'revenue' : 'event',
    }),
    logScreenView: null,
    logPurchase: null,
    setDefaultEventParameters: payload('user'),
  },
};

const crashlytics: AnalyticsPreset = {
  aliases: ['crashlytics', 'firebasecrashlytics'],
  methods: {
    recordError: ([thrown, name]) => error([thrown, compact({ name })], 'recordError'),
    log: ([message]) => ({ name: String(message), kind: 'breadcrumb' }),
    setAttribute: pair('user'),
    setAttributes: payload('user'),
  },
};

const AMPLITUDE_SCREEN = '[Amplitude] Screen Viewed';

export function readAmplitudeEvent(event: any): AnalyticsCall {
  const type = String(event.event_type);
  if (type === '$identify') return { name: 'identify', params: event.user_properties, kind: 'identify' };
  if (type === '$groupidentify') {
    return { name: 'groupIdentify', params: compact({ groups: event.groups, properties: event.group_properties }), kind: 'user' };
  }
  const kind = type === AMPLITUDE_SCREEN ? 'screen' : type === 'revenue_amount' ? 'revenue' : 'event';
  return { name: type, params: event.event_properties, kind };
}

const amplitude: AnalyticsPreset = {
  aliases: ['amplitude'],
  methods: {
    identify: ([identify]) => ({
      name: 'identify',
      params: isObject(identify) && typeof identify.getUserProperties === 'function' ? identify.getUserProperties() : identify,
      kind: 'identify',
    }),
    logRevenueV2: payload('revenue'),
    setGroup: pair('user'),
  },
  attach: (target, emit) => {
    if (typeof target.add !== 'function' || typeof target.track !== 'function') return false;
    target.add({
      name: 'rentgen',
      type: 'enrichment',
      setup: async () => undefined,
      execute: async (event: any) => {
        emit(readAmplitudeEvent(event));
        return event;
      },
    });
    return true;
  },
};

const profileAttributes = (profile: any): unknown => {
  if (!isObject(profile) || !Array.isArray(profile.attributes)) return profile;
  const out: Record<string, unknown> = {};
  for (const update of profile.attributes) {
    if (!isObject(update)) continue;
    const { type, key, ifUndefined, ...rest } = update;
    const keys = Object.keys(rest);
    out[key || String(type)] = keys.length === 1 ? rest[keys[0]] : keys.length ? rest : null;
  }
  return out;
};

const appmetrica: AnalyticsPreset = {
  aliases: ['appmetrica', 'yandexappmetrica', 'yandexmetrica', 'yandex'],
  methods: {
    reportError: ([identifier, message, reason]) =>
      isObject(message)
        ? error([message, compact({ identifier })], 'reportError')
        : { name: String(identifier), params: compact({ message, reason }), kind: 'error' },
    reportUnhandledException: error,
    reportErrorWithoutIdentifier: ([message, thrown]) => error([thrown, compact({ message })], 'reportErrorWithoutIdentifier'),
    reportUserProfile: ([profile]) => ({ name: 'reportUserProfile', params: profileAttributes(profile), kind: 'user' }),
    setUserProfileID: call('identify'),
    reportRevenue: payload('revenue'),
    reportAdRevenue: payload('revenue'),
    reportECommerce: ([event]) => ({
      name: isObject(event) && typeof event.ecommerceEvent === 'string' ? event.ecommerceEvent : 'reportECommerce',
      params: event,
      kind: isObject(event) && event.ecommerceEvent === 'purchaseEvent' ? 'revenue' : 'event',
    }),
    reportAppOpen: ([deeplink]) => ({ name: 'reportAppOpen', params: compact({ deeplink }), kind: 'event' }),
  },
};

const AF_REVENUE = ['af_purchase', 'af_ad_revenue', 'af_subscribe'];
const appsflyerEvent = (name: unknown, params: unknown): AnalyticsCall => ({
  name: String(name),
  params,
  kind: AF_REVENUE.indexOf(String(name)) >= 0 ? 'revenue' : 'event',
});

const appsflyer: AnalyticsPreset = {
  aliases: ['appsflyer'],
  methods: {
    logEvent: ([first, values]) =>
      isObject(first) ? appsflyerEvent(first.eventName, first.eventValues) : appsflyerEvent(first, values),
    setCustomerUserId: ([id]) => ({ name: String(isObject(id) ? id.customerId : id), kind: 'identify' }),
    setAdditionalData: payload('user'),
    logAdRevenue: payload('revenue'),
    validateAndLogInAppPurchase: payload('revenue'),
    validateAndLogInAppPurchaseV2: payload('revenue'),
    logLocation: ([first, latitude]) => ({
      name: 'logLocation',
      params: isObject(first) ? first : { longitude: first, latitude },
      kind: 'event',
    }),
  },
};

const mixpanel: AnalyticsPreset = {
  aliases: ['mixpanel'],
  methods: {
    trackWithGroups: ([name, properties, groups]) => ({ name: String(name), params: compact({ properties, groups }), kind: 'event' }),
    setGroup: pair('user'),
    addGroup: pair('user'),
    registerSuperProperties: payload('user'),
    registerSuperPropertiesOnce: payload('user'),
  },
  nested: (target) => {
    const people = typeof target.getPeople === 'function' ? target.getPeople() : target.people;
    if (!isObject(people)) return null;
    const update: CallReader = ([key, value], method) => ({
      name: 'people.' + method,
      params: isObject(key) ? key : { [String(key)]: value },
      kind: 'user',
    });
    return {
      target: people,
      methods: {
        set: update,
        setOnce: update,
        increment: update,
        append: update,
        union: update,
        trackCharge: ([amount, properties]) => ({ name: 'people.trackCharge', params: compact({ amount, properties }), kind: 'revenue' }),
      },
    };
  },
};

const posthog: AnalyticsPreset = {
  aliases: ['posthog'],
  methods: {
    captureException: error,
    group: ([type, key, properties]) => ({ name: String(type), params: compact({ key, properties }), kind: 'user' }),
    register: payload('user'),
  },
};

const adjustEvent = (event: any): Record<string, unknown> | undefined => {
  const { callbackParameters, partnerParameters, eventToken, ...rest } = event;
  return compact({ ...rest, callbackParameters: flatPairs(callbackParameters), partnerParameters: flatPairs(partnerParameters) });
};

const adjust: AnalyticsPreset = {
  aliases: ['adjust'],
  methods: {
    trackEvent: ([event]) =>
      isObject(event)
        ? { name: String(event.eventToken), params: adjustEvent(event), kind: typeof event.revenue === 'number' ? 'revenue' : 'event' }
        : { name: String(event), kind: 'event' },
    trackAdRevenue: ([revenue]) => ({
      name: 'trackAdRevenue',
      params: isObject(revenue) ? adjustEvent(revenue) : revenue,
      kind: 'revenue',
    }),
    setExternalUserId: call('identify'),
  },
};

const facebook: AnalyticsPreset = {
  aliases: ['facebook', 'meta', 'fbsdk', 'appeventslogger'],
  methods: {
    logEvent: ([name, first, second]) => {
      const value = typeof first === 'number' ? first : undefined;
      const params = isObject(first) ? first : second;
      return { name: String(name), params: value === undefined ? params : { valueToSum: value, ...params }, kind: 'event' };
    },
    logPurchase: ([amount, currency, params]) => ({ name: 'logPurchase', params: { amount, currency, ...params }, kind: 'revenue' }),
    setUserData: payload('user'),
  },
};

const clevertap: AnalyticsPreset = {
  aliases: ['clevertap'],
  methods: {
    recordScreenView: call('screen'),
    recordChargedEvent: ([details, items]) => ({ name: 'Charged', params: compact({ details, items }), kind: 'revenue' }),
    onUserLogin: payload('identify'),
    profileSet: payload('user'),
  },
};

const braze: AnalyticsPreset = {
  aliases: ['braze', 'appboy'],
  methods: {
    logPurchase: ([product, price, currency, quantity, properties]) => ({
      name: String(product),
      params: compact({ price, currency, quantity, properties }),
      kind: 'revenue',
    }),
    changeUser: call('identify'),
    setCustomUserAttribute: pair('user'),
  },
};

const NOISY_BREADCRUMBS = ['console', 'xhr', 'fetch', 'http'];

export function readSentryEvent(event: any): AnalyticsCall {
  const exceptions: any[] = (event.exception && event.exception.values) || [];
  const last = exceptions[exceptions.length - 1];
  if (event.type === 'transaction') {
    const trace = (event.contexts && event.contexts.trace) || {};
    const duration = Math.round((event.timestamp - event.start_timestamp) * 1000);
    return {
      name: String(event.transaction || 'transaction'),
      params: compact({ op: trace.op, status: trace.status, durationMs: isFinite(duration) ? duration : undefined, tags: event.tags }),
      kind: 'transaction',
    };
  }
  const message = isObject(event.message) ? event.message.formatted || event.message.message : event.message;
  return {
    name: last ? [last.type, last.value].filter(Boolean).join(': ') : String(message || event.type || 'event'),
    params: compact({
      level: event.level,
      message: last ? message : undefined,
      exceptions: exceptions.map((e) => compact({ type: e.type, value: e.value, handled: e.mechanism && e.mechanism.handled })),
      tags: event.tags,
      extra: event.extra,
      user: event.user,
      environment: event.environment,
      release: event.release,
      event_id: event.event_id,
    }),
    kind: last ? 'error' : 'message',
  };
}

const sentryClient = (target: any): any => {
  if (typeof target.getClient === 'function') return target.getClient();
  if (typeof target.getCurrentHub === 'function') return target.getCurrentHub().getClient();
  return undefined;
};

const SENTRY_RETRY_MS = 250;
const SENTRY_RETRIES = 240;

const sentry: AnalyticsPreset = {
  aliases: ['sentry'],
  attach: (target, emit) => {
    if (typeof target.getClient !== 'function' && typeof target.getCurrentHub !== 'function') return false;
    const watch = (): boolean => {
      const client = sentryClient(target);
      if (!client || typeof client.on !== 'function') return false;
      client.on('beforeSendEvent', (event: any) => emit(readSentryEvent(event)));
      client.on('beforeAddBreadcrumb', (crumb: any) => {
        if (NOISY_BREADCRUMBS.indexOf(crumb.category) >= 0) return;
        emit({
          name: String(crumb.message || crumb.category || crumb.type || 'breadcrumb'),
          params: compact({ category: crumb.category, type: crumb.type, level: crumb.level, data: crumb.data }),
          kind: 'breadcrumb',
        });
      });
      return true;
    };
    const retry = (left: number) => {
      let done = true;
      try {
        done = watch();
      } catch (e) {
      }
      if (done || left <= 0) return;
      const timer = g.setTimeout(() => retry(left - 1), SENTRY_RETRY_MS);
      if (timer && typeof timer.unref === 'function') timer.unref();
    };
    retry(SENTRY_RETRIES);
    return true;
  },
};

const PRESETS = [crashlytics, firebase, sentry, amplitude, appmetrica, appsflyer, mixpanel, posthog, adjust, facebook, clevertap, braze];

export function findPreset(provider: string): AnalyticsPreset | undefined {
  const key = provider.toLowerCase().replace(/[^a-z0-9]/g, '');
  return PRESETS.find((p) => p.aliases.indexOf(key) >= 0) || PRESETS.find((p) => p.aliases.some((alias) => key.indexOf(alias) === 0));
}
