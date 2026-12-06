/** Google Sheets backend. Installation and migration: README.md. */
var ANSWERS = 'Ответы';
var SUMMARY = 'Итого';
var ARCHIVE = 'Удалённые ответы';
var HEADER = ['Когда ответил', 'Имя и фамилия', 'Придёт', 'Напитки', 'ID'];

function doGet() {
  // Never expose guest data or accept passwords through URLs.
  return json({ ok: true, version: 2 });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    var p = (e && e.parameter) || {};
    var action = p.action || 'submit_rsvp';
    if (['submit_rsvp', 'admin_rsvps', 'admin_delete'].indexOf(action) < 0)
      return json({ ok: false, error: 'invalid_action' });
    if (action !== 'submit_rsvp') {
      var secret = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
      if (!secret) return json({ ok: false, error: 'not_configured' });
      if (!p.pass || p.pass !== secret) return json({ ok: false, error: 'wrong_password' });
    }
    lock.waitLock(20000);
    locked = true;
    var ss = spreadsheet();
    var sh = answersSheet(ss);
    var data = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
    if (action === 'admin_rsvps') {
      var rows = data.filter(function(r) { return String(r[1]).trim(); }).map(function(r) {
        return { id: String(r[4]), name: plain(r[1]), attend: r[2] === 'Да',
          drinks: plain(r[3]), updated_at: new Date(r[0]).toISOString() };
      }).sort(function(a, b) { return b.updated_at.localeCompare(a.updated_at); });
      return json({ ok: true, rows: rows });
    }
    if (action === 'admin_delete') {
      var index = data.findIndex(function(r) { return String(r[4]) === String(p.rid); });
      if (index < 0) return json({ ok: false, error: 'not_found' });
      var archive = ss.getSheetByName(ARCHIVE) || ss.insertSheet(ARCHIVE);
      if (!archive.getLastRow()) archive.appendRow(HEADER.concat(['Когда удалён']));
      // Archive first: a deleted answer remains recoverable in the spreadsheet.
      var archived = data[index].slice();
      archived[1] = cell(archived[1]); archived[3] = cell(archived[3]);
      archive.appendRow(archived.concat([new Date()]));
      sh.deleteRow(index + 2);
    } else {
      var name = String(p.name || '').trim().slice(0, 120);
      if (!name || ['yes', 'no'].indexOf(p.attend) < 0)
        return json({ ok: false, error: 'invalid_answer' });
      var drinks = String(p.drinks || '').trim().slice(0, 200);
      var existing = data.findIndex(function(r) { return nameKey(plain(r[1])) === nameKey(name); });
      var id = existing < 0 ? Utilities.getUuid() : data[existing][4];
      var row = [new Date(), cell(name), p.attend === 'no' ? 'Нет' : 'Да', cell(drinks), id];
      if (existing < 0) sh.appendRow(row);
      else sh.getRange(existing + 2, 1, 1, 5).setValues([row]);
    }
    SpreadsheetApp.flush();
    return json({ ok: true });
  } catch (error) {
    // Do not leak spreadsheet identifiers or internal errors to public clients.
    console.error(error);
    return json({ ok: false, error: 'storage_error' });
  } finally {
    if (locked) lock.releaseLock();
  }
}

function spreadsheet() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Run setup in the spreadsheet-bound project first');
  return SpreadsheetApp.openById(id);
}

/** Run manually once in the Apps Script project attached to the target Sheet. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open Apps Script from the target spreadsheet');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  var answers = answersSheet(ss);
  answers.setColumnWidth(1, 220); answers.setColumnWidth(2, 300);
  answers.setColumnWidth(3, 90); answers.setColumnWidth(4, 420);
  summarySheet(ss);
}

function nameKey(s) { return String(s).trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' '); }
// Prevent spreadsheet formulas supplied through public input or CSV imports.
function cell(s) { return /^[=+\-@']/.test(String(s)) ? "'" + s : s; }
function plain(s) { return String(s); }

function answersSheet(ss) {
  var sh = ss.getSheetByName(ANSWERS);
  if (!sh) sh = ss.insertSheet(ANSWERS, 0);
  sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Upgrade the original four-column sheet without losing existing responses.
  if (sh.getLastRow() > 1) {
    var ids = sh.getRange(2, 5, sh.getLastRow() - 1, 1).getValues();
    var changed = false;
    ids.forEach(function(r) { if (!r[0]) { r[0] = Utilities.getUuid(); changed = true; } });
    if (changed) sh.getRange(2, 5, ids.length, 1).setValues(ids);
  }
  return sh;
}

function summarySheet(ss) {
  if (ss.getSheetByName(SUMMARY)) return;
  var sh = ss.insertSheet(SUMMARY);
  var a = "'" + ANSWERS + "'!";
  var russianLocale = ss.getSpreadsheetLocale().slice(0, 2) === 'ru';
  sh.getRange('A1:B9').setValues([
    ['Придут', '=COUNTIF(' + a + 'C2:C,"Да")'],
    ['Не смогут', '=COUNTIF(' + a + 'C2:C,"Нет")'],
    ['Всего ответов', '=COUNTA(' + a + 'B2:B)'], ['', ''],
    ['Напитки (среди тех, кто придёт)', ''],
    ['Вино', '=COUNTIFS(' + a + 'C2:C,"Да",' + a + 'D2:D,"*Вино*")'],
    ['Шампанское', '=COUNTIFS(' + a + 'C2:C,"Да",' + a + 'D2:D,"*Шампанское*")'],
    ['Крепкие напитки', '=COUNTIFS(' + a + 'C2:C,"Да",' + a + 'D2:D,"*Крепкие*")'],
    ['Без алкоголя', '=COUNTIFS(' + a + 'C2:C,"Да",' + a + 'D2:D,"*Без алкоголя*")']
  ].map(function(row) {
    return row.map(function(value) {
      return russianLocale && typeof value === 'string' && value.charAt(0) === '='
        ? value.replace(/,/g, ';') : value;
    });
  }));
  sh.setColumnWidth(1, 300);
}

/**
 * Import Supabase CSV: import it into a separate tab named «Импорт Supabase»
 * (keep the original column names), then run this function manually.
 * Existing answers with a newer updated_at win. Re-running is safe.
 */
function importSupabase() {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = spreadsheet();
    var source = ss.getSheetByName('Импорт Supabase');
    if (!source) throw new Error('Import the Supabase CSV into «Импорт Supabase» first');
    var values = source.getDataRange().getValues();
    var header = values.shift().map(String);
    var cols = ['name', 'attend', 'drinks', 'updated_at'].map(function(k) { return header.indexOf(k); });
    if (cols.some(function(c) { return c < 0; })) throw new Error('Missing CSV columns');
    // Validate every row before writing anything.
    var incoming = values.filter(function(r) { return String(r[cols[0]]).trim(); }).map(function(r) {
      var attend = String(r[cols[1]]).toLowerCase();
      var date = new Date(r[cols[3]]);
      if (['true', 'false', 't', 'f'].indexOf(attend) < 0 || isNaN(date.getTime()))
        throw new Error('Invalid attendance or timestamp in CSV');
      return [date, String(r[cols[0]]).trim(), ['true', 't'].indexOf(attend) >= 0 ? 'Да' : 'Нет', String(r[cols[2]] || '')];
    });
    var sh = answersSheet(ss);
    var rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
    incoming.forEach(function(r) {
      var index = rows.findIndex(function(old) { return nameKey(plain(old[1])) === nameKey(r[1]); });
      if (index >= 0 && new Date(rows[index][0]).getTime() >= r[0].getTime()) return;
      var row = [r[0], r[1], r[2], r[3], index >= 0 ? rows[index][4] : Utilities.getUuid()];
      if (index >= 0) rows[index] = row; else rows.push(row);
    });
    if (rows.length) sh.getRange(2, 1, rows.length, 5).setValues(rows.map(function(r) {
      return [r[0], cell(r[1]), r[2], cell(r[3]), r[4]];
    }));
    SpreadsheetApp.flush();
    console.log('Import complete. Total answers: ' + rows.length);
  } finally { lock.releaseLock(); }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
