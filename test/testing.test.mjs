import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startDebugger, tick } from './debugger.mjs';

const created = [];
const React = { createElement: (type, props, ...children) => { created.push(props); return { type, props, children }; } };
const runtime = { jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }) };
globalThis.require = (name) => {
  if (name === 'react') return React;
  if (name === 'react/jsx-runtime') return runtime;
  throw new Error('no ' + name);
};

const { default: rentgen } = await import('../src/index.ts');

let dbg;
const calls = [];

before(async () => {
  dbg = await startDebugger();
  rentgen.connect({ name: 'Testing', host: '127.0.0.1', port: dbg.port, force: true, console: false, network: false });
  await dbg.next((m) => m.t === 'hello');
  const textHost = { tag: 5, type: 'RCTSinglelineTextInputView', memoizedProps: { testID: 'email' }, child: null, sibling: null };
  const input = { tag: 11, type: { render: function TextInput() {} }, memoizedProps: { testID: 'email', onChangeText: (t) => calls.push(['change', t]), onSubmitEditing: (e) => calls.push(['submit', e.nativeEvent.text]) }, child: textHost, sibling: null };
  textHost.return = input;
  const hostView = { tag: 5, type: 'RCTView', memoizedProps: { testID: 'buy' }, child: null, sibling: input };
  function Pressable() {}
  const pressable = { tag: 0, type: Pressable, memoizedProps: { testID: 'buy', onPress: (e) => calls.push(['press', e.nativeEvent.testID]) }, child: hostView, sibling: null };
  hostView.return = pressable;
  input.return = pressable;
  const failing = { tag: 0, type: Pressable, memoizedProps: { testID: 'broken', onPress: () => { throw new Error('boom'); } }, child: null, sibling: null };
  pressable.sibling = failing;
  failing.sibling = { tag: 0, type: Pressable, memoizedProps: { testID: 'slow', onPress: () => new Promise(() => {}) }, child: null, sibling: null };
  const late = { tag: 0, type: Pressable, memoizedProps: { testID: 'late', onChangeText: () => setTimeout(() => {
    calls.push(['rendered']);
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot(1, { current: { tag: 3, child: pressable } });
  }, 120) }, child: null, sibling: null };
  failing.sibling.sibling = late;
  globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot(1, { current: { tag: 3, child: pressable } });
});

after(async () => {
  await dbg.close();
  setTimeout(() => process.exit(0), 50).unref();
});

const result = (id) => dbg.next((m) => m.t === 'test.result' && m.id === id);

test('test.tap calls the nearest onPress of the testID', async () => {
  dbg.send({ t: 'test.tap', id: 't1', testID: 'buy' });
  const r = await result('t1');
  assert.equal(r.ok, true);
  assert.deepEqual(calls.at(-1), ['press', 'buy']);
});

test('test.tap reports a missing testID and a throwing handler', async () => {
  dbg.send({ t: 'test.tap', id: 't2', testID: 'nope' });
  const missing = await result('t2');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /not found/);
  dbg.send({ t: 'test.tap', id: 't3', testID: 'broken' });
  const thrown = await result('t3');
  assert.equal(thrown.ok, false);
  assert.match(thrown.error, /boom/);
});

test('test.tap answers while a slow handler is still running', async () => {
  dbg.send({ t: 'test.tap', id: 't7', testID: 'slow' });
  assert.equal((await dbg.next((m) => m.t === 'test.result' && m.id === 't7', 0, 3000)).ok, true);
});

test('test.type calls onChangeText and optionally onSubmitEditing', async () => {
  calls.length = 0;
  dbg.send({ t: 'test.type', id: 't4', testID: 'email', text: 'ann@test.io', submit: true });
  const r = await result('t4');
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [['change', 'ann@test.io'], ['submit', 'ann@test.io']]);
});

test('test.type answers after React has rendered the change', async () => {
  calls.length = 0;
  dbg.send({ t: 'test.type', id: 't8', testID: 'late', text: 'x' });
  assert.equal((await result('t8')).ok, true);
  assert.deepEqual(calls, [['rendered']]);
});

test('test.exists answers whether a testID is on screen', async () => {
  dbg.send({ t: 'test.exists', id: 't5', testID: 'email' });
  assert.equal((await result('t5')).ok, true);
  dbg.send({ t: 'test.exists', id: 't6', testID: 'ghost' });
  assert.equal((await result('t6')).ok, false);
});

test('recording reports taps and typing on elements with a testID', async () => {
  const onPress = () => 'pressed';
  const onChangeText = () => {};
  const button = React.createElement('Button', { testID: 'save', onPress });
  const field = runtime.jsx('TextInput', { testID: 'name', onChangeText });
  const plain = React.createElement('Button', { onPress });
  assert.equal(plain.props.onPress, onPress);
  assert.notEqual(button.props.onPress, onPress);
  assert.equal(React.createElement('Button', { testID: 'save', onPress }).props.onPress, button.props.onPress);
  let from = dbg.mark();
  button.props.onPress();
  await tick(60);
  assert.equal(dbg.inbox.slice(from).filter((m) => m.t === 'test.event').length, 0);
  dbg.send({ t: 'test.record', on: true });
  await tick();
  from = dbg.mark();
  assert.equal(button.props.onPress(), 'pressed');
  field.props.onChangeText('Bo');
  const tap = await dbg.next((m) => m.t === 'test.event' && m.kind === 'tap', from);
  assert.equal(tap.testID, 'save');
  const typed = await dbg.next((m) => m.t === 'test.event' && m.kind === 'type', from);
  assert.deepEqual([typed.testID, typed.text], ['name', 'Bo']);
  dbg.send({ t: 'test.record', on: false });
  await tick();
  from = dbg.mark();
  button.props.onPress();
  await tick(60);
  assert.equal(dbg.inbox.slice(from).filter((m) => m.t === 'test.event').length, 0);
});
