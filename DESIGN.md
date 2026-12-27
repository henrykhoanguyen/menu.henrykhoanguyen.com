---
name: Menu
description: A household's own menu, served on handmade ceramic plates.
colors:
  warm-bg: '#FBF7F0'
  warm-surface: '#FFFDF9'
  warm-ink: '#2B241E'
  warm-muted: '#6F6358'
  warm-line: '#E8DED1'
  terracotta: '#B35237'
  terracotta-glaze: '#C86446'
  sage: '#7C9070'
  kiln-bg: '#1B1815'
  kiln-surface: '#26221E'
  kiln-ink: '#F2ECE4'
  kiln-muted: '#B3A89C'
  kiln-line: '#3A342E'
  kiln-terracotta: '#D97859'
  kiln-sage: '#9CB08F'
  mono-bg: '#FFFFFF'
  mono-surface: '#F5F5F5'
  mono-ink: '#111111'
  mono-muted: '#555555'
  mono-line: '#DDDDDD'
typography:
  display:
    fontFamily: "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif"
    fontSize: '1.875rem'
    fontWeight: 400
    lineHeight: 1.25
  title:
    fontFamily: "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif"
    fontSize: '1.25rem'
    fontWeight: 400
    lineHeight: 1.3
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
    fontSize: '0.75rem'
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: '0.14em'
rounded:
  control: '12px'
  card: '20px'
  plate: '9999px'
spacing:
  '1': '4px'
  '2': '8px'
  '3': '12px'
  '4': '16px'
  '6': '24px'
  '8': '32px'
  '10': '40px'
  touch: '44px'
components:
  button-primary:
    backgroundColor: '{colors.terracotta}'
    textColor: '{colors.warm-surface}'
    rounded: '{rounded.plate}'
    padding: '0 24px'
    height: '{spacing.touch}'
  card:
    backgroundColor: '{colors.warm-surface}'
    textColor: '{colors.warm-ink}'
    rounded: '{rounded.card}'
    padding: '24px'
  nav-tab:
    textColor: '{colors.warm-muted}'
    height: '56px'
  nav-tab-active:
    textColor: '{colors.terracotta}'
---

# Design System: Menu

## Overview

**Creative North Star: "The Handmade Table"**

Menu should feel like a shelf of handmade plates in a sunlit kitchen: warm,
slightly irregular, quietly cared for. Dishes are the heroes and sit on plates
(circles with a glazed rim); everything around them is calm paper and clay so
the food photos carry the colour.

The interface is mobile-first and one-handed. Navigation lives at the bottom,
content is a single column capped at 32rem (`max-w-lg`), and every control is
large enough to hit with a floury thumb.

Rejected looks: glossy SaaS dashboards, purple/blue gradients, neon, glassy
cards stacked on cards, fitness-tracker rings and charts, stock-photo food
hero banners.

**Key Characteristics:**

- Warm off-white grounds, terracotta as the single accent, sage as a quiet
  secondary.
- Serif display type for names of things (dishes, days, page titles); system
  sans for everything else.
- Circles mean food. Plates, thumbnails and the picker use round forms; UI
  chrome uses soft rectangles.
- Soft, low shadows like pottery on linen; never floating, never neon.

## Colors

Three themes share one set of semantic tokens, switched with
`<html data-theme="warm|dark|bw">`. Tokens live in `src/app.css` and are mirrored
in `src/lib/theme.ts`; `src/lib/theme.spec.ts` fails if they drift or if text
contrast drops below AA. Tailwind utilities read them: `bg-bg`, `bg-surface`,
`text-ink`, `text-muted`, `border-line`, `bg-accent`, `text-accent-ink`,
`text-sage`.

| Token        | Warm Ceramic (default) | Dark Kiln | Monochrome Editorial |
| ------------ | ---------------------- | --------- | -------------------- |
| `bg`         | #FBF7F0                | #1B1815   | #FFFFFF              |
| `surface`    | #FFFDF9                | #26221E   | #F5F5F5              |
| `ink`        | #2B241E                | #F2ECE4   | #111111              |
| `muted`      | #6F6358                | #B3A89C   | #555555              |
| `line`       | #E8DED1                | #3A342E   | #DDDDDD              |
| `accent`     | #B35237                | #D97859   | #111111              |
| `accent-ink` | #FFFDF9                | #1B1815   | #FFFFFF              |
| `sage`       | #7C9070                | #9CB08F   | #555555              |

### Primary

- **Terracotta** (#B35237; Dark Kiln #D97859): the glaze on the plate rim. Primary
  actions, the active nav tab, focus rings, selected states. One terracotta
  element per view should draw the eye; the rest are quiet. The UI accent is
  fired a shade deeper than the decorative glaze (#C86446, used only for plate
  rims and the app icon) so it carries small text at WCAG AA (4.5:1) on `bg`,
  `surface` and as a button fill under `accent-ink`.

### Secondary

- **Sage** (#7C9070; Dark Kiln #9CB08F): herbs on the plate. Tags, "cooked"
  markers, success states. Never used for primary actions.

### Neutral

- **Linen** (`bg`): the page.
- **Glaze White** (`surface`): cards, sheets, the bottom bar.
- **Charcoal Clay** (`ink`): primary text.
- **Weathered Clay** (`muted`): secondary text and inactive icons; still AA on
  both `bg` and `surface`.
- **Kiln Line** (`line`): hairlines, dashed empty-slot outlines.

### Named Rules

**The One Glaze Rule.** Terracotta is the only saturated UI colour. Food photos
supply every other colour; never add blues, purples or extra accents.
The one exception is the plate catalog (`src/lib/plates.ts`): plates are
handmade objects, not chrome, so their glazes and painted patterns may use
cobalt, indigo, emerald, ochre or gold. Buttons, tabs, focus rings and every
other piece of UI stay terracotta.

**The Token-Only Rule.** Components use semantic tokens (`bg-surface`,
`text-muted`), never raw hex or Tailwind palette colours (`bg-orange-500`), so
all three themes work without per-theme code.

**The Monochrome Rule.** In `bw`, accent equals ink. Selected and active states
must therefore also differ by weight, border or shape, not hue alone.

## Typography

**Display Font:** Iowan Old Style, falling back through Palatino and Georgia. A
bookish, slightly hand-set serif for names: dish titles, page headings, day
names. No webfont download; it uses what the device has.

**Body Font:** the system UI sans. Instructions, labels, numbers and controls
read fastest in the platform's own face.

### Hierarchy

- **Display** (400, 1.875rem, 1.25): page titles (`font-display text-3xl`). One
  per screen.
- **Title** (400, 1.25rem, 1.3): dish names on cards and sheets
  (`font-display text-xl`).
- **Body** (400, 1rem, 1.6, measure ≤ 65ch): recipe steps, notes. Recipe steps
  may step up to 1.125rem for arm's-length reading.
- **Small** (400, 0.875rem, 1.6): supporting copy (`text-sm text-muted`).
- **Label** (500, 0.75rem, tracking 0.14em, uppercase): eyebrows and section
  labels only, never body text.

Sizes are in rem so they follow the user's system font size.

## Layout

- **Single column**, `max-w-lg` (32rem) centred; phones are the target and
  tablets/desktop get the same column.
- **Spacing scale:** 4px base; use 4, 8, 12, 16, 24, 32, 40px (Tailwind 1, 2, 3,
  4, 6, 8, 10). Page gutters are 16px; cards pad 16–24px; stacked cards gap
  12px.
- **Touch targets:** every interactive element is at least 44×44px
  (`min-h-touch`, the `--spacing-touch` token). Bottom-nav tabs are 56px tall.
- **Safe areas:** the viewport uses `viewport-fit=cover`. The shell applies
  `pt-safe` at the top, `pb-safe` on the bottom bar and `px-safe` on main
  content, all built on `env(safe-area-inset-*)`. Main content reserves
  `4.5rem + safe-area-inset-bottom` so nothing hides behind the nav.
- **Bottom navigation:** four tabs, Menu, Calendar, Pick, Settings, always
  visible, fixed to the bottom, icon over label.

## Elevation & Depth

Mostly flat, with one soft "resting plate" shadow for surfaces that sit on the
page.

**Shadow Vocabulary**

- `shadow-plate`: warm `0 1px 0 rgb(43 36 30 / 0.04), 0 8px 24px -12px rgb(43 36 30 / 0.18)`;
  Dark Kiln uses a deeper black equivalent; Monochrome uses none (borders
  instead). For cards and sheets.
- The bottom bar uses a hairline top border and a translucent surface with
  backdrop blur rather than a shadow.

**The Resting Plate Rule.** A shadow means "this sits on the table". Never stack
shadowed cards inside shadowed cards; nested groups use a `line` border or a
tonal `bg` fill.

## Shapes

- **Plates** (fully round): dish photos, plate placeholders, the picker. A plate
  has a rim: a 4–6px `accent` or `line` border around the image.
- **Cards** (20px radius, `rounded-card`): content groups and sheets.
- **Controls** (12px radius, `rounded-xl`): list rows, inputs, option tiles.
- **Primary buttons** are pills (fully round ends).
- Empty states use a **dashed `line` border**, like an unfilled slot on a shelf.

## Components

- **Primary button**: pill, `bg-accent text-accent-ink`, height 44px, 24px
  side padding, semibold small text. Pressed: scale to 0.97 with
  `ease-settle` (150ms). Focus: 2px accent outline, 2px offset.
- **Card**: `bg-surface`, 20px radius, `shadow-plate`, 16–24px padding.
- **Bottom nav tab**: muted icon + label; active tab is `text-accent` with
  `aria-current="page"`. Hover darkens to `ink`.
- **Theme option**: a control-radius tile with a swatch plate showing that
  theme's `bg` and `accent`; selected tile gets an `accent` border.
- **Meal slot row**: dashed `line` outline when empty, slot name in `ink` and
  status in `muted`.

## Motion

- Short and settling: 150–250ms, `ease-settle` (`cubic-bezier(0.2, 0.8, 0.2, 1)`).
- Animate only `transform`, `opacity` and colour. No layout-shifting
  animations, no bounces, no parallax, no confetti.
- The picker may spin a plate once, as its one signature moment.
- `prefers-reduced-motion: reduce` collapses all transitions (global rule in
  `src/app.css`).

## Do's and Don'ts

### Do:

- **Do** use semantic tokens (`bg-surface`, `text-ink`, `border-line`) so every
  screen works in `warm`, `dark` and `bw`.
- **Do** keep touch targets at least 44px (`min-h-touch`) and test at 390×844.
- **Do** wrap fixed top/bottom chrome in the `pt-safe` / `pb-safe` utilities.
- **Do** put dish and page names in the display serif and everything else in
  the system sans.
- **Do** let food photos be the colour; keep chrome neutral.
- **Do** write copy like a kitchen note: short, warm, plain ("Your plate is
  empty", not "No items found!").

### Don't:

- **Don't** add calorie, macro, streak or score visuals; there are no numbers
  to beat.
- **Don't** use gradients, glassmorphism stacks, neon glows, or purple/blue
  accents.
- **Don't** use emoji as icons or decoration.
- **Don't** centre-align body text longer than two lines.
- **Don't** use more than one primary (terracotta) button per view.
- **Don't** add generic AI-slop patterns: hero stat rows, "✨" sparkles, three
  identical feature cards, or lorem-ipsum placeholders posing as real content.
- **Don't** load webfonts or icon packages for the shell; system fonts and
  inline SVG keep the PWA fast offline.
