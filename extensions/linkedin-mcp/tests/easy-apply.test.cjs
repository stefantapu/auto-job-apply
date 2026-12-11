const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const journal = require('../journal.js');
const { tools, validate, validateTransport, prepareArgs } = require('../mcp/common.cjs');

test('Easy Apply schemas validate nested answers and forbid accidental submission parameters', () => {
  validate('fill_easy_apply',{tabId:7,jobId:'123',stateId:'s',answers:[{fieldId:'f1',value:'Answer'},{fieldId:'f2',value:false}]});
  for (const answers of [[],[{fieldId:'f1',value:42}],[{fieldId:'f1',value:'a',extra:true}]]) assert.throws(()=>validate('fill_easy_apply',{tabId:7,jobId:'123',stateId:'s',answers}));
  assert.throws(()=>validate('advance_easy_apply',{tabId:7,jobId:'123',stateId:'s',action:'submit',confirmSubmit:'yes'}));
  assert.equal(tools.find(tool=>tool.name==='get_easy_apply_form').annotations.readOnlyHint,true);
  assert.equal(tools.find(tool=>tool.name==='advance_easy_apply').annotations.idempotentHint,false);
});

test('upload reads bounded approved local document and strips path from transport', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'aja-document-test-'));
  try {
    const filename=path.join(folder,'CV.pdf'); fs.writeFileSync(filename,'%PDF-1.4 test');
    const args={tabId:7,jobId:'123',stateId:'s',fieldId:'f1',filePath:filename};
    validate('upload_easy_apply_document',args);
    const prepared=prepareArgs('upload_easy_apply_document',args);
    validateTransport('upload_easy_apply_document',prepared);
    assert.equal(prepared.filePath,undefined); assert.equal(prepared.file.name,'CV.pdf');
    assert.equal(Buffer.from(prepared.file.base64,'base64').toString(),'%PDF-1.4 test');
    assert.throws(()=>prepareArgs('upload_easy_apply_document',{...args,filePath:'relative.pdf'}));
    assert.throws(()=>prepareArgs('upload_easy_apply_document',{...args,filePath:path.join(folder,'secret.txt')}));
    fs.writeFileSync(filename,Buffer.alloc(5*1024*1024+1)); assert.throws(()=>prepareArgs('upload_easy_apply_document',args));
  } finally {
    assert.equal(path.dirname(folder),path.resolve(os.tmpdir())); assert.ok(path.basename(folder).startsWith('aja-document-test-'));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});

test('worker persists unknown step once; confirmed submit journals success; preflight can be corrected', async () => {
  const source=fs.readFileSync(require.resolve('../mcp-bridge.js'),'utf8');
  let stored={}, sends=0, mode='lost';
  function worker() {
    const context=vm.createContext({Date,LjtcJournal:journal,chrome:{
      storage:{local:{get:async()=>structuredClone(stored),set:async value=>{stored=structuredClone(value);}}},
      tabs:{get:async()=>({id:7,url:'https://www.linkedin.com/jobs/search/'}),sendMessage:async()=>{sends++;if(mode==='lost')throw Error('lost');if(mode==='invalid')return {ok:false,attempted:false,code:'FORM_CHANGED'};return {ok:true,jobId:'123',applicationSubmitted:true,evidence:'Your application was sent to Example'};}}
    }});
    vm.runInContext(source.slice(source.indexOf('async function executeMcpCommand('),source.indexOf('async function startMcpLoop(')),context);
    return (name,args)=>context.executeMcpCommand({name,args,expiresAt:Date.now()+5000});
  }
  const args={tabId:7,jobId:'123',stateId:'s',action:'submit',confirmSubmit:true};
  await assert.rejects(worker()('advance_easy_apply',args));
  assert.equal((await worker()('advance_easy_apply',args)).code,'OPERATION_ALREADY_ATTEMPTED'); assert.equal(sends,1);
  assert.equal((await worker()('advance_easy_apply',{...args,stateId:'new-state'})).code,'OPERATION_PENDING'); assert.equal(sends,1);
  assert.equal(stored.traversalJournal.jobs['123'].submitted,false);
  const call=worker(); await call('journal_resolve',{tabId:7,jobId:'123',operation:'advance_easy_apply',stateId:'s',evidence:'Native form still present; explicit failure before send confirmed'});
  mode='invalid'; assert.equal((await call('advance_easy_apply',args)).code,'FORM_CHANGED');
  assert.equal(Object.keys(stored.traversalJournal.jobs['123'].operations).length,0);
  mode='success'; assert.equal((await call('advance_easy_apply',args)).applicationSubmitted,true);
  assert.equal(stored.traversalJournal.jobs['123'].submitted,true);
  assert.equal((await worker()('advance_easy_apply',{...args,stateId:'new'})).code,'ALREADY_APPLIED');
  assert.doesNotMatch(JSON.stringify(stored),/base64|answers|filePath/);
});

test('known autocomplete failure preserves same-state guard but permits fresh-state continuation', async () => {
  const source = fs.readFileSync(require.resolve('../mcp-bridge.js'), 'utf8');
  let stored = {}, sends = 0;
  const context = vm.createContext({Date, LjtcJournal: journal, chrome: {
    storage: {local: {get: async () => structuredClone(stored), set: async value => { stored = structuredClone(value); }}},
    tabs: {get: async () => ({id: 7, url: 'https://www.linkedin.com/jobs/search/'}), sendMessage: async (_tab, message) => {
      sends++;
      if (message.name === 'fill_easy_apply') return {ok: false, code: 'AUTOCOMPLETE_SELECTION_REQUIRED', changed: [],
        form: {ok: true, jobId: '123', stateId: 'after-typing'}};
      return {ok: true, jobId: '123', form: {ok: true, stateId: 'next-step'}};
    }}
  }});
  vm.runInContext(source.slice(source.indexOf('async function executeMcpCommand('), source.indexOf('async function startMcpLoop(')), context);
  const call = (name, args) => context.executeMcpCommand({name, args, expiresAt: Date.now() + 5000});
  const args = {tabId: 7, jobId: '123', stateId: 'before-typing', answers: [{fieldId: 'city', value: 'Munich'}]};
  assert.equal((await call('fill_easy_apply', args)).code, 'AUTOCOMPLETE_SELECTION_REQUIRED');
  assert.equal((await call('fill_easy_apply', args)).code, 'OPERATION_ALREADY_ATTEMPTED');
  assert.equal(sends, 1, 'same stale fill must not replay');
  const result = await call('advance_easy_apply', {tabId: 7, jobId: '123', stateId: 'selected-city', action: 'next'});
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(sends, 2, 'observed fresh state can continue after manual city selection');
  assert.equal(stored.traversalJournal.jobs['123'].submitted, false);
});

test('native DOM multi-step, file, autocomplete, identity and submission scenarios in isolated headless Chromium', {timeout:45000}, t => {
  const browser=process.env.AJA_TEST_CHROMIUM || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe'
  ].find(filename=>fs.existsSync(filename));
  if (!browser) { t.skip('Set AJA_TEST_CHROMIUM to run native DOM scenarios'); return; }
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'aja-browser-test-'));
  try {
    const result=spawnSync(browser,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,
      '--disable-background-networking','--disable-component-update','--dump-dom','--virtual-time-budget=5000',pathToFileURL(path.join(__dirname,'easy-apply-browser.html')).href],
      {encoding:'utf8',timeout:35000,windowsHide:true,maxBuffer:2*1024*1024});
    assert.ifError(result.error); assert.equal(result.status,0,result.stderr);
    const encoded=result.stdout.match(/<pre id="results">([\s\S]*?)<\/pre>/)?.[1];
    assert.ok(encoded,'Missing DOM results');
    const parsed=JSON.parse(encoded.replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'));
    assert.equal(parsed.ok,true,JSON.stringify(parsed)); assert.equal(parsed.tests.length,10);
  } finally {
    assert.equal(path.dirname(profile),path.resolve(os.tmpdir())); assert.ok(path.basename(profile).startsWith('aja-browser-test-'));
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  }
});
