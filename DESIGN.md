---
name: "2027 · Personal Organizer"
description: "A task-first organizer with a near-black canvas and warm orange accent."
colors:
  canvas: "#0B0C0F"
  rail: "#101216"
  surface: "#121419"
  surface-raised: "#181B21"
  surface-hover: "#1D2027"
  text: "#EEEEEF"
  muted: "#A7AAB3"
  line: "#2A2E36"
  control: "#676D78"
  accent: "#EE8730"
  accent-hover: "#FFA457"
  accent-surface: "#291C14"
  accent-line: "#93582C"
  on-accent: "#16100B"
  overdue: "#EAB9A4"
  error-ink: "#FFD5D1"
  error-surface: "#2D1C20"
typography:
  headline:
    fontFamily: '"Space Grotesk", system-ui, sans-serif'
    fontSize: "clamp(2.125rem, 5vw, 3.125rem)"
    fontWeight: 700
    lineHeight: 1.08
  body:
    fontFamily: '"Space Grotesk", system-ui, sans-serif'
    fontSize: "1rem"
    lineHeight: 1.5
  date:
    fontFamily: '"JetBrains Mono", ui-monospace, monospace'
    fontSize: ".8125rem"
rounded:
  cell: "7px"
  control: "9px"
  panel: "12px"
spacing:
  content-width: "1120px"
  today-gap: "32px"
---

# Design System · 2027 Personal Organizer

## Visual language

The portfolio's near-black palette, warm orange, compact wordmark, and Space Grotesk typography carry through the organizer. Use orange for primary actions, focus, selected dates, and completion indicators. Keep panel fills close to the canvas and divide rows with a single quiet border. Secondary text uses a brighter slate for sustained reading. Use JetBrains Mono for the wordmark and Today date.

## Navigation and layout

Center the desktop header and content on the same axis. Desktop navigation uses text labels with a short orange underline on the current section. At 960px and below, the six main destinations move to a fixed dock with icons and labels. Area categories appear below the header on desktop and directly above the dock on mobile. Search, account, notifications, and Add stay in the top bar.

On Today, give the task list the wider column. Stack Upcoming and weekly progress to its right. On smaller screens, place those sections after tasks. Keep empty states compact. Preserve wrapping for long titles and room to scroll past the dock.

## Interaction

Use labelled native fields, visible keyboard focus, and comfortable touch targets. Keep the dialog scrollable when the on-screen keyboard reduces the viewport. Use a static loading skeleton and pair errors with a retry when available.
