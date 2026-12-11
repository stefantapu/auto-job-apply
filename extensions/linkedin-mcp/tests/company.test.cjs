const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness({redirect=false,fail=false}={}) {
  const operations=[]; let url;
  const context=vm.createContext({URL,Date,Promise,setTimeout:fn=>{fn();},chrome:{tabs:{
    create:async options=>{operations.push(['create',options]);url=options.url;return {id:9};},
    update:async(id,options)=>{url=options.url;operations.push(['update',id,options]);},
    get:async()=>({id:9,status:'complete',url:redirect?'https://www.linkedin.com/login':url}),
    remove:async id=>{operations.push(['remove',id]);}
  },scripting:{executeScript:async()=>{if(fail)throw Error('injection failed');return [{result:{ok:true,url,name:'Example',text:'Real company text',references:[]}}];}}}});
  vm.runInContext(fs.readFileSync(require.resolve('../company.js'),'utf8'),context);
  return {operations,read:(url='https://www.linkedin.com/company/example/',posts=false)=>context.readLinkedInCompany(url,posts,Date.now()+10000)};
}
test('company reading uses inactive own tab, bounded about/posts, closes it',async()=>{
  const page=harness();const result=await page.read(undefined,true);
  assert.equal(result.ok,true);assert.equal(result.sections.about.text,'Real company text');assert.equal(result.sections.posts.ok,true);
  assert.equal(page.operations[0][1].active,false);
  assert.deepEqual(page.operations.at(-1),['remove',9]);
  assert.equal(page.operations.filter(item=>item[0]==='update').length,1);
});
test('company refuses foreign URLs, reports redirects, closes tab even on injection failure',async()=>{
  const invalid=harness(); assert.equal((await invalid.read('https://evil.test/company/example/')).code,'INVALID_COMPANY_URL');assert.equal(invalid.operations.length,0);
  const redirected=harness({redirect:true});assert.equal((await redirected.read()).ok,false);assert.deepEqual(redirected.operations.at(-1),['remove',9]);
  const broken=harness({fail:true});await assert.rejects(broken.read());assert.deepEqual(broken.operations.at(-1),['remove',9]);
});
