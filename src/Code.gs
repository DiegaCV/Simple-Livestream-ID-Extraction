/**
 * Simple Livestream ID Extraction
 * Google Apps Script web app + bookmarklet that logs Shopee Live / TikTok LIVE session IDs
 * to a Google Sheet, so sessions can be attributed per host/brand when several people
 * stream from one account.
 *
 * How it works:
 *  - Opening the web app URL with no parameters shows the install page (bookmarklet button).
 *  - The bookmarklet opens this web app with ?p=<platform>&id=<sessionId>&u=<pageUrl>.
 *  - The operator confirms brand + host and clicks "Log session"; one row is appended.
 */

const CONFIG = {
  SPREADSHEET_ID: 'YOUR_SPREADSHEET_ID', // the long ID in your Google Sheet URL
  LOG_TAB: 'Session_ID_Log',
  BRAND_TAB: 'Logger_Brands',   // column A: brand names (optional, feeds the brand picker)
  HOST_TAB: 'Logger_Hosts',     // column A: host name, column B: operator email (optional)
  DUPLICATE_WINDOW_HOURS: 3,    // same session + same host inside this window = possible duplicate
  TIMEZONE: 'Asia/Jakarta',     // IANA timezone used for timestamps
  UTC_OFFSET_HOURS: 7           // must match TIMEZONE (no DST handling)
};

const LOG_HEADERS = [
  'Logged At', 'Platform', 'Session ID', 'ID Check', 'Brand', 'Host',
  'Operator Email', 'Note', 'Page URL', 'Duplicate Flag'
];

// Observed formats: TikTok room_id = 19 digits starting with 7; Shopee = 9 digits (allow 10 for future growth).
const ID_RULES = { TikTok: /^7\d{18}$/, Shopee: /^\d{9,10}$/ };

/** Run once from the editor to create the tabs. */
function setup() {
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const log = ss.getSheetByName(CONFIG.LOG_TAB) || ss.insertSheet(CONFIG.LOG_TAB);
  if (log.getLastRow() === 0) {
    log.appendRow(LOG_HEADERS);
    log.setFrozenRows(1);
    log.getRange('C:C').setNumberFormat('@'); // keep 19-digit IDs as text (no scientific notation / rounding)
  }
  const brands = ss.getSheetByName(CONFIG.BRAND_TAB) || ss.insertSheet(CONFIG.BRAND_TAB);
  if (brands.getLastRow() === 0) brands.appendRow(['Brand']);
  const hosts = ss.getSheetByName(CONFIG.HOST_TAB) || ss.insertSheet(CONFIG.HOST_TAB);
  if (hosts.getLastRow() === 0) hosts.appendRow(['Host', 'Operator Email']);
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!p.id) return renderInstallPage_();
  const t = HtmlService.createTemplateFromFile('Form');
  t.ctx = JSON.stringify(buildContext_(p)).replace(/</g, '\\u003c');
  return t.evaluate()
    .setTitle('Log livestream session')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function buildContext_(p) {
  const platform = p.p === 'TikTok' || p.p === 'Shopee' ? p.p : '';
  const id = String(p.id || '').replace(/\D/g, '');
  const email = Session.getActiveUser().getEmail() || '';
  const rows = readLog_();

  // Brand default: whoever logged this session before already named the brand.
  const sameSession = rows.filter(r => r.platform === platform && r.id === id);
  const mine = rows.filter(r => email && r.email === email);
  const mappedHost = lookupHostByEmail_(email);

  return {
    platform, id,
    url: String(p.u || '').slice(0, 500),
    email,
    idCheck: checkId_(platform, id),
    brands: readColumn_(CONFIG.BRAND_TAB),
    hosts: readColumn_(CONFIG.HOST_TAB),
    defaultBrand: (sameSession[sameSession.length - 1] || mine[mine.length - 1] || {}).brand || '',
    defaultHost: mappedHost || (mine[mine.length - 1] || {}).host || '',
    previous: sameSession.slice(-3).map(r => ({ at: r.at, host: r.host, brand: r.brand }))
  };
}

/** Called from the form via google.script.run */
function submitLog(payload) {
  const platform = payload.platform;
  const id = String(payload.id || '').replace(/\D/g, '');
  const brand = String(payload.brand || '').trim();
  const host = String(payload.host || '').trim();
  if (!ID_RULES[platform]) throw new Error('Unknown platform. Open the bookmark from a Shopee Live or TikTok LIVE dashboard.');
  if (!id) throw new Error('No session ID received.');
  if (!brand || !host) throw new Error('Brand and host are both required.');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const now = new Date();
    const windowMs = CONFIG.DUPLICATE_WINDOW_HOURS * 3600 * 1000;
    const dup = readLog_().filter(r =>
      r.platform === platform && r.id === id && r.host.toLowerCase() === host.toLowerCase() &&
      r.ts && (now - r.ts) < windowMs
    ).pop();

    if (dup && !payload.confirmDuplicate) {
      return { status: 'duplicate', previousAt: dup.at };
    }

    const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.LOG_TAB);
    const at = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
    sheet.appendRow([
      at, platform, "'" + id, checkId_(platform, id), brand, host,
      Session.getActiveUser().getEmail() || 'unknown', String(payload.note || '').slice(0, 300),
      String(payload.url || '').slice(0, 500), dup ? 'Possible duplicate of ' + dup.at : ''
    ]);
    return { status: 'ok', at };
  } finally {
    lock.releaseLock();
  }
}

function checkId_(platform, id) {
  if (!ID_RULES[platform]) return 'Unknown platform';
  return ID_RULES[platform].test(id) ? 'OK' : 'Unexpected format';
}

function readLog_() {
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.LOG_TAB);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const start = Math.max(2, sheet.getLastRow() - 499); // last 500 rows is plenty for defaults + duplicate check
  return sheet.getRange(start, 1, sheet.getLastRow() - start + 1, 7).getDisplayValues().map(r => ({
    at: r[0], ts: parseLocalTs_(r[0]), platform: r[1], id: String(r[2]).replace(/\D/g, ''),
    brand: r[4], host: r[5], email: r[6]
  }));
}

function parseLocalTs_(s) {
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - CONFIG.UTC_OFFSET_HOURS, +m[5], +m[6])) : null;
}

function readColumn_(tab) {
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(tab);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues()
    .map(r => r[0].trim()).filter(String);
}

function lookupHostByEmail_(email) {
  if (!email) return '';
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName(CONFIG.HOST_TAB);
  if (!sheet || sheet.getLastRow() < 2) return '';
  const hit = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues()
    .find(r => r[1].trim().toLowerCase() === email.toLowerCase());
  return hit ? hit[0].trim() : '';
}

/** The bookmarklet. Keep in sync with bookmarklet-readable.js */
function buildBookmarklet_(webAppUrl) {
  return "javascript:(function(){var W='" + webAppUrl + "';var u=location.href,h=location.hostname,p='',id='',m;" +
    "if(/(^|\\.)tiktok\\.com$/.test(h)&&(m=u.match(/[?&]room_id=(\\d{15,20})(?:&|#|$)/))){p='TikTok';id=m[1];}" +
    "else if(/(^|\\.)shopee\\.[a-z.]+$/.test(h)&&(m=u.match(/\\/live\\/(\\d{6,12})(?:[/?#]|$)/))){p='Shopee';id=m[1];}" +
    "if(!id){alert('Session logger: no livestream ID on this page.\\nOpen the Shopee Live or TikTok LIVE dashboard for your session, then click again.');return;}" +
    "window.open(W+'?p='+p+'&id='+id+'&u='+encodeURIComponent(u.slice(0,500)),'sessionlogger','width=480,height=720');})();";
}

function renderInstallPage_() {
  const url = ScriptApp.getService().getUrl();
  const bm = buildBookmarklet_(url);
  const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html =
    '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600&display=swap" rel="stylesheet">' +
    '<div style="font-family:Outfit,Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 20px;color:#1d2433;line-height:1.5">' +
    '<h1 style="font-weight:600;font-size:26px;margin:0 0 8px">Install the session logger</h1>' +
    '<p>Show your bookmarks bar (Ctrl+Shift+B, or Cmd+Shift+B on Mac), then drag this button onto it:</p>' +
    '<p style="margin:28px 0"><a href="' + esc(bm) + '" style="display:inline-block;padding:12px 20px;border-radius:24px;' +
    'background:#1f3a8a;color:#fff;font-weight:600;text-decoration:none">Log live session</a></p>' +
    '<p>If dragging does not work: create a new bookmark named <b>Log live session</b> and paste this as its URL.</p>' +
    '<textarea readonly onclick="this.select()" style="width:100%;height:120px;font-size:12px;border:1px solid #c9cfdb;border-radius:6px;padding:8px">' +
    esc(bm) + '</textarea>' +
    '<p style="margin-top:24px">To use it: open the live dashboard of the session you are hosting, click the bookmark, confirm brand and host, and click <b>Log session</b>.</p></div>';
  return HtmlService.createHtmlOutput(html).setTitle('Install the session logger');
}
