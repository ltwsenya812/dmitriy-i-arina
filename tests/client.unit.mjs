import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const source=html.split('/* ---------- RSVP ---------- */')[1].split('})();')[0];
async function submit(response, {emptyUrl=false}={}) {
  const button={disabled:false,textContent:'Отправить ответ',getBoundingClientRect:()=>({left:0,width:1,top:0})};
  const name={value:'Анна Петрова'};
  const error={hidden:true}, thanks={hidden:true};
  let listener, saved=false, request;
  const form={hidden:false,querySelector:s=>s==='.btn'?button:{value:'yes'},querySelectorAll:()=>[],addEventListener:(_,f)=>{listener=f;}};
  const elements={f:form,nm:name,rsvpErr:error,thanks};
  const ctx=vm.createContext({document:{getElementById:id=>elements[id]},AbortController,URLSearchParams,setTimeout,clearTimeout,
    fetch:async(url,options)=>{request={url,options};if(response instanceof Error)throw response;return {ok:true,json:async()=>response};},
    dust(){},chime(){},localStorage:{setItem(){saved=true;}}});
  vm.runInContext(emptyUrl?source.replace(/var RSVP_URL='[^']*'/,"var RSVP_URL=''"):source,ctx);
  listener({preventDefault(){}});
  await new Promise(resolve=>setTimeout(resolve,0));
  return {button,name,error,thanks,form,saved,request};
}

test('thanks follows explicit storage confirmation and sends a readable POST',async()=>{
  const r=await submit({ok:true});
  assert.equal(r.thanks.hidden,false);assert.equal(r.form.hidden,true);assert.equal(r.saved,true);
  assert.equal(r.request.options.body.get('action'),'submit_rsvp');
  assert.equal(r.request.options.body.get('name'),'Анна Петрова');
  assert.notEqual(r.request.options.mode,'no-cors');
});
test('network and application errors keep the filled form available',async()=>{
  for(const response of [new Error('offline'),{ok:false,error:'storage_error'},{}]) {
    const r=await submit(response);
    assert.equal(r.thanks.hidden,true);assert.equal(r.form.hidden,false);assert.equal(r.saved,false);
    assert.equal(r.error.hidden,false);assert.equal(r.button.disabled,false);assert.equal(r.name.value,'Анна Петрова');
  }
});
test('missing endpoint cannot silently discard the answer',async()=>{
  const r=await submit({ok:true},{emptyUrl:true});
  assert.equal(r.thanks.hidden,true);assert.equal(r.error.hidden,false);assert.equal(r.request,undefined);
});
