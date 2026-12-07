# Technical Specification

Describes how Simple Livestream ID Extraction works. Product context is in [PRD.md](PRD.md).

## 1. Architecture

```
Live dashboard tab                Apps Script web app                 Google Sheet
┌──────────────────┐  click   ┌─────────────────────────┐        ┌──────────────────┐
│ Bookmarklet      │ ───────▶ │ doGet() → Form.html     │        │ Session_ID_Log   │
│ reads page URL   │ window.  │ submitLog() (via        │ ─────▶ │ Logger_Brands    │
│ extracts ID      │ open()   │ google.script.run)      │ append │ Logger_Hosts     │
└──────────────────┘          └─────────────────────────┘        └──────────────────┘
```

| File | Role |
|---|---|
| `src/bookmarklet-readable.js` | Readable source of the bookmarklet. |
| `src/Code.gs` | Apps Script backend: routing, validation, duplicate check, sheet access, install page. Also holds `buildBookmarklet_`, the minified bookmarklet generator. Keep it in sync with the readable file. |
| `src/Form.html` | Confirmation pop-up (brand, host, note). |

## 2. Bookmarklet

Runs only on click. Reads `location.href` and `location.hostname`, and makes no network requests itself.

| Platform | Host test | ID extraction |
|---|---|---|
| TikTok | `/(^\|\.)tiktok\.com$/` | Query param `room_id`: `/[?&]room_id=(\d{15,20})(?:&\|#\|$)/` |
| Shopee | `/(^\|\.)shopee\.[a-z.]+$/` | Path segment: `/\/live\/(\d{6,12})(?:[/?#]\|$)/` |

- No match: `alert()` explaining to open a live dashboard, then stop.
- Match: `window.open(WEB_APP_URL + '?p=<platform>&id=<id>&u=<encoded url, max 500 chars>', 'sessionlogger', 'width=480,height=720')`.
- A pop-up is used instead of `fetch` because seller centers may block cross-site requests, and the window doubles as visible confirmation.

## 3. Web app

### 3.1 Routes (`doGet`)

| Request | Response |
|---|---|
| No `id` param | Install page with the draggable bookmarklet and a copy-paste textarea. |
| With `id` | `Form.html` rendered with a context object (3.2). |

Query parameters: `p` (`TikTok` or `Shopee`), `id`, `u` (page URL).

### 3.2 Context (`buildContext_`)

| Field | Source |
|---|---|
| `platform` | `p`, only if `TikTok` or `Shopee`, else empty. |
| `id` | `id` with all non-digits removed. |
| `idCheck` | `OK` / `Unexpected format` / `Unknown platform` (see 4). |
| `brands`, `hosts` | Column A of `Logger_Brands` / `Logger_Hosts`. |
| `defaultBrand` | Brand of the latest log for the same platform and ID, else the current user's latest log. |
| `defaultHost` | Host mapped to the user's email in `Logger_Hosts`, else the user's latest log. |
| `previous` | Up to 3 earlier logs of the same session (time, host, brand). |

The context is serialized with `JSON.stringify` and `<` is escaped as `<` before injection into the page.

### 3.3 Submit (`submitLog`)

Called from the form via `google.script.run`.

Input: `{ platform, id, brand, host, note, url, confirmDuplicate }`

1. Validate: platform is known, ID non-empty, brand and host non-empty. Otherwise throw an error, shown in the form.
2. Acquire `LockService` script lock (wait up to 10 s) to serialize writes.
3. Duplicate check against the last 500 log rows: same platform, same ID, same host (case-insensitive), within `DUPLICATE_WINDOW_HOURS`.
4. If a duplicate exists and `confirmDuplicate` is false, return `{ status: 'duplicate', previousAt }` and write nothing.
5. Otherwise append a row and return `{ status: 'ok', at }`.
6. Release the lock.

## 4. ID validation

| Platform | Rule | Note |
|---|---|---|
| TikTok | `^7\d{18}$` | 19 digits starting with 7. |
| Shopee | `^\d{9,10}$` | 9 digits observed; 10 allowed for growth. |

A failed check does not block logging. It shows a warning in the form and is recorded in the `ID Check` column.

The bookmarklet's extraction patterns are intentionally looser than these rules, so unexpected ID shapes still reach the form and get flagged instead of being silently dropped.

## 5. Data model

### `Session_ID_Log` (created by `setup()`)

| Col | Header | Notes |
|---|---|---|
| A | Logged At | `yyyy-MM-dd HH:mm:ss` in `TIMEZONE`. |
| B | Platform | `TikTok` or `Shopee`. |
| C | Session ID | Stored as text (column formatted `@`, value written with a `'` prefix). |
| D | ID Check | `OK` / `Unexpected format`. |
| E | Brand | Free text, suggested from `Logger_Brands`. |
| F | Host | Free text, suggested from `Logger_Hosts`. |
| G | Operator Email | Active user's email, or `unknown`. |
| H | Note | Max 300 chars. |
| I | Page URL | Max 500 chars. |
| J | Duplicate Flag | `Possible duplicate of <timestamp>` or empty. |

### `Logger_Brands`
Column A: brand names (header in row 1).

### `Logger_Hosts`
Column A: host name. Column B: operator email, used to auto-select the host.

## 6. Configuration (`CONFIG` in `Code.gs`)

| Key | Default | Purpose |
|---|---|---|
| `SPREADSHEET_ID` | `YOUR_SPREADSHEET_ID` | Target Google Sheet. |
| `LOG_TAB`, `BRAND_TAB`, `HOST_TAB` | `Session_ID_Log`, `Logger_Brands`, `Logger_Hosts` | Tab names. |
| `DUPLICATE_WINDOW_HOURS` | `3` | Duplicate detection window. |
| `TIMEZONE` | `Asia/Jakarta` | Timestamp formatting. |
| `UTC_OFFSET_HOURS` | `7` | Used to parse stored timestamps. Must match `TIMEZONE`; no DST handling. |

Also set the web app URL (`<deployment-id>`) in `bookmarklet-readable.js` if you use the readable version. The installed bookmarklet takes it from `ScriptApp.getService().getUrl()`.

## 7. Deployment

- Type: Web app. Execute as **User accessing the web app**; restrict access to your own users.
- Users need edit access to the target Sheet, because writes run as the signed-in user.
- Run `setup()` once from the editor to create the tabs and headers.
- Open the web app URL without parameters to install the bookmark.
- After code changes, create a **new deployment version**; the URL stays the same.

## 8. Security and privacy

- The bookmarklet reads only the page URL, only on click.
- No credentials or marketplace data are accessed. Only the ID, optional note, and URL (truncated) are stored.
- Form content is built with `textContent`, not `innerHTML`, to prevent script injection from sheet values.
- Context JSON is escaped before embedding in the HTML template.
- Access control is handled by the Apps Script deployment setting and Sheet permissions.

## 9. Error handling

| Case | Behavior |
|---|---|
| Not on a live dashboard | Alert in the bookmarklet; nothing is opened. |
| Unknown platform or empty ID | Form shows "Not logged: ..." with the reason. |
| Missing brand or host | Inline error; nothing is written. |
| Unexpected ID format | Warning in the form; logging still allowed. |
| Duplicate within window | Warning plus a "Log it again anyway" button; otherwise nothing is written. |
| Lock timeout or sheet error | Failure handler shows the message; user can retry. |

## 10. Known limitations

- Dashboard URL formats can change; update the regexes and `ID_RULES`.
- Fixed UTC offset, no daylight saving support.
- Duplicate check and defaults only see the last 500 rows.
- No edit or delete from the UI; correct entries directly in the sheet.
- Operator email can be empty depending on account type and deployment.
