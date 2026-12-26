# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

2027 is a private organizer for one owner. The owner captures thoughts while chatting in ChatGPT and returns to the organizer on desktop or iPhone to decide what to do, see what is coming up, and find what was saved.

## Product Purpose

Keep tasks, ideas, events, habits, resolutions, and a watchlist in one place. A successful capture confirms which entries were saved and provides links back to them. Daily use is successful when the owner can quickly see what needs attention today, what is scheduled next, and how the week is going.

## Positioning

ChatGPT and the web app write to the same organizer and use the same validation rules. The owner can capture several different entries in one chat message and open each saved entry in the web app. Ambiguous entries go to Inbox with their original wording so the owner can classify or correct them later.

## Operating Context

- **Today** brings together current and overdue tasks, upcoming events, and weekly workout and nutrition progress.
- **Calendar** shows scheduled tasks and events. Relative dates, event times, and weekly progress use `Europe/Bucharest`.
- **Areas**, **Inbox**, **Watchlist**, and **Search** support review and retrieval. Undated entries remain discoverable, and search includes titles, notes, and original wording.
- The web app can be added to the iPhone Home Screen. Push reminders depend on device support and permission. Scheduled items remain visible in Calendar.

## Capabilities and Constraints

- The web app uses an authorized Google account. The personal ChatGPT plugin uses the owner's ChatGPT identity. Organizer data is private even though GitHub Pages serves the app publicly.
- Supabase stores organizer data. Existing entry links use `#intrare/<id>` and must continue to work from ChatGPT and notifications.
- A confirmed sports event can be updated by its stable tracking key when the schedule changes. The update preserves a single calendar entry and recalculates its reminder.
- The web interface is in English. User-authored titles, notes, and original wording retain their language.

## Brand Commitments

The product name is **2027 · Personal Organizer**. Interface copy uses concise names for actions and destinations, including **Add**, **Today**, **Upcoming**, **Inbox**, and **Watchlist**.

## Evidence on Hand

- `README.md` documents the setup, chat capture, and checks with real accounts and devices.
- `tests/organizer.test.mjs` contains synthetic examples for mixed capture, Inbox correction, search, match rescheduling, and access control. Use synthetic entries in shared previews.

## Product Principles

- Make capture easy on iPhone and retrieval easy later.
- Use one primary **Add** entry point across entry types. Carry forward useful page context, such as a selected calendar date.
- Preserve original wording when classification is unclear and make corrections easy.
- Confirm what saved, where it went, and how to open it. Surface failures and give the owner a way to retry.

## Accessibility & Inclusion

Keep text and controls legible, with visible keyboard focus and clear loading, empty, saving, and error states. Check long English and Romanian titles on desktop and iPhone. The capture form must remain usable with the phone keyboard open.
