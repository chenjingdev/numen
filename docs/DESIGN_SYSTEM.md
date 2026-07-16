# Numen design system — Ember Canvas

Numen begins with the qualities that make Cate coherent: a warm near-black
canvas, quiet hairlines, compact native typography, restrained depth, and
controls that reveal themselves near the work. The system is independently
named and extended around agent state rather than file editing.

Cate is MIT licensed and is credited in `THIRD_PARTY_NOTICES.md`.

## Principles

1. Work is the brightest object. Chrome recedes until needed.
2. State uses shape and words as well as color.
3. Depth is shallow: hairline, surface step, then shadow.
4. Motion explains continuity, especially when changing projections.
5. Density is a view choice, never a process-lifetime decision.

## Core tokens

Tokens live in `src/renderer/styles/tokens.css`.

- Surfaces: `ember-0` through `ember-6`, with a darker canvas plane.
- Text: primary, secondary, muted.
- State: working, waiting, needs-attention, completed, failed.
- Radius: 6 / 10 / 14 / pill.
- Motion: 100 ms feedback, 180 ms layout, 280 ms reveal.
- Hairline: one physical pixel on both standard and high-DPI displays.

## First components

- `IconButton`: quiet, round, tooltip-labelled action.
- `SegmentedControl`: switches projections of the same model.
- `StatusDot`: semantic state with accessible text.
- `SessionFrame`: shared card chrome for every session projection.
- `FloatingBar`: contextual creation and navigation tools.
- `MiniMap`: spatial orientation without becoming a second navigator.
