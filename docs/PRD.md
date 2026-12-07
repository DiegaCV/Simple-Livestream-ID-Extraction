# Product Requirements Document

**Product:** Simple Livestream ID Extraction
**Status:** v1.0 (shipped)
**Platforms:** Shopee Live, TikTok Shop LIVE

## 1. Problem

Marketplace seller dashboards show performance per livestream session, but several hosts often stream from one shared account. The dashboard does not record which person or brand ran which session, and the session ID is only visible inside the dashboard URL. Without a clean record of `session ID → brand → host`, performance cannot be attributed to the right host, and teams end up copying IDs by hand, which is slow and error-prone (19-digit IDs are easily mistyped or mangled by spreadsheets).

## 2. Goals

1. Capture a session ID from a live dashboard in one click.
2. Attach brand and host to each session with minimal typing.
3. Store records in a Google Sheet that analysts can join against marketplace performance exports.
4. Prevent bad data: wrong page, malformed IDs, accidental duplicates.

## 3. Non-goals

- Pulling performance metrics (views, orders, GMV) from the platforms.
- Using official marketplace APIs or seller credentials.
- Background tracking, scraping, or automation of any kind.
- Supporting platforms other than Shopee and TikTok in v1.
- A standalone database or hosted service. The Google Sheet is the datastore.

## 4. Users

| User | Need |
|---|---|
| **Host / operator** | Log a session in a few seconds, without leaving the dashboard flow. |
| **Analyst / manager** | A reliable table mapping sessions to brand and host for attribution reports. |
| **Admin** | Set up and maintain the tool without a developer or paid software. |

## 5. User stories

- As a host, I click one bookmark on my live dashboard and see the detected session ID so I can confirm it is the right session.
- As a host, my brand and name are pre-filled so I only confirm and submit.
- As a host, I am warned if I am about to log the same session twice.
- As an analyst, I can filter the sheet by brand, host, platform or date.
- As an admin, I can restrict who can log and maintain the brand and host lists in the sheet itself.

## 6. Requirements

### Functional

| ID | Requirement | Priority |
|---|---|---|
| F1 | Detect the session ID from the page URL on Shopee and TikTok Shop live dashboards. | Must |
| F2 | Show a clear message if the current page has no session ID. | Must |
| F3 | Show the detected ID and a format check before logging. | Must |
| F4 | Require brand and host; allow an optional note. | Must |
| F5 | Append one row per logged session to a Google Sheet. | Must |
| F6 | Store IDs as text so long IDs are never rounded or shown in scientific notation. | Must |
| F7 | Flag a possible duplicate (same session and host within 3 hours) and require confirmation to log again. | Must |
| F8 | Pre-fill brand and host from earlier logs and a host-by-email mapping. | Should |
| F9 | Record operator email and timestamp. | Should |
| F10 | Brand and host pick-lists maintained in the sheet. | Should |

### Non-functional

| ID | Requirement |
|---|---|
| N1 | **Privacy:** the bookmarklet reads only the page URL and runs only when clicked. No background requests. |
| N2 | **Cost:** runs on free Google tooling (Sheets and Apps Script). |
| N3 | **Setup:** installable by a non-developer in under 15 minutes. |
| N4 | **Reliability:** concurrent submissions must not corrupt the sheet. |
| N5 | **Compatibility:** works in current desktop Chrome and Chromium-based browsers, and does not depend on cross-site requests that seller centers may block. |

## 7. Success criteria

- A session is logged in under 10 seconds from click to confirmation.
- Session IDs in the sheet always match the dashboard URL exactly.
- Duplicate entries are flagged, not silently stored.
- Sessions can be joined to platform performance exports by ID with no cleaning.

## 8. Assumptions and risks

| Item | Risk | Mitigation |
|---|---|---|
| Dashboard URL formats | Platforms may change URL structure. | Regexes are isolated and documented; the format check warns on unexpected IDs. |
| Pop-up blockers | `window.open` may be blocked. | It is triggered by a user click, which browsers normally allow. |
| Operator email | May be empty depending on deployment and account type. | Logged as `unknown`; host mapping falls back to the last used host. |
| Timezone | Offset is fixed, with no DST handling. | Configurable `TIMEZONE` and `UTC_OFFSET_HOURS`; documented. |
| Sheet growth | Large logs slow reads. | Duplicate check and defaults read only the last 500 rows. |

## 9. Future ideas (out of scope for v1)

- Additional platforms (e.g. Lazada, Tokopedia).
- Join logged sessions with exported performance data.
- Edit or void a logged entry from the UI.
- Browser extension in place of a bookmarklet.
