# Product

<!-- impeccable:product-schema 1 -->

<!-- Written from the T2 task brief without an interview. Facts marked
     (inferred) are reasonable readings of that brief, not confirmed answers;
     confirm or correct them with /impeccable init. -->

## Platform

web

Mobile-first web app, installable as a PWA (standalone display, iOS home-screen
support). Desktop works but is not the design target.

## Users

Invite-only households of home cooks. A household is a small group (a couple,
a family, housemates) who share one recipe collection and one meal log. There is
no public sign-up; an existing member invites the others.

Typical moments (inferred):

- Standing in the kitchen with a phone in one hand, following a recipe.
- Deciding with a partner what to cook tonight, or for the week.
- Logging what was actually eaten, a few taps after the meal.
- Looking back at the year's cooking, and sharing a favourite dish with friends
  outside the household as an image.

## Product Purpose

Menu is a recipe keeper and meal log that treats a household's cooking as
something to enjoy and remember rather than optimise. It is a recreation of the
Menu: Recipe Keeper & Meal Log app for the web at `menu.henrykhoanguyen.com`.

Vision: every household has a living menu of dishes it actually cooks, a diary
of what it ate, and a gentle nudge when it can't decide.

Success (inferred): the household reaches for Menu instead of scattered
screenshots and notes when choosing, cooking, and remembering meals.

## Positioning

A household's own menu, presented as dishes on ceramic plates, not a search
engine of other people's recipes and not a nutrition tracker. Private by
default; sharing happens deliberately, one image card at a time.

## Operating Context

Core flows:

1. **Ceramic Plate Menu.** The home screen: the household's dishes shown as
   plates on a menu, browsable and filterable.
2. **Dish Recipe Sheet.** A single dish: photo, ingredients, steps, notes, and
   its cooking history. Readable at arm's length while cooking.
3. **Meal Calendar & Food Diary.** Each day has four slots (breakfast, lunch,
   dinner, snack). Plan ahead or log after the fact, with optional notes and
   photos.
4. **What-to-Cook Picker.** Suggests a dish from the menu when the household
   can't decide, favouring dishes not cooked recently (inferred weighting).
5. **Shareable Image Cards.** Render a dish or a day as an image to share in
   other apps. The only way content leaves the household.
6. **Annual Recap.** A year-in-review of what the household cooked and ate.

## Capabilities and Constraints

- Stack: SvelteKit 2, Svelte 5, Tailwind CSS v4, deployed to Cloudflare
  (adapter-cloudflare) with D1 (`DB`) for data and R2 (`PHOTOS`) for images.
- Accounts and households are invite-only. Auth, CRUD APIs, and data model are
  built in later tasks (T3–T7); the T2 scaffold has only the app shell.
- Must work as an installed PWA on iOS and Android, including safe-area insets
  and one-handed use with a bottom navigation bar (Menu, Calendar, Pick,
  Settings).
- `/api/*` responses are never cached by the service worker.

### Non-goals

- No calories, macros, or any nutrition tracking.
- No grocery or shopping lists.
- No public social feed, followers, likes, or discovery of other households.

## Brand Commitments

- Name: **Menu**.
- Handmade ceramic character, with three user-selectable themes: Warm Ceramic
  (default), Dark Kiln, and Monochrome Editorial. See DESIGN.md.
- Voice (inferred): warm, plain, and brief, like a note left on the kitchen
  counter. No exclamation-mark enthusiasm, no diet language.

## Evidence on Hand

None yet. There are no real recipes, photos, testimonials, or usage numbers in
the repository. Do not fabricate any; use clearly labelled placeholders.

## Product Principles

1. **The household's own food.** Everything centres on dishes this household
   cooks, never on content from strangers.
2. **Memory over metrics.** Record what was eaten and enjoyed; never count it
   against a target.
3. **Private until shared.** Nothing is public; sharing is an explicit,
   per-item act producing an image.
4. **Kitchen-proof.** Usable with one hand, messy fingers, and a glance.

## Accessibility & Inclusion

- WCAG 2.2 AA contrast in every theme (enforced for theme tokens by
  `src/lib/theme.spec.ts`).
- Touch targets at least 44×44 px.
- Respect `prefers-reduced-motion`.
- Recipe text must remain readable when the system font size is increased.
