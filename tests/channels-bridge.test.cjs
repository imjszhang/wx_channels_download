const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '../pkg/scraper/wxchannels/inject', name), 'utf8');
test('split API exports merge without dropping history or method receiver', () => {
  const source = read('channels.utils.js');
  let loaded;
  const context = vm.createContext({WXU:{onAPILoaded(fn){loaded=fn},onUtilsLoaded(){}}});
  const start = source.indexOf('  var WXAPI = {}');
  const end = source.indexOf('  WXU.onUtilsLoaded', start);
  vm.runInContext(source.slice(start, end), context);
  loaded({history:{value:42, finderGetPlayHistory(){return this.value}}});
  loaded({follow:{finderGetFollowList(){return 'follow'}}});
  loaded({value:7, finderSearch(){return this.value}});
  assert.equal(context.WXAPI4.finderGetPlayHistory(),42);
  assert.equal(context.WXAPI4.finderGetFollowList(),'follow');
  assert.equal(context.WXAPI2.finderSearch(),7);
  loaded({interaction:{finderGetInteractionedFeedList(){}}});
  assert.equal(context.WXAPI4.finderGetPlayHistory(),42);
});
function bridge(api={}, getFinderUsername) {
  const sent=[]; const timers=new Map(); let timerId=0, socket;
  const log=new Proxy({}, {get:()=>()=>log});
  class Socket {
    static OPEN=1;
    constructor(){socket=this;this.readyState=1}
    send(body){sent.push(JSON.parse(body))}
  }
  const ctx=vm.createContext({ChannelsEnv:{get:()=>''},__wx_username:'test',
    WXU:{API2:api,API4:api,getFinderUsername,onInit(){},parseJSON:s=>[null,JSON.parse(s)],log},
    WebSocket:Socket,console:{log(){}},
    setTimeout(fn,ms){const id=++timerId;timers.set(id,{fn,ms});return id},clearTimeout(id){timers.delete(id)}});
  vm.runInContext(read('channels.ws.js'),ctx);
  socket.onopen();
  return {sent,timers,call(key='contact_list'){socket.onmessage({data:JSON.stringify({type:'api_call',data:{id:'request-1',key:'key:channels:'+key,data:{keyword:'test'}}})})}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('missing search API returns a correlated actionable error',async()=>{
  const b=bridge();b.call();await tick();
  assert.equal(b.sent.length,1);assert.equal(b.sent[0].id,'request-1');
  assert.equal(b.sent[0].data.errCode,1011);assert.match(b.sent[0].data.errMsg,/搜索接口尚未加载/);
});
test('rejected searches return errors instead of leaving requests unanswered',async()=>{
  const b=bridge({finderSearch:async()=>{throw new Error('upstream rejected')}});b.call();await tick();
  assert.equal(b.sent.length,1);assert.equal(b.sent[0].data.errMsg,'upstream rejected');
});
test('successful search preserves the upstream response',async()=>{
  const b=bridge({finderSearch:async()=>({errCode:0,data:{infoList:[{id:'one'}]}})});b.call();await tick();
  assert.equal(b.sent.length,1);assert.equal(b.sent[0].data.data.infoList[0].id,'one');
});
test('stalled search times out before Go deadline and ignores late response',async()=>{
  let resolve;const b=bridge({finderSearch:()=>new Promise(r=>resolve=r)});b.call();await tick();
  const timer=[...b.timers.values()].find(t=>t.ms===18000);assert.ok(timer);timer.fn();await tick();
  assert.equal(b.sent.length,1);assert.match(b.sent[0].data.errMsg,/超时/);
  resolve({errCode:0,data:{infoList:[]}});await tick();assert.equal(b.sent.length,1);
});
test('history works when available and reports missing API clearly',async()=>{
  const b=bridge({finderGetPlayHistory:async()=>({errCode:0,data:{object:[]}})});b.call('play_history');await tick();assert.equal(b.sent[0].data.errCode,0);
  const missing=bridge();missing.call('play_history');await tick();assert.match(missing.sent[0].data.errMsg,/观看历史接口尚未加载/);
});

function identityRegistry() {
  const source = read('channels.utils.js');
  let loaded, init;
  const context = vm.createContext({__wx_username:'',WXU:{onAPILoaded(fn){loaded=fn},onInit(fn){init=fn}}});
  const start = source.indexOf('  var WXAPI = {}');
  const end = source.indexOf('  WXU.onUtilsLoaded', start);
  vm.runInContext(source.slice(start,end),context);
  const initStart=source.lastIndexOf('  WXU.onInit(');
  const initEnd=source.indexOf('\n  });',initStart)+'\n  });'.length;
  vm.runInContext(source.slice(initStart,initEnd),context);
  return {loaded,init,username:()=>context.WXU.getFinderUsername()};
}
test('active identity follows Pinia alias changes while old and new init responses remain supported',()=>{
  const r=identityRegistry();
  r.init({mainFinderUsername:'legacy'});assert.equal(r.username(),'legacy');
  r.init({wxUsernameForH5:'wechat',myacct:[{username:'finder'}]});assert.equal(r.username(),'wechat');
  const store={currentAlias:{username:'wechat'}};
  r.loaded({useMeStore:()=>store});assert.equal(r.username(),'wechat');
  store.currentAlias={username:'finder'};assert.equal(r.username(),'finder');
  r.loaded({useMeStore:()=>{throw new Error('Pinia not ready')}});assert.equal(r.username(),'wechat');
  r.init({myacct:[{username:'account-only'}]});assert.equal(r.username(),'account-only');
});
test('history uses the current identity for every call and rejects an uninitialized identity',async()=>{
  let current='wechat';const payloads=[];
  const b=bridge({finderGetPlayHistory:async p=>{payloads.push(p);return {errCode:0,data:{objects:[]}}}},()=>current);
  b.call('play_history');await tick();assert.equal(payloads[0].finderUsername,'wechat');
  current='finder';b.call('play_history');await tick();assert.equal(payloads[1].finderUsername,'finder');
  current='';b.call('play_history');await tick();assert.equal(payloads.length,2);assert.match(b.sent[2].data.errMsg,/账号信息尚未初始化/);
});
