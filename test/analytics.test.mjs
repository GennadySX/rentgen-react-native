import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger, tick } from './debugger.mjs';

globalThis.require = (name) => {
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Analytics', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

let marker = 0;

async function mirrored(provider, run) {
  const from = dbg.mark();
  const result = run();
  const done = `done-${marker++}`;
  await result;
  await tick(20);
  rentgen.analytics('marker', done);
  await dbg.next((m) => m.t === 'analytics' && m.name === done, from);
  const seen = dbg.inbox.slice(from).filter((m) => m.t === 'analytics' && m.provider === provider);
  return seen.map((m) => [m.kind, m.name, m.params]);
}

test('Firebase helpers arrive once, as the event Firebase receives', async () => {
  const native = [];
  class Analytics {
    logEvent(name, params) { native.push(name); return Promise.resolve(); }
    logScreenView(params) { return this.logEvent('screen_view', params); }
    logPurchase(params) { return this.logEvent('purchase', params); }
    setUserId(id) { native.push(id); }
    setUserProperty(name, value) { native.push(name); }
  }
  const analytics = rentgen.wrapAnalytics('Firebase', new Analytics());
  const seen = await mirrored('Firebase', () => {
    analytics.logEvent('add_to_cart', { id: 1 });
    analytics.logScreenView({ screen_name: 'Cart' });
    analytics.logPurchase({ value: 10 });
    analytics.setUserId('u1');
    analytics.setUserProperty('plan', 'pro');
  });
  assert.deepEqual(seen, [
    ['event', 'add_to_cart', { id: 1 }],
    ['screen', 'screen_view', { screen_name: 'Cart' }],
    ['revenue', 'purchase', { value: 10 }],
    ['identify', 'u1', null],
    ['user', 'plan', 'pro'],
  ]);
  assert.deepEqual(native, ['add_to_cart', 'screen_view', 'purchase', 'u1', 'plan']);
});

test('Sentry reports errors, messages, transactions and breadcrumbs, even when wrapped before init', async () => {
  let client;
  const hooks = {};
  const Sentry = Object.freeze({ getClient: () => client });
  rentgen.wrapAnalytics('Sentry', Sentry);
  client = { on: (name, cb) => { hooks[name] = cb; } };
  await tick(400);
  const seen = await mirrored('Sentry', () => {
    hooks.beforeSendEvent({ event_id: 'e1', level: 'error', exception: { values: [{ type: 'TypeError', value: 'x is undefined', mechanism: { handled: true } }] } });
    hooks.beforeSendEvent({ event_id: 'e2', level: 'info', message: 'Paid' });
    hooks.beforeSendEvent({ type: 'transaction', transaction: 'Home', start_timestamp: 1, timestamp: 1.25, contexts: { trace: { op: 'navigation', status: 'ok' } } });
    hooks.beforeAddBreadcrumb({ category: 'auth', message: 'signed in', level: 'info' });
    hooks.beforeAddBreadcrumb({ category: 'xhr', data: { url: '/me' } });
    hooks.beforeAddBreadcrumb({ category: 'console', message: 'noise' });
  });
  assert.deepEqual(seen, [
    ['error', 'TypeError: x is undefined', { level: 'error', exceptions: [{ type: 'TypeError', value: 'x is undefined', handled: true }], event_id: 'e1' }],
    ['message', 'Paid', { level: 'info', event_id: 'e2' }],
    ['transaction', 'Home', { op: 'navigation', status: 'ok', durationMs: 250 }],
    ['breadcrumb', 'signed in', { category: 'auth', level: 'info' }],
  ]);
});

test('Amplitude is read through a plugin, so events from named imports are seen', async () => {
  let plugin;
  const track = () => {};
  const amplitude = Object.freeze({ track, add: (p) => { plugin = p; } });
  rentgen.wrapAnalytics('Amplitude', amplitude);
  const seen = await mirrored('Amplitude', async () => {
    const event = { event_type: 'Checkout', event_properties: { total: 12 } };
    assert.equal(await plugin.execute(event), event);
    await plugin.execute({ event_type: '$identify', user_properties: { $set: { plan: 'pro' } } });
    await plugin.execute({ event_type: 'revenue_amount', event_properties: { $price: 5 } });
    await plugin.execute({ event_type: '[Amplitude] Screen Viewed', event_properties: { '[Amplitude] Screen Name': 'Home' } });
  });
  assert.deepEqual(seen, [
    ['event', 'Checkout', { total: 12 }],
    ['identify', 'identify', { $set: { plan: 'pro' } }],
    ['revenue', 'revenue_amount', { $price: 5 }],
    ['screen', '[Amplitude] Screen Viewed', { '[Amplitude] Screen Name': 'Home' }],
  ]);
});

test('AppMetrica static methods are mirrored', async () => {
  class AppMetrica {
    static reportEvent() {}
    static reportError() {}
    static reportUserProfile() {}
    static reportRevenue() {}
    static reportECommerce() {}
    static setUserProfileID() {}
  }
  rentgen.wrapAnalytics('AppMetrica', AppMetrica);
  const seen = await mirrored('AppMetrica', () => {
    AppMetrica.reportEvent('open', { from: 'push' });
    AppMetrica.reportError('checkout', 'declined');
    AppMetrica.reportUserProfile({ attributes: [{ type: 'StringValue', key: 'plan', value: 'pro', ifUndefined: false }, { type: 'BirthDateWithAge', age: 30 }] });
    AppMetrica.reportRevenue({ price: 10, currency: 'USD' });
    AppMetrica.reportECommerce({ ecommerceEvent: 'addCartItemEvent' });
    AppMetrica.setUserProfileID('u1');
  });
  assert.deepEqual(seen, [
    ['event', 'open', { from: 'push' }],
    ['error', 'checkout', { message: 'declined' }],
    ['user', 'reportUserProfile', { plan: 'pro', BirthDateWithAge: 30 }],
    ['revenue', 'reportRevenue', { price: 10, currency: 'USD' }],
    ['event', 'addCartItemEvent', { ecommerceEvent: 'addCartItemEvent' }],
    ['identify', 'u1', null],
  ]);
});

test('AppsFlyer works with positional (v6) and object (v7) arguments', async () => {
  const appsFlyer = rentgen.wrapAnalytics('AppsFlyer', { logEvent: () => {}, setCustomerUserId: () => {}, logAdRevenue: () => {} });
  const seen = await mirrored('AppsFlyer', () => {
    appsFlyer.logEvent('af_login', { method: 'sms' }, () => {}, () => {});
    appsFlyer.logEvent({ eventName: 'af_purchase', eventValues: { af_revenue: 5 } });
    appsFlyer.setCustomerUserId('u1');
    appsFlyer.setCustomerUserId({ customerId: 'u2' });
    appsFlyer.logAdRevenue({ revenue: 0.1 });
  });
  assert.deepEqual(seen, [
    ['event', 'af_login', { method: 'sms' }],
    ['revenue', 'af_purchase', { af_revenue: 5 }],
    ['identify', 'u1', null],
    ['identify', 'u2', null],
    ['revenue', 'logAdRevenue', { revenue: 0.1 }],
  ]);
});

test('Mixpanel people, Adjust, PostHog, Facebook, CleverTap and Braze have their own readers', async () => {
  const people = { set: () => {}, trackCharge: () => {} };
  const mixpanel = rentgen.wrapAnalytics('Mixpanel', { track: () => {}, getPeople: () => people });
  assert.deepEqual(await mirrored('Mixpanel', () => {
    mixpanel.track('Error_alert', { code: 1 });
    mixpanel.getPeople().set('plan', 'pro');
    people.trackCharge(10, { sku: 'a' });
  }), [
    ['event', 'Error_alert', { code: 1 }],
    ['user', 'people.set', { plan: 'pro' }],
    ['revenue', 'people.trackCharge', { amount: 10, properties: { sku: 'a' } }],
  ]);

  const adjust = rentgen.wrapAnalytics('Adjust', { trackEvent: () => {} });
  assert.deepEqual(await mirrored('Adjust', () => {
    adjust.trackEvent({ eventToken: 'abc123', revenue: 5, currency: 'EUR', orderId: null, callbackParameters: ['k', 'v'], partnerParameters: [] });
  }), [['revenue', 'abc123', { revenue: 5, currency: 'EUR', callbackParameters: { k: 'v' } }]]);

  const posthog = rentgen.wrapAnalytics('PostHog', { capture: () => {}, captureException: () => {} });
  const caught = await mirrored('PostHog', () => {
    posthog.capture('signed_up', { plan: 'pro' });
    posthog.captureException(new TypeError('boom'));
  });
  assert.deepEqual(caught[0], ['event', 'signed_up', { plan: 'pro' }]);
  assert.deepEqual(caught[1].slice(0, 2), ['error', 'TypeError: boom']);

  const facebook = rentgen.wrapAnalytics('Facebook', { logEvent: () => {}, logPurchase: () => {} });
  assert.deepEqual(await mirrored('Facebook', () => {
    facebook.logEvent('fb_mobile_add_to_cart', 12, { sku: 'a' });
    facebook.logPurchase(5, 'USD');
  }), [
    ['event', 'fb_mobile_add_to_cart', { valueToSum: 12, sku: 'a' }],
    ['revenue', 'logPurchase', { amount: 5, currency: 'USD' }],
  ]);

  const clevertap = rentgen.wrapAnalytics('CleverTap', { recordEvent: () => {}, onUserLogin: () => {} });
  assert.deepEqual(await mirrored('CleverTap', () => {
    clevertap.recordEvent('Viewed', { id: 1 });
    clevertap.onUserLogin({ Identity: 'u1' });
  }), [['event', 'Viewed', { id: 1 }], ['identify', 'onUserLogin', { Identity: 'u1' }]]);

  const braze = rentgen.wrapAnalytics('Braze', { logCustomEvent: () => {}, logPurchase: () => {} });
  assert.deepEqual(await mirrored('Braze', () => {
    braze.logCustomEvent('opened');
    braze.logPurchase('sku1', '5', 'USD', 1);
  }), [['event', 'opened', null], ['revenue', 'sku1', { price: '5', currency: 'USD', quantity: 1 }]]);
});

test('unknown providers use common method names, and a mirror never breaks the app', async () => {
  const custom = rentgen.wrapAnalytics('MyTracker', { trackEvent: () => 'sent' });
  assert.deepEqual(await mirrored('MyTracker', () => { assert.equal(custom.trackEvent('level_up', { n: 2 }), 'sent'); }), [['event', 'level_up', { n: 2 }]]);

  const throwing = rentgen.wrapAnalytics('Segment', { track: () => { throw new Error('sdk'); } });
  assert.throws(() => throwing.track('x'), /sdk/);

  const warnings = [];
  const warn = console.warn;
  console.warn = (m) => warnings.push(m);
  rentgen.wrapAnalytics('Firebase', Object.freeze({ logEvent: () => {} }));
  console.warn = warn;
  assert.equal(warnings.length, 1);
});
