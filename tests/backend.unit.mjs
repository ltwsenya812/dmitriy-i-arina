import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

// Model the Sheets APIs used by the backend, including literal text escaping.
function backend() {
  const sheets = new Map(), props = new Map([['ADMIN_PASSWORD', 'test'], ['SPREADSHEET_ID', 'sheet']]);
  let ids = 0, locked = false;
  class Sheet {
    rows = [];
    getLastRow() { return this.rows.length; }
    appendRow(row) { this.rows.push(row.map(v => typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v)); }
    deleteRow(row) { this.rows.splice(row - 1, 1); }
    getRange(row, col, count, width) {
      const self = this;
      return {
        getValues() { return Array.from({length:count}, (_, i) => Array.from({length:width}, (_, j) => self.rows[row + i - 1]?.[col + j - 1] ?? '')); },
        setValues(values) { values.forEach((r, i) => r.forEach((v, j) => {
          self.rows[row + i - 1] ??= [];
          self.rows[row + i - 1][col + j - 1] = typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v;
        })); return this; },
        setFontWeight() { return this; }
      };
    }
    getDataRange() { return {getValues: () => this.rows.map(r => [...r])}; }
    setFrozenRows() {}
    setColumnWidth() {}
  }
  const ss = {getSheetByName:n => sheets.get(n), insertSheet:n => {const s = new Sheet();sheets.set(n,s);return s;}};
  const ctx = vm.createContext({console, PropertiesService:{getScriptProperties:() => ({getProperty:k => props.get(k)})},
    LockService:{getScriptLock:() => ({waitLock:() => {assert.equal(locked,false);locked=true;},releaseLock:() => {locked=false;}})},
    SpreadsheetApp:{openById:() => ss, flush(){}}, Utilities:{getUuid:() => `id-${++ids}`},
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text => ({text,setMimeType(){return this;}})}});
  vm.runInContext(fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = p => JSON.parse(ctx.doPost({parameter:p}).text);
  return {ctx, sheets, ss, post, props};
}

test('unauthorized reads and deletes never open the spreadsheet', () => {
  const b = backend();
  assert.equal(b.post({action:'admin_rsvps',pass:'wrong'}).error,'wrong_password');
  assert.equal(b.post({action:'admin_delete',rid:'1'}).error,'wrong_password');
  assert.equal(b.sheets.size,0);
  assert.deepEqual(JSON.parse(b.ctx.doGet().text),{ok:true,version:2});
});
test('submission validation, normalized upsert and stable ID deletion', () => {
  const b = backend();
  assert.equal(b.post({name:'',attend:'yes'}).ok,false);
  assert.equal(b.post({name:'Анна',attend:'maybe'}).ok,false);
  assert.equal(b.post({name:' Алёна  Иванова ',attend:'yes',drinks:'Вино'}).ok,true);
  const first = b.post({action:'admin_rsvps',pass:'test'}).rows[0];
  assert.equal(first.attend,true);
  assert.equal(b.post({name:'АЛЕНА Иванова',attend:'no',drinks:''}).ok,true);
  const rows = b.post({action:'admin_rsvps',pass:'test'}).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,first.id);
  assert.equal(rows[0].attend,false);
  assert.equal(b.post({action:'admin_delete',pass:'test',rid:first.id}).ok,true);
  assert.equal(b.post({action:'admin_rsvps',pass:'test'}).rows.length,0);
  assert.equal(b.sheets.get('Удалённые ответы').rows.length,2);
});
test('four-column Google sheet is upgraded without losing the answer', () => {
  const b=backend(); const sh=b.ss.insertSheet('Ответы');
  sh.rows=[['date','name','attend','drinks'],[new Date('2026-01-01'),'Гость','Да','Вино']];
  const rows=b.post({action:'admin_rsvps',pass:'test'}).rows;
  assert.equal(rows.length,1); assert.equal(rows[0].name,'Гость'); assert.ok(rows[0].id);
});
test('CSV import preserves timestamps, newest responses and is repeatable', () => {
  const b=backend();
  b.post({name:'Анна',attend:'yes'});
  const sh=b.ss.insertSheet('Импорт Supabase');
  sh.rows=[['name','attend','drinks','updated_at'],['Анна',false,'','2020-01-01T10:00:00Z'],['Борис',true,'Вино','2020-01-01T11:00:00Z']];
  b.ctx.importSupabase(); b.ctx.importSupabase();
  const rows=b.post({action:'admin_rsvps',pass:'test'}).rows;
  assert.equal(rows.length,2);
  assert.equal(rows.find(r=>r.name==='Анна').attend,true);
  assert.equal(rows.find(r=>r.name==='Борис').updated_at,'2020-01-01T11:00:00.000Z');
  sh.rows.push(['Ошибка','invalid','','bad']);
  assert.throws(()=>b.ctx.importSupabase(),/Invalid/);
  assert.equal(b.post({action:'admin_rsvps',pass:'test'}).rows.length,2);
});
