# Iron Log design system: "Training Floor"

Direction: premium athletic editorial. Confident condensed headlines, warm neutral surfaces, real data as the hero, and volt green used sparingly as the single accent. Flat surfaces, almost no borders, no decorative glows or gradients.

Source of truth: `src/index.css` (tokens, fonts) and `src/components/ui/` (primitives, exported from `components/ui/index.ts`). `ThemeContext` toggles `.dark` / `.light` on `<html>`; every colour below is a CSS variable that switches with it.

**Themes.** Light = **Bone** (warm off-white, ink text), dark = **Charcoal** (warm near-black, never pure `#000`). Stage 2.0 only changes the values; the default theme and which screens are dark-locked (active workout, Workout Mirror, Body Scan camera) are decided in later stages.

## Tokens

| Area | Tokens / utilities | Dark (Charcoal) | Light (Bone) |
| --- | --- | --- | --- |
| Canvas | `bg-canvas` | `#0B0C0A` | `#F4F2EC` |
| Surface | `bg-surface` / `bg-surface-2` / `bg-surface-3` | `#151613` / `#1E201B` / `#272922` | `#FFFFFF` / `#F7F5EF` / `#ECE9E1` |
| Lines | `border-line`, `border-line-strong` | 8% / 18% of `#F2F1EA` | 10% / 22% of `#0E0F0C` |
| Text | `text-white` (primary), `text-zinc-400` (secondary), `text-zinc-500` (muted) | `#F2F1EA` / `#A9ABA0` / `#8E9186` | `#0E0F0C` / `#4A4D45` / `#656860` |
| Accent (text and fills) | `text-accent`, `bg-accent` + `text-accent-ink` | `#8BF909` / ink `#0B0C0A` | `#3F6212` / ink `#FFFFFF` |
| Primary button | `bg-primary` + `text-primary-ink` | volt `#8BF909`, ink `#0B0C0A` | ink `#0E0F0C`, Bone `#F4F2EC` |
| Volt fill | `bg-accent-fill` + `text-accent-fill-ink` | `#8BF909` | `#8BF909`, ink text only |
| Status | `success` `warning` `danger` `info` | `#34D399` `#FBBF24` `#F87171` `#7DD3FC` | `#047857` `#A14A08` `#C81E1E` `#0369A1` |
| Charts | `--chart-1…5` | volt, `#5BA3E0`, `#9D86DE`, `#E8974A`, `#34D399` | `#4D7C0F`, `#2F6FB0`, `#6F54C0`, `#B45F1A`, `#047857` |
| Readiness | `--readiness-fresh/moderate/fatigued/none` | `#8BF909` `#F5C542` `#F0605D` `#8A8D82` | `#4D7C0F` `#A16207` `#C81E1E` `#7A7D73` |
| Radius | `rounded-card` 16px, `rounded-control` 12px, `rounded-t-sheet` 24px | | |
| Overlay | `bg-overlay` | | |

**Volt on light.** `#8BF909` is only 1.3:1 on Bone. On light it is never used as text, an icon, or a lone indicator (progress, chart line). Use `text-accent` / `--chart-1` (olive) there. `bg-accent-fill` is for highlight blocks that carry ink text.

**Neutrals.** `zinc-*` utilities are remapped to a warm ramp in both themes (and flipped in light), so existing `text-zinc-*` / `bg-zinc-*` classes follow the palette.

**Contrast is tested.** `src/test/designTokens.contrast.test.ts` reads the tokens from `index.css` and asserts WCAG AA: 4.5:1 for text, status colours, accent text and button labels on canvas, surface and surface-2; 3:1 for chart colours on the card surface. Change a colour, run `npm test`. `text-muted` on `surface-3` is below 4.5:1 in dark; do not put muted text on surface-3.

## Typography

| Role | Face | Use |
| --- | --- | --- |
| Display | **Barlow Condensed** 600/700 (`font-display`) | Page titles, section headings, hero figures (`StatNumber size="xl"`). Sentence case; avoid all-caps. |
| Body / UI | **Inter** variable (`font-sans`) | Everything else. Use `tabular` (tabular numerals) for numbers that line up. |
| Mono | **JetBrains Mono** variable (`font-mono`) | Timers and code only. Not for buttons, labels or badges. |

- Fonts are **self-hosted** in `public/fonts/` (SIL OFL licences in `licenses/`, listed in `THIRD_PARTY_NOTICES.md`). `font-display: swap`; only Inter (latin) and Barlow Condensed 700 are preloaded. Inter's latin-ext file loads only when a glyph from it (such as the rupee sign) is on the page.
- **Text floor: 12px.** `text-label` (12px) is the smallest size. `text-[9px]`, `text-[10px]` and `text-[11px]` are no longer used. Body copy is `text-sm`; anything the person must act on is at least 14px.
- Page title `font-display text-3xl sm:text-4xl`, section `font-display text-xl`, caption `text-xs`.
- Spacing: Tailwind 4px scale. Card padding `p-4 sm:p-5`; gap between cards `gap-3 sm:gap-4`; page sections `space-y-8`; `PageHeader` bottom margin `mb-6 sm:mb-8`; `SectionHeading` bottom margin `mb-4`.

## Components (`components/ui`)

- **Card**: `tone` default / outline / raised / accent / ghost, `pad` none/sm/md/lg, `interactive` for tappable rows. **Default is borderless** (surface contrast plus a hairline ring, `shadow-surface`); a transparent border keeps its size identical to `outline`. Use `outline` when a visible edge is needed, for example a card inside a card. `interactive` cards are always outlined at rest so tappable rows stay recognisable. Do not nest default cards: use `raised` or plain spacing.
- **Button**: primary / secondary / ghost / danger. Primary is ink on light and volt on dark. sm is 36px with a mouse; **every size grows to 44px on touch devices** (`touch-target`). `loading`, `icon`; `iconOnly` for square icon buttons (always pass `aria-label`).
- **Expander**: the one "show more" pattern. 44px trigger, `aria-expanded` / `aria-controls`, content stays in the DOM (hidden) so it keeps state. Controlled (`open`, `onOpenChange`) or uncontrolled (`defaultOpen`). Use it for methodology, fine print and advanced options.
- **StatNumber**: a headline figure with unit, label and a text delta (`+2.5 kg`), no container. Sizes md / lg / xl; xl uses the display face. Direction is always text, never colour alone.
- **MetricCard**: a `Card` around the same pattern, for grids of stats.
- **PageHeader / SectionHeading**: display-face titles with the spacing above.
- **Input / Select / Textarea / Field**: label, hint, error (announced, `aria-invalid`), `mono` for numeric entry. 44px tall, accent focus border. Use these instead of raw inputs.
- **Modal**: dialog semantics, Esc/backdrop close, scroll lock, focus restore; bottom sheet on phones. Inline `onClose` arrows are safe (the latest one is read from a ref).
- **EmptyState / ErrorState / LoadingState / Skeleton**: one trio for "no data", "failed", "pending"; Skeleton when the layout is known.
- **Badge, ProgressBar, SegmentedControl**: unchanged API.
- **SectionNav**: in-page category navigation: scrollable pill row on phones, vertical list from `lg`.
- **Charts** (`components/common/Charts.tsx`): `LineChart` / `BarChart` use chart tokens, so they follow the theme; pass `var(--chart-n)`, never hex.

Legacy `.reshape-card`, `.reshape-card-subtle`, `.reshape-card-interactive` still work (they keep their border). Prefer `<Card>` in new code.

## Workout tracker (reference screen)

`WorkoutSessionTracker` is the reference for dense logging UI: a sticky summary header (name, clock, set progress, primary Finish), a toolbar row, `ExerciseCard` (`components/workouts/`) with `SetRow` grid rows, shared `Modal` for every dialog, and a compact `RestTimer` dock. Notes for reuse:

- `cn()` is a plain joiner, not a class merger. Do not rely on a later class overriding an earlier one for the same property; use a prop (`compact`, `iconOnly`) or a responsive variant (`max-sm:`, `sm:`) instead.
- `position: sticky` inside `<main>` needs `overflow-x-clip` (not `-hidden`) on `<main>`, since `hidden` turns it into a scroll container.

## Rules

1. No hex colours in components; use tokens (charts: `var(--chart-n)`).
2. One card style: `Card` (or the legacy class). No per-screen shadows, glows, or gradient fills.
3. Touch targets at least 44px on touch devices; inputs at least 16px font on phones (handled globally).
4. Nothing below 12px (`text-label`). No new `text-[Npx]` under 12.
5. Few borders: separate sections with space first, a surface change second, a border last.
6. One uppercase eyebrow per section at most; no uppercase on buttons or badges.
7. Every screen needs a loading, empty and error state from the shared trio.
8. Respect `prefers-reduced-motion` (handled globally; do not add motion that is only decoration).
9. Check both themes, at 375, 768 and 1280px, before merging.

## Adoption (audit of `main`, Oct 2026)

Screens already on `ui/`: Dashboard (+ scorecard, muscle map), Navbar, Auth, Landing, Video Library, Adaptive Review modal, Nutrition (view, goal gauge, Goal Wizard, hydration), Progression, Home.
Not yet on `ui/`: Workout tracker, Reports, Timeline, Coach Iron, Plans, most modals. Settings & Profile moved onto `ui/` in phase 4 (see Settings conventions).

Suggested redesign order: (1) Workout tracker, (2) Nutrition, (3) Progression / Overload Engine, (4) Timeline + Reports, (5) Home, (6) Coach Iron, (7) Body & Body Scan, (8) Settings + Plans + remaining modals.

## Nutrition conventions

- Macro colours come from `MACRO_META` in `components/nutrition/MacroBar.tsx` (protein = `--chart-1`, carbs = `--chart-2`, fat = `--chart-4`). Use it for any new macro UI rather than picking colours per screen.
- Calories and macros are summarised once, in `NutritionGoalGauge`. Don't repeat the same totals in another card on the same screen.
- Hydration uses `info` for progress and `success` once the target is reached.
- Nutrition dialogs use `Modal` + `Input`/`Select`/`Textarea`; Barcode Scanner (camera UI) is intentionally untouched and still uses its own styling.

## Progression conventions

- Screen: `components/progression/ProgressionView.tsx`. Engine (`utils/progressionEngine.ts`) and `utils/calculations.ts` are the source of truth for every number; the screen never recomputes volume, 1RM or top weight.
- Display-only helpers live in `utils/progressionPresentation.ts` (date-range filter, last-vs-previous comparison, weight-record list, signed-delta formatting). Keep new presentation logic there so it can be unit-tested.
- Series colours: line charts pass `var(--chart-1)` (load) and `var(--chart-2)` (reps); never hex.
- Direction of change is always icon + signed text (`DeltaChip`), never colour alone. Overload status is a `Badge` with an icon and a text label.
- Date range (30 days / 90 days / All time) only affects the trend charts. Headline metrics, the last-vs-previous comparison and the record list always use full history.
- Exercises with no completed sets show `EmptyState` instead of zeroed metrics or empty charts; a range with no sessions offers "Show all time".

## Home conventions

- Screen: `components/home/HomeView.tsx` (data load, header, layout) + `HomeSections.tsx` (one card per purpose: workout, nutrition, progress, Coach Iron, body, more). The older "Overview" tab (`DashboardView`) is a separate screen and was not changed.
- Every number comes from an existing source: `db` getters, `resolveActivePlan`-style plan lookup, `calculateVolumeLoad`, `calculateHydrationGoal` (same goal the water logger shows), `extractExerciseHistory` + `weightPrHistory` (records). Display-only grouping lives in `utils/homeSummary.ts` so it is unit-tested; Home never recomputes 1RM or targets.
- Nothing is invented: no readiness score, no tier ladder, no fallback calorie targets. A missing target shows "No calorie goal set" with a link; no logs shows an empty state; a first-ever log is not called a record.
- "Today" uses `getCurrentDayKey()` (UTC day key), like the Workout and Nutrition screens.
- Coach Iron card only lists saved overload recommendations and links to the coach. It never calls the AI service on render.
- Body card shows weight only. Body Scan results and body-fat estimates stay on the Body screen.
- Layout: single column on phones in priority order (workout, nutrition, progress, coach, body, more); `lg` = 3-column grid with workout and progress spanning two columns and nutrition tall on the right.
- Status is always text plus an icon or label ("kcal over", "Goal reached", "Workout logged today"), never colour alone.

## Settings conventions

- Screen: `components/settings/SettingsView.tsx` owns one profile form state, the category (`SectionNav`) and the save bar. Panels are small components: `ProfilePanels.tsx` (Profile, Training, Units), `AppearancePanel.tsx`, `NotificationSettings.tsx`, `DataPanel.tsx` (+ `DataControls.tsx`), `AccountSecurity.tsx`. `ProfileOverview.tsx` sits above the nav and always shows the saved profile, never the unsaved form.
- Profile, Training and Units share one form and one Save, so edits survive switching panels. Appearance, Notifications, Data and Account act immediately (as before) and are never nested in that form.
- Unsaved changes: the save bar appears whenever the form differs from the stored profile (`isProfileDirty`), with Discard and Save changes. It is `fixed` above the mobile bottom nav and inline from `lg`; `sticky` does not work inside `<main>` because it is `overflow-x-hidden`.
- Validation (`utils/profileValidation.ts`) checks only fields the person changed, so an older profile with unusual stored values can still be saved untouched. Height keeps its own unit-aware check. A failed save jumps to the first panel with an error.
- Layout helpers: `SettingsCard` (Card + SectionHeading) and `SettingRow`/`SettingRows` (label, helper text, control; stacked on phones). Use them rather than hand-built cards.
- Destructive actions use `Modal` with a danger `Button`, and keep their confirmation steps (typed word + password for account deletion, per-category confirm for data deletion, confirm for full reset).
