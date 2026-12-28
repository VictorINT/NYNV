---
name: "2027 · Personal Organizer"
description: "A task-first organizer with a charcoal canvas with a lavender accent and terracotta highlights."
colors:
  canvas: "#1c1c1c"
  rail: "#202022"
  surface: "#242426"
  surface-raised: "#2B2B30"
  surface-hover: "#33333a"
  text: "#F5F5F5"
  muted: "#BEBDC8"
  line: "#44434b"
  control: "#858492"
  accent: "#9999FF"
  accent-fill: "#9999FF"
  accent-hover: "#B2B2FF"
  accent-surface: "#303047"
  accent-line: "#8080C9"
  on-accent: "#161625"
  overdue-line: "#D66853"
  overdue: "#F0917E"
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
  today-gap: "32px"
---

# Design System · 2027 Personal Organizer

## Visual language

Charcoal surfaces and off-white text provide the base. Lavender marks primary actions, focus, and selected dates. Terracotta borders and a lighter terracotta for text identify overdue work. Keep panel fills close to the canvas and divide rows with a single quiet border. Secondary text uses a cool light grey. Use JetBrains Mono for the wordmark and Today date.

## Navigation and layout

Align the desktop header and content to the same viewport gutter. Use a short lavender underline on the current section. At 960px and below, the main destinations move to a fixed dock with icons and labels. The Areas button opens a compact menu anchored to the button. Search, account, notifications, and Add stay in the top bar.

On Today, give the task list the wider column. Stack Upcoming and weekly progress to its right. On smaller screens, place those sections after tasks. Keep empty states compact. Preserve wrapping for long titles and room to scroll past the dock.

On Health, show seven-day averages beside the trend for each metric. Mark missing days separately from zero values. Give each startup idea its own card and use headings, emphasis, links, lists, and paragraphs in the document reader.

## Interaction

Use labelled native fields, visible keyboard focus, and comfortable touch targets. Keep the dialog scrollable when the on-screen keyboard reduces the viewport. Use a static loading skeleton and pair errors with a retry when available.
