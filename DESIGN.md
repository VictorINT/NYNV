---
name: "2027 · Personal Organizer"
description: "A task-first daily register in graphite and iris."
colors:
  canvas: "#17171A"
  rail: "#1D1D21"
  surface: "#222226"
  surface-raised: "#2A2A30"
  surface-hover: "#313039"
  text: "#F3F1F5"
  muted: "#BBB8C4"
  line: "#3B3943"
  control: "#8C8799"
  iris: "#CABBFA"
  iris-hover: "#DED2FF"
  iris-surface: "#373047"
  on-iris: "#221936"
  overdue: "#E6BB9D"
  error-ink: "#FFD5D1"
  error-surface: "#392729"
typography:
  headline:
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "2.5rem"
    fontWeight: 720
    lineHeight: 1.13
    letterSpacing: "-.038em"
  title:
    fontSize: "1.125rem"
    fontWeight: 660
    lineHeight: 1.3
    letterSpacing: "-.016em"
  body:
    fontSize: "1rem"
    lineHeight: 1.5
  label:
    fontSize: ".875rem"
    fontWeight: 650
    lineHeight: 1.25
rounded:
  cell: "7px"
  field: "8px"
  control: "9px"
  panel: "14px"
spacing:
  row-gap: "8px"
  panel-padding: "17px"
  today-gap: "30px"
components:
  button-primary:
    backgroundColor: "{colors.iris}"
    textColor: "{colors.on-iris}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "0 15px"
  button-primary-hover:
    backgroundColor: "{colors.iris-hover}"
    textColor: "{colors.on-iris}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "44px"
    padding: "0 13px"
  input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.text}"
    rounded: "{rounded.field}"
    height: "44px"
  navigation-current:
    backgroundColor: "{colors.iris-surface}"
    textColor: "{colors.iris}"
    rounded: "{rounded.control}"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
    padding: "17px"
  task-panel:
    backgroundColor: "{colors.surface-raised}"
    rounded: "{rounded.panel}"
---

# Design System · 2027 Personal Organizer

## Overview

**Creative North Star: “The daily register.”**

Today puts the task list on the clearest surface, with dates and appointments close at hand and weekly habits quieter. The interface uses flat graphite planes, distinct text weights, and thin borders. Iris signals where an action, selection, or completed state needs attention.

**Key Characteristics:**

- Task titles lead. Dates and metadata support scanning.
- The desktop rail becomes a persistent five-destination dock on iPhone.
- Upcoming uses date blocks. Weekly progress uses short segment bars and explicit counts.

## Colors

Canvas, rail, and panel backgrounds step up slightly in lightness. Use the raised graphite surface for the Today task list. Text is near-white, with a lighter slate-grey for supporting text. Use sand for overdue metadata and a muted red surface for errors.

**The Iris Rule.** Reserve iris for primary actions, current selection, keyboard focus, and completed states. Use text labels and checked or selected semantics alongside color.

## Typography

Use the system sans-serif stack throughout. Page headings are 40px on desktop and 32px on mobile. Section titles are 18px, with 20px for the Today task section. Body text defaults to 16px. Use tabular numerals for calendar dates, task counts, and progress.

## Layout

The desktop shell uses a 208px rail, narrowing to 174px at 1040px. The content container is capped at 1220px. Today allocates about three fifths of its grid to tasks and the rest to Upcoming and progress. At 760px and below, the shell becomes a single column and the order is heading, tasks, Upcoming, and weekly progress. Keep the primary Add action in the sticky top bar.

## Elevation & Depth

Use tonal changes and single-pixel borders between surfaces. Dialogs use a dim backdrop and a visible control border.

## Shapes

Use 14px radii for panels, 9px for buttons and navigation, 8px for form fields, and 7px for calendar cells. Keep icons in one stroke style and use dividers between adjacent rows.

## Components

- **Actions:** Add and Save use solid iris. Secondary and icon buttons use graphite or transparent fills with clear hover, focus, and disabled states.
- **Navigation:** Keep all five destinations available in the rail or dock. Use an iris-tinted surface for the current route.
- **Task list:** Use a raised panel with a section heading and open count and 44px checkbox targets. Keep the completed item title readable with a strike-through and checkmark.
- **Agenda and progress:** Keep desktop supporting sections visually quieter than the task list. Give appointments a date block and time. Keep counts next to habit labels.
- **Fields and dialogs:** Use native inputs, clear labels and control borders, 44px minimum control height, and an iris focus ring. Keep the dialog scrollable when the mobile keyboard reduces the viewport.
- **Feedback:** Use a static loading skeleton with a screen-reader label, compact empty messages, and error text with a retry when available.

## Do's and Don'ts

- **Do** allow long titles to wrap and keep the original wording.
- **Do** keep the mobile dock clear of the last scrollable item.
- **Do** verify focus, errors, empty and filled views, and keyboard-open capture.
- **Don't** use iris on inactive panels or decorative backgrounds.
- **Don't** place the progress cards ahead of the task list on Today.
