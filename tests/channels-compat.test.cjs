const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../pkg/scraper/wxchannels/inject/channels.compat.js'), 'utf8');

function fixture(pathname = '/finder-preview/pages/sph', ready = true) {
  const calls = [], events = {};
  const original = function (...args) { calls.push({ receiver: this, args }); return 'native-result'; };
  const bridge = { invoke: original };
  const window = { location: { pathname } };
  if (ready) window.WeixinJSBridge = bridge;
  const context = vm.createContext({ window, URL, document: { addEventListener(name, fn) { (events[name] ||= []).push(fn); } } });
  const run = () => vm.runInContext(source, context);
  run();
  return { window, bridge, original, calls, run, ready() { window.WeixinJSBridge = bridge; for (const fn of events.WeixinJSBridgeReady || []) fn(); } };
}

test('share preview requests official web fallback and preserves call semantics', () => {
  const f = fixture();
  const callback = () => {}, extra = {};
  const params = Object.freeze({ url: 'https://channels.weixin.qq.com/web/pages/feed?eid=abc&x=1#video', type: 'FinderFeed', id: 'FinderFeed', closeWindow: true });
  assert.equal(f.bridge.invoke('openUrlWithExtraWebview', params, callback, extra), 'native-result');
  const call = f.calls[0];
  assert.equal(call.receiver, f.bridge);
  assert.equal(call.args[2], callback);
  assert.equal(call.args[3], extra);
  assert.equal(call.args[1].type, params.type);
  assert.equal(call.args[1].id, params.id);
  assert.equal(call.args[1].closeWindow, true);
  const u = new URL(call.args[1].url);
  assert.equal(u.searchParams.get('skipLiteApp'), '1');
  assert.equal(u.searchParams.get('eid'), 'abc');
  assert.equal(u.hash, '#video');
  assert.equal(params.url.includes('skipLiteApp'), false);
});

test('late bridge readiness and repeated script execution wrap only once', () => {
  const f = fixture('/finder-preview/pages/sph', false);
  assert.equal(f.window.WeixinJSBridge, undefined);
  f.ready();
  const installed = f.bridge.invoke;
  f.run(); f.ready();
  assert.equal(f.bridge.invoke, installed);
  f.bridge.invoke('openUrlWithExtraWebview', { url: 'https://channels.weixin.qq.com/web/pages/home?skipLiteApp=0' });
  assert.equal(f.calls.length, 1);
  assert.equal(new URL(f.calls[0].args[1].url).search, '?skipLiteApp=1');
});

test('non-target APIs and URLs retain the exact parameter object', () => {
  const f = fixture();
  for (const [name, url] of [
    ['openFinderView', 'https://channels.weixin.qq.com/web/pages/feed'],
    ['openUrlWithExtraWebview', 'not a URL'],
    ['openUrlWithExtraWebview', '/web/pages/home'],
    ['openUrlWithExtraWebview', 'https://channels.weixin.qq.com.evil.test/web/pages/home'],
    ['openUrlWithExtraWebview', 'https://channels.weixin.qq.com:8080/web/pages/home'],
    ['openUrlWithExtraWebview', 'http://channels.weixin.qq.com/web/pages/home'],
    ['openUrlWithExtraWebview', 'https://channels.weixin.qq.com/platform/post/create'],
  ]) {
    const params = { url };
    f.bridge.invoke(name, params);
    assert.equal(f.calls.at(-1).args[1], params);
  }
  f.bridge.invoke('openUrlWithExtraWebview');
  assert.equal(f.calls.at(-1).args.length, 1);
});

test('ordinary pages and immutable native bridges are left alone', () => {
  const f = fixture('/web/pages/home');
  assert.equal(f.bridge.invoke, f.original);
  const frozen = fixture('/finder-preview/pages/sph', false);
  Object.freeze(frozen.bridge);
  assert.doesNotThrow(() => frozen.ready());
  assert.equal(frozen.bridge.invoke, frozen.original);
});
