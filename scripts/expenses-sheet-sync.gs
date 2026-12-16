/**
 * Holyweed Work OS <-> Google Sheet expense sync.
 *
 * Paste this into the branch's expense spreadsheet: Extensions > Apps Script.
 * One copy per branch workbook; set BRANCH below for each.
 * Full steps: docs/expenses-google-sheet.md in the holyweed-work-os repo.
 *
 * Every 5 minutes it sends the "Expenses log" tab to the Work OS, which
 * adds new rows typed here, applies edits and deletions made here, and
 * sends back the expenses staff logged in the app, which are appended here.
 */

// ---- Settings -------------------------------------------------------------
const APP_URL = 'https://YOUR-WORK-OS-DOMAIN/api/sheets/expenses'; // your live app address
const BRANCH = 'sathorn'; // 'sathorn' or 'sukhumvit'
const TAB = 'Expenses log';
// The secret is NOT written here: it is saved in Project Settings > Script
// Properties as EXPENSE_SHEET_SECRET (same value as the Vercel env var).
// ---------------------------------------------------------------------------

const HEADER = ['Date', 'Category', 'Amount', 'Description', 'Logged by', 'Source', 'ID'];
const COL_ID = 7;

/** Run once by hand: creates the tab and the 5-minute timer. */
function setup() {
  const sheet = getTab_();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sync')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  sync();
  SpreadsheetApp.getActive().toast('Expense sync is on (every 5 minutes).');
  return sheet.getName();
}

function sync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const secret = PropertiesService.getScriptProperties().getProperty('EXPENSE_SHEET_SECRET');
    if (!secret) throw new Error('Add EXPENSE_SHEET_SECRET in Project Settings > Script Properties.');

    const sheet = getTab_();
    const tz = 'Asia/Bangkok';
    const last = sheet.getLastRow();
    const values = last > 1 ? sheet.getRange(2, 1, last - 1, HEADER.length).getValues() : [];

    const rows = [];
    values.forEach((v, i) => {
      const [date, category, amount, description, loggedBy, , idCell] = v;
      if (date === '' && amount === '' && description === '') return; // empty row
      let id = String(idCell || '').trim();
      if (!id) {
        id = Utilities.getUuid();
        sheet.getRange(i + 2, COL_ID).setValue(id);
        sheet.getRange(i + 2, 6).setValue('Sheet');
      }
      rows.push({
        id: id,
        date: date instanceof Date ? Utilities.formatDate(date, tz, 'yyyy-MM-dd') : String(date).trim(),
        category: String(category),
        amount: amount,
        description: String(description),
        loggedBy: String(loggedBy),
      });
    });

    const res = UrlFetchApp.fetch(APP_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + secret },
      payload: JSON.stringify({ branch: BRANCH, rows: rows }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      throw new Error('Work OS answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
    }
    const out = JSON.parse(res.getContentText());
    (out.append || []).forEach((r) => {
      sheet.appendRow([r.date, r.category, r.amount, r.description, r.loggedBy, 'App', r.id]);
    });
    if ((out.warnings || []).length) console.warn(out.warnings.join('\n'));
    console.log('Synced: +' + out.added + ' new, ' + out.updated + ' edited, ' + out.deleted + ' deleted here; ' +
      (out.append || []).length + ' added from the app.');
  } finally {
    lock.releaseLock();
  }
}

function getTab_() {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(TAB);
  if (!sheet) {
    sheet = ss.insertSheet(TAB);
    sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.getRange('A:A').setNumberFormat('yyyy-mm-dd');
    sheet.getRange('C:C').setNumberFormat('#,##0.00');
    sheet.hideColumns(COL_ID);
  }
  return sheet;
}
