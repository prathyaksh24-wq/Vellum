const {test}=require('node:test');
const assert=require('node:assert/strict');
const {signInBlocked,signInReturn,electronCookie,importCookies,signedIn}=require('../electron/browser-signin.cjs');

test('only Google\u2019s refusal page starts the sign-in offer, and it returns only to Google',()=>{
  assert.equal(signInBlocked('https://accounts.google.com/v3/signin/rejected?x=1'),true);
  assert.equal(signInBlocked('https://accounts.google.com/v3/signin/identifier'),false);
  assert.equal(signInBlocked('https://accounts.google.com.example.org/v3/signin/rejected'),false);
  assert.equal(signInReturn('https://accounts.google.com/v3/signin/rejected?continue='+encodeURIComponent('https://mail.google.com/a')),'https://mail.google.com/a');
  for(const next of ['https://notgoogle.com/','https://google.com.example.org/','javascript:alert(1)'])
    assert.equal(signInReturn('https://accounts.google.com/v3/signin/rejected?continue='+encodeURIComponent(next)),'https://www.google.com/');
});

test('a sign-in replaces Google cookies and leaves every other site alone',async()=>{
  const removed=[],set=[];
  const target={cookies:{get:async()=>[{name:'SID',domain:'.google.com',path:'/',secure:true},{name:'mine',domain:'example.org',path:'/'}],remove:async(...args)=>removed.push(args),set:async item=>set.push(item)}};
  const cookies=[{name:'SID',value:'v',domain:'.google.com',path:'/',secure:true,expires:2e9},{name:'x',value:'v',domain:'example.org',path:'/'}];
  assert.equal(signedIn(cookies),true);assert.equal(signedIn([cookies[1]]),false);
  assert.equal(await importCookies(target,cookies),1);
  assert.deepEqual(removed,[['https://google.com/','SID']]);
  assert.deepEqual(set.map(item=>item.domain),['.google.com']);
  assert.equal('domain' in electronCookie({name:'__Host-a',value:'1',domain:'accounts.google.com',path:'/',secure:true}),false);
});
