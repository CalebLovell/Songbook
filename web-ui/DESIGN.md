# Design system

Tokens live in `src/styles.css`; this file says what they mean and when to use
them. Each token is registered in `@theme`, so a class names it directly (`bg-meadow`,
`border-line`, `gap-page`) rather than through `bg-[var(--meadow)]`. New spacing
tokens also go in the `cn` merge config (`lib/utils.ts`), which otherwise keeps both
`gap-2` and `gap-page`. The visual reference is the "Songbook Design System" canvas
on claude.ai.

## Principles

- **Paper for content.** Content sits on `Card`s (`ui/card.tsx`: white, `--line`
  hairline, 4px radius, `p-page`) on the paper ground. Cards never nest: a figure row
  inside a card stays flat, not more cards.
- **The sidebar is an inset card** on desktop (`site-sidebar.tsx`), with paper
  around it. Page content fills the remaining width; no max-width column.
- **Show the bird.** Any list of species uses the species-row idiom:
  `SpeciesThumbnail` + `illustrationUrlFor(sciName)`, common name over an
  italic binomial, `odd:bg-meadow` zebra, no label→value rows. A
  species without a painting shows its reference photo
  (`reference-photos.ts`), square-cropped to fill the slot with the 4px
  radius, and no tag or tone. With no photo, or when the photo can't load, it
  shows its group's plain muted glyph (`SpeciesImage`), never initials or a
  tinted box: a bird, or a paw for any mammal. Each group has one glyph, the
  same on every page (`lib/species-icons.ts`).
- **One instrument.** Every figure is the same size, face and weight
  (kicker label + 20px semibold tabular value).
  Where a row of figure cards gets too narrow, the whole row steps down to
  16px (and, narrowest, drops the icon) rather than truncating a value.
- **Stable under the cursor.** Fixed slots and floored line boxes, so data
  arriving never shifts a control.
- **Zod guards the edges, both ways.** What comes in and what goes out is checked
  against a Zod schema, never by hand-written checks. Every search param and server
  function input follows this; server function outputs still need bringing in line.

## Color

Nine named colors: `--paper` `#fbfdf6`, `--paper-raised` `#fff`, `--meadow`
`#f8faf2`, `--sage` `#c5ccb6`, `--sand` `#c69a58`, `--clay` `#9c4a34`,
`--bark` `#472f1d`, `--moss` `#203b14`, `--ink` `#0a1d08`.

Everything else is a `color-mix(in oklab, …)` of those (black is also fair
game as a mix ingredient: secondary text is a neutral grey, so the page isn't
green all the way down). Use the named token
for a meaning; don't write a new mix inline when one exists:

| Token | Use |
| --- | --- |
| `--line` | every border and hairline (moss 15%) |
| `--track` | unfilled remainder of a bar (moss 28%) |
| `--hover-line` | border of a linked card on hover |
| `--focus-ring` | keyboard focus, 2px outline, 2px offset; drawn inset on a segment of a joined control (`JOINED_CONTROL_CLASS`), whose group clips outside it |
| `--muted-foreground` | secondary text (neutral grey, black 49%) |
| `--shade` | the tint of every shadow and dimming backdrop: ink in light, black in dark (never thin `--ink` for a shadow, it turns into a glow in dark) |
| `--scroll-shade` | the bottom edge of a list that scrolls inside its card while rows sit below it (moss in light, black in dark) |
| `--icon-well` | round background behind a card's leading icon |
| `--row-selected` | a selected row in a list or table |
| `--tile` | a species cell's fill in Timeline's grid, a step off the card (sage); loading bars on it use `--line` |
| `--row-well` | the slack under a paged list's rows on a short page (`RowWell`) |
| `--toast-{success,warning,error}-fill/-line` | outcome tones: toasts, Station cards, quiz answers, warning wells; title is moss / bark / clay, neutral toasts stay white |
| `--correct` | the words and marks of a right quiz answer: a clear green, since small moss text reads as black; a wrong one is clay |
| `--sunrise` / `--sunset` | the sunrise icon (dusty terracotta) and sunset icon (night blue-purple, a literal per theme), never their times or other marks; muted, but 3:1 or better on a card |

Confidence pills are three bands, not a ramp (`lib/confidence.ts`): green at
90% and up (`CONFIDENT_MIN`, the same line review uses), amber from 80%, and
red-orange below that, judged on the rounded percent the pill shows. A smooth ramp turned every score into the same olive, so
the bands carry just enough chroma to tell apart at a glance; any more and a
column of them shouts. Each theme sets its own
fill and text lightness (`light-dark()`); every band clears 5.5:1. Destructive is clay. Single-series charts are moss. Heat
shading is a continuous ramp from a pale moss wash to full moss, log-scaled,
with one scale per chart topped by its busiest cell across every row -- never
a row's own peak (`lib/heatmap.ts`). The ramp steps over the mixes where neither
digit colour reaches 4.5:1.

### Dark theme

One dark theme, a warm neutral charcoal, set by `data-theme="dark"` on
`<html>`. The choice is Light, Dark or System (`lib/theme.ts`), made in the
`ThemeSwitcher`: a full-width segmented control (icon and label per segment)
directly above the status bar at the foot of the sidebar and phone drawer.
It is never a nav row and never in the wordmark band or drawer header. Light and
Dark are saved; System clears the save and follows the device live. A
`ScriptOnce` in the root sets the attribute before first paint, so pages never
flash light.

It overrides only the named colors and the few mixes that assumed a white page
(`:root[data-theme='dark']` in `styles.css`): `--paper` `#1a1a19`,
`--paper-raised` `#232321`, `--meadow` `#2c2d29`, `--sage` `#43443e`,
`--ink` `#ecebe4`, `--moss` `oklch(0.74 0.05 135)`, `--sand` `#d3a964`,
`--bark` `#e6cfb0`, `--clay` `#e08b74`. Lines and tracks thin `--ink` instead
of moss; secondary text is ink 60%. Every other token follows from the mixes.

Green splits in two in dark. `--moss` is a soft, low-chroma sage for green
text, charts and the heat ramp: a saturated light green read as a neon
terminal. Solid fills (`--primary`) stay the deep forest green,
`oklch(0.44 0.065 135)`, with ink text on top.

- A solid green fill is `bg-primary text-primary-foreground`, never `bg-moss`
  with text: in light the two match, in dark moss is too pale for light text.
- Text on a clay fill is `text-paper-raised`, never `text-white`.
- Heat-map digits pass the theme to `heatColor`/`heatInk`: dark mode skips a
  wider band of the ramp (55–72% moss) where neither digit colour reaches 4.5:1.
- Prefer a token. Reach for Tailwind's `dark:` variant only where a value can't
  be a token (an SVG data URL, like the row checkbox's check).
- An inline hue tint uses `hueTint` (`species-flag-pills.tsx`): the same fill
  mix in both themes, and `light-dark()` text that lightens in dark.
- Illustrations are transparent cutouts and need no dark variant. At thumbnail
  size on the Filters groups they get a fine light edge, so a cricket or train shows.
- A canvas reads its colors from the tokens when it paints (`plotColors` in
  `lib/spectrogram.ts`) and repaints on a theme switch; never bake RGB values
  into a canvas.
- `public/offline.html` can't load the stylesheet, so it carries its own copy
  of both palettes; change it alongside `styles.css`.

## Type

Georgia for everything: headings, body, controls, figures. Numbers use
`tabular-nums`. Monospace only for code and paths.

Dates are always "Sep 29, 2026" and, with a time, "Sep 29, 2026, 12:15 PM"
(`lib/date-format.ts`). Counts use thousands separators; a slot too small for
the full figure (a heat-map cell) shortens past three digits: 1k, 1.2k, 300k,
1m (`compactCount`).

- Page title: 20px bold
- Figure: 20px semibold, tabular
- Count: `Count` (`ui/count.tsx`), 13px bold ink, tabular. Every count of birds or
  detections in running UI (a species row's total, a "117 detections · 30
  species" readout) uses it. Headline stats stay Figures; numbers drawn inside
  a chart (heatmap cells, bar labels) and table cells keep their own sizes.
- Body 16px, secondary 14px, species binomial 14px italic
- Kicker: `Kicker` (`ui/kicker.tsx`), 11px, 700, uppercase, 0.16em tracking, moss
- Controls: 11–14px, weight 500

## Shape, spacing, motion

- Radius: 4px cards and buttons (`rounded-md`), 6px nav rows, 2px tooltips,
  pills fully round.
- Spacing: 16px is the unit for card padding, gaps between cards and the
  page gutter -- `--page-gap`, 8px under 400px. The same gap separates the
  controls in a toolbar or a row of buttons (search, menus, toggles,
  buttons), side by side or stacked; only a segmented control's own
  segments are joined. The one other exception is the recording player's
  strip under its spectrogram (play, time, date, confidence): a fixed 8px
  (`gap-2`) at every width, because the wider gap looked worse there.
- Gaps are measured between what is visible, not between hit areas. When
  two controls both carry invisible padding (a round icon button beside the
  wordmark's hover pill), pull one in with a negative margin so the visible
  gap matches the gutter -- the menu bar's wordmark sits `-ml-2` against the
  menu button.
- Search boxes all read "Search…" (one ellipsis character), never what they
  search; the specific scope goes in the `aria-label`.
- Motion: 180ms ease for color/border/lift; `animate-rise-in` 700ms on mount;
  `animate-flash-in` 2.4s sand highlight for new arrivals; charts 500ms.
  The collage pops each bird in once (a bird heard later pops alone) and a
  refresh that resizes birds glides them over 500ms; it never redraws whole.
  Only linked cards lift on hover, and nothing inside them moves (a painting
  that grew on hover was tried and dropped; the collage is the exception). Data that replaces a skeleton fades in over 150ms:
  a card's children (never its header, marked `data-slot="card-header"`, so a
  hand-built header needs the attribute too, and a child that runs its own entrance opts out with `data-entrance="own"`) fade when they arrive after the
  page settled (`useSettledFlag` on the scroll pane), so cached pages and
  navigation stay instant. Switching light/dark crossfades over 200ms (view
  transition). No page transitions, scroll reveals, count-ups or springs.
  `prefers-reduced-motion` stops all of it (`styles.css`, `useReducedMotion`
  for charts).

## Components

- **Styling lives in the component.** A repeated look is a component with Tailwind
  classes in its own file, not a class in `styles.css`. That file holds tokens,
  `@theme`, base element rules, `@keyframes` and overrides of markup we don't own.
- **Links and buttons**: `@layer base` gives links their moss text and every link
  and button the 180ms motion, so a utility on one always wins. A link drawn as a
  button (`data-slot="button"`) takes its colours from the variant instead. Don't add
  `transition-*` to them; the base rule is the house motion.
- **Page wrapper**: every page sits in `PageWrap`. Its gutters and a card's padding
  use `--page-gap`, so all of them halve together under 400px.
- **Button** (`ui/button.tsx`): the default size is `xs` (24px). Pass glyphs
  via `icon`, never as children, so padding stays constant.
- **Control height**: the toolbar row under a page's header, the inputs,
  selects, toggles and joined controls that share its family (`h-8.5`), and the
  sidebar's nav rows stand 34px with a mouse. Everything else, such as plain
  buttons and pagers, stands 32px at most. On a touch screen (`pointer-coarse:`) the
  full-height controls step up to 36px for an easier tap, and the sidebar's nav
  rows to 38px, the one exception, since the drawer is a list of taps.
- **Toggle group**: on = `bg-primary text-primary-foreground`; segments share borders.
- **Player controls**: play is the primary action and stays filled, showing its state by
  icon (play/pause). Options beside it, such as loop, are outline toggles that fill only
  while on (`aria-pressed`). Making play an outline toggle to match was considered and declined.
- **Input**: focus is shown by a `--focus-ring` border, not the outline. Fields and checkboxes keep the
  site's light borders even though they fall short of 3:1 (WCAG 1.4.11): a darker line was tried and looked wrong.
- **Nav rows**: active is marked by fill alone (a step deeper than the meadow
  hover), never bolder text.
- **Sidebar**: logo, then site search (species, pages, filtered detections;
  `/` to focus), then two nav sections: Explore (Today, Timeline, All Birds, Detections,
  Learn) and Manage (Review, Station, Filters, Settings) right below it. Nothing else sits low in the sidebar except the foot: theme switcher, then a full-bleed status bar under a hairline, in the sidebar and the phone drawer alike (the slot under the wordmark belongs to the site name). The bar shows station status on the left (a moss dot that pings while listening, a still grey dot when Offline or Unknown; it links to Station) and `Songbook <version>` on the right, linking to the GitHub repo; the version is the release tag baked in at build time (`VITE_SONGBOOK_VERSION`), so dev builds show just Songbook. It is the only place status shows; Live's Now header carries none. The foot keeps a fixed 1rem gap on every width, like the nav rows above it; `--page-gap` halving on phones is for page cards, not the drawer.
- **Demo card**: only on the public demo, above the theme switcher, never a nav row. One line of
  bold title and one muted line, linking to the clip recordists' credits, beside a 36px round
  icon well, then a 34px borderless icon action to the waitlist. Both lines truncate; they never wrap.
- Nothing in the app is centered on the page.
- **Descriptive copy**: titles, descriptions and body text say what a thing is, in a
  passive, general voice, never what to do there or how it came about ("The station has no
  name", not "Give the station a name"). Buttons carry the next step. Anything that needs
  explaining (what a status means, why a list exists) goes in an `InfoTip`, written as
  plainly as possible, one per subject (a page's toolbar holds at most one, as a white button
  the height of the controls beside it: `size="control"`). Page
  headers never carry an info icon. Outside a card header, an icon sits flush with the
  content's right edge, never in the gutter.
- **Error and status copy**: short, generic and clear ("Something went
  wrong. Try again."), never chatty phrasing like "That didn't work". Pages
  never name Pi scripts, commands or logs; setup steps live in the README.
- **Status pages** (`StatusPage`): a masthead, then one `PageStatus` card. Card titles
  stay generic ("Not found", "Error"), the body is one line that names what happened, and
  the buttons carry the next step, never the text. One primary button, the rest
  outline. A route error keeps the masthead of the section it happened in
  (`sitePageFor`); anything specific goes in the collapsed Details footer. A 404 offers
  the closest page (`closestSitePage`) as its primary button when there is one.
- **Empty states**: `EmptyNote`. The bird page's Best recording card instead keeps
  its plot: `QuietSpectrogram`, a faint noise floor with a muted icon and the message
  centered, and no controls. It stays generic, never saying why a clip is missing.
- **Loading shells**: navigation is instant. Page data lives in React Query,
  never in loader promises: a loader only calls `prefetchInBrowser`, and each
  part that needs the data calls `useQuery` and renders its `…Skeleton` until
  `data` arrives -- no Suspense, so hydration can't strand a shell. Paging or
  filtering shows the skeleton too, never old rows. A skeleton stays up for at
  least 200ms through `useSkeletonMinimum`, because a brief loading moment feels
  better than a flash; cached data skips the skeleton altogether, and a full page
  load adds no hold because the skeleton is already showing. A paged view keeps its
  frame and pager mounted through its skeleton, so only the rows swap and paging
  and sorting keep keyboard focus.
  A card that waits on chained queries keeps one skeleton mounted through all of
  them: a second skeleton would fade in over the first and read as a flash.
  A page keeps one tree mounted from loading to loaded, so its masthead,
  toolbar and labels never remount: a separate whole-page skeleton fades them
  in a second time, which reads as a flash.
  Page queries spread `PAGE_QUERY`, or `FORM_QUERY` when a form seeds from the
  data once (no cached copy, so never an old revision). Neither refetches on
  focus. Data refreshes on navigation, after a change (`invalidateQueries`), and
  when the station's name or artwork changes (`refreshAllData`). Pull to refresh clears the cache
  instead (`reloadAllData`), so every card shows its skeleton while it
  reloads, even when nothing changed. Loaders still `await`
  what `head` or `notFound` needs.
  New code arrives by a full reload, never a data refresh. Every page checks
  the station's release every 5 minutes and on focus (`useFollowRelease`). A
  page left on an old release reloads itself once it is hidden, or after 5
  minutes untouched, but never while audio plays or a field has focus. Pull to
  refresh reloads the whole page when a newer release is out, and the Station
  page reloads as soon as an install it is watching finishes.
  Anything that doesn't depend on the data (titles, labels, controls driven
  by the URL) renders as itself at once. Every card that fetches has a
  `…Skeleton` beside it, built from the card's own markup and shared class
  constants so the two can't drift: `ShellText` for each line of text (an
  empty line in the real type, bar drawn over it), `ShellSized` around a real
  control for its exact box, `ShellFigure` (a small rectangle) for a figure
  in running text, and one plain rectangle for a chart. Loading and loaded
  must measure the same; only row counts that depend on the data may differ.
  Text whose wrapping depends on the data (a bird's name, a date beside
  controls) uses its real string as the `ShellText` strut: the last data
  shown when there is some (`useLastDefined`, so a pull to refresh keeps its
  shape), else a typical sample. The strut itself never shows. Better still, keep
  a line fixed and put its numbers elsewhere: the Filters checks describe
  themselves in fixed text, and only their switch waits.
  A card whose content depends on the data waits as one plain rectangle, not a sketch of
  what is coming (that was tried on Filters and looked busy). Filters' Exceptions, last on
  its page and of any length, fills the rest of the page until it loads.
  Shells show from the first frame and content replaces them in place, fading
  in over 150ms (see Motion). The collage is the one exception: its picture area draws no shell
  (the birds' pop-in is its loading cue), stays empty until every painting is
  decoded, then the birds pop in in a random order, kept for the
  life of the layout so a resize doesn't reorder them (500ms each, starts
  spread over 1s). A reshuffle pops them in again in a fresh order.
- **Keyboard**: every page opens with a skip link, and a page change moves focus to
  `main` (tabindex -1, never ringed) and speaks the title. A scroll key with nothing
  focused goes to `main`, the only scroller. Page-wide single-key shortcuts ignore
  anything typed into a field, and Enter never fires one over the focused control.
- **Chart tooltip**: one line, "6 AM — 1,284 detections", only the bucket bold.
  Pointer-only.
- **Charts**: hidden from assistive tech and not tab stops; `ChartDataTable`
  gives screen readers every value. Axes are zero-filled (always 24 hours, 12
  months). A `ResponsiveContainer` needs a `minHeight` floor or it can measure
  zero and draw nothing; count axes use `width="auto"` so five digits aren't
  clipped. One series, no legend. A ranked list's bars scale to its own leader.
- **Heat maps**: the timeline's has one line per species and 24 equal
  columns that never shrink under 1.75rem, stack or scroll, and widen with the card. Names
  truncate to make room, and a
  card under 56rem drops the hours. A zero is an empty cell with no digit. The
  bird page's year grid scrolls inside its card on a phone, opens on today for
  the current year, and never draws a day still to come. Only days with detections
  are links; together they are one tab stop, walked in date order with the arrows.
  Their 12px squares miss the 24px target size, a known gap kept for the look. Hour bars on a species
  cell are the one exception to the shared heat scale: they compare a bird only
  with itself, as a linear share of its own peak.
- **Grid** (`species-grid.tsx`): the Timeline's second view. One Activity
  card, whose own color runs unbroken behind the species cells; the cells are filled
  with `--tile`, with page-gap gutters between them, never dividers or borders. Each cell is one link; hovering it
  underlines the name, since only cards lift. A cell's upper section keeps its count
  in the top right corner whether or not the bird has highlights; highlight icons
  sit in the bottom right corner below it, and the skeleton draws both.
- **Collage** (`collage-card.tsx`): the Timeline's third view, after List and
  Grid (Images icon), drawn from the same rows for whatever window is shown, and
  Live's day; it is not a page of its own. Painted birds only, packed centre-out in an
  ellipse shaped like the card, their areas set by detections^0.65. The flock
  is drawn as large as fits: the layout searches for the biggest scale at which
  every bird still packs inside the card's padding, so it fills the card and
  shrinks together rather than clipping a bird. A resize repacks once the size
  settles (150ms). From `xl` the card stands as tall as the window allows under
  the masthead and toolbar, so the flock fills the screen without scrolling;
  below that it is 70vh, between 28rem and 48rem. An empty window's card is
  only as tall as its message. Birds may share bounding boxes but never silhouettes (alpha
  masks, `lib/collage-layout.ts`), and every silhouette keeps a one-cell gap to
  its four side neighbours (cells are 1/280 of the card's long side, so the gap
  scales with the card; wider gaps read as scattered stickers and touching
  outlines as a clump). The pointer and clicks hit-test the same masks, so the
  bird under the cursor is the one you get. Hovering enlarges that bird
  slightly (3%, 180ms) and pops a one-line tooltip over it ("Blue Jay — 1,284
  detections", name bold, below the bird when it touches the top edge); the
  rest stay as they are (dimming them felt glitchy). Touch and pen have no
  hover, so their first tap on a bird lifts it and shows the tooltip as a link
  with a chevron; tapping that bird again or the tooltip opens it, and a tap
  anywhere else dismisses it. A mouse click opens the bird straight away. This is the one place a
  hover grows an image. Names stay off the collage itself (nesting them along
  each bird's edge was tried and dropped). From `md` a
  narrow list to the left of the flock names the shown birds, busiest first, each
  row like a List-view row (painting thumb, name, total) on one 32px line, the name
  in List view's moss 14px semibold; a second line for the
  scientific name, Visit log's larger text, ink names and hairlines between rows were
  tried and dropped. The list scrolls inside the card on a
  tighter inset than the card's own: `py-2` on the list and `px-3` on its rows leave 12px
  from the thumb box to every edge. The paintings float inside that box, so the full
  `p-page` measured level with the header but looked loose, and a flush top looked cramped.
  Each row spans the list from the card's border to the hairline beside the flock, its
  side padding inside the row and its focus ring inset.
  Each row is one link to the bird: hovering or focusing a row lifts that bird
  and pops its tooltip, and clicking it opens the bird (rows as toggle buttons
  that pinned the label were tried and dropped: reaching the bird took too
  long). Hovering a bird highlights its row. Birds are a mix of perched and
  in-flight paintings: a quarter of those with a flight painting fly (20% to
  70% were compared), spread evenly across sizes by ranking the birds by
  detections, cutting them into one band per flier and flying one random bird
  in each band (`lib/collage-birds.ts`). A new draw is made each time the card
  loads, and a "Reshuffle" text button (a shuffle icon on phones) at the right of its header draws
  again, styled as a header text button
  (`CARD_HEADER_TEXT_BUTTON_CLASS`). A station that prefers photos gets a photo mosaic instead:
  every bird in the window as its photo, a rounded square (the photos aren't
  cutouts, so they can't nest), sized and packed the same way, with the muted
  group glyph where there's no photo. No bird flies and there is no Reshuffle.
- **Heat map text**: the timeline's hours are hidden from assistive tech, and a hidden
  table gives every species by hour at any width. A narrow card drops the hours for
  sighted users; that is a known gap against reflow, kept on purpose. Each
  species row is one link to the bird, from the card's edge up to the hours
  (the name's link stretches over the row); flag pills and hour cells sit above
  it, so only the hours stay out of the link.
- **Filters**: one page, no tabs: Groups, then Location and Rare species (a card each, side by
  side where there's room), then Exceptions, each under a card header. Rows are tight and
  equally tall, with descriptions kept to one line; a group's names only the three things its
  pictures show, in their order, then "etc.". On phones a group's words stand over its pictures
  and switch. The page only sets things: no charts, maps or species lists. A group says Keep or
  Ignore, since it is what gets through; Location and Rare species are the filters, so they say
  On or Off. Reset sits in the header card, on its own line on phones. No info button: the header line
  and each card say it all.
- **Exceptions** (Filters): only the species set to Always or Never, by name, never a table of
  every species. The header holds the count and "Add a species", which opens a search over all
  of them; with none set, one line says the filters decide. Rows are painting, name, choice and
  remove, all the same height (long names are cut off, never wrapped), in two columns where there's room, so
  thirty stay readable. A choice saves at once, with no confirmation, since it is as easily set
  back. Every backup holds the exceptions, so nothing offers them on their own.
- **Tables** (Detections): one grid with the header, body and
  rows as subgrids, so only the rows scroll and the columns still align. Header,
  rows and footer stand the same height. Width follows the card: under 42rem the
  headings give way to one sort menu beside the search box (as on All Birds), and
  once the toolbar stacks, that search row sits directly on the table with any
  other rows (date range, list tools stretched full width) above it. The
  binomial stacks under the common name, and the header strip holds only "Select
  all" and, on the right, the total or the status tip. 42rem and 54rem each
  bring columns back, row numbers only at 54rem. Rows never scroll sideways: names truncate so the last
  column always sits inside the card. Only
  the selection column (2.5rem) and the last column are pinned; the rest share
  the width. Row numbers count on across pages (`IndexDot`). The footer is one
  line that keeps its height whatever is ticked: range on the left, stepper on the
  far right, and selection actions beside the range once something is ticked,
  never as dead buttons. Those actions stand as tall as the stepper, and the
  selected count and clear button stay at every width. A card too
  narrow for all of them turns the status buttons into a select, and under 28rem
  the range gives way while something is ticked. Shift-click applies the clicked
  box's new state back to the last box clicked, and repeating it on the same box
  flips that whole range back. On a Detections card under 42rem the selection actions
  take the total's place in the header strip, because the footer can sit below a phone's
  screen. A row with a checkbox carries no links: a click
  anywhere on it, shift-click included, acts as a click on its box, except on its
  own buttons or while dragging to select text (`selectableRowProps`). Names and
  dates there are plain text, not moss. On Detections
  the Recording column holds Listen and, 8px (`gap-2`) to its right, an outline icon button
  that downloads that clip, named `<species> <date> <time>` (`clipDownloadName`) rather
  than BirdNET's file name. A skip link passes the rows to the
  footer, and Enter on a row's checkbox does the same. Cells render in place, never
  as components, so ticking a row keeps focus on it.
- **Segmented controls** never wrap. Stretched across a phone, each segment is as wide as
  its label plus an equal share of the spare room, with the label centered, never equal widths.
  Where the segments no longer fit they become
  a native select in the same control dress, so a phone opens its own picker.
- **Date controls** show the house format with the native input laid invisibly
  over it, and a click calls `showPicker`. Where a browser has no real picker for
  the type, the overlay comes off and the arrows do the work. The date never
  truncates: the stepper keeps its full width, and the controls beside it give
  way first (Timeline's segments turn into a select under 880px and the row
  stacks under 520px).
- **Timeline's view switch** (List, Grid, Collage) ends on the right edge of the
  Activity card it controls from 1800px, where Highlights sits beside the card.
  Below that it sits just before the date stepper.
- **Touch type**: fields use 16px under `pointer-coarse`, so iOS doesn't zoom on
  focus. This keys off the pointer, not the viewport width.
- **Flags** (New, Rare, Vocal, After dark, Returned, Regular) stack, render as glyph pills
  with their name in the tooltip, and share a tint with the Highlights line of
  the same name. Their tints never reuse the confidence scale.
- **Recordings**: a bird call has no words, so clips carry no caption track.
  `RecordingButton` where only a button fits, `SpectrogramPlayer`
  where there's room. One clip sounds at a time across the app. Accessible names
  name the bird, except in the quiz, where that would give the answer away, and
  contain any visible label. Give
  the player a `key` per clip; it moves the playhead by `transform` written to the
  DOM, never through React state. Spectrograms draw in the browser, capped at
  15kHz, on the paper-to-moss ramp.
  Best recording labels who sings when (`lib/clip-marks.ts`): labels only, no
  shaded bands (they were tried and dropped as clutter). BirdNET gives only a
  3-second window per detection, never a pitch, so a label sits at its window's
  time, never on a pitch. The bird's own label is filled; every other detection
  whose window falls in the clip gets an outline label, and one species'
  touching windows share one label. A clip is padded evenly around its window
  unless it was cut at a recording's edge. A clip shorter than
  `EXTRACTION_LENGTH` is such a clip, and which edge can't be known, so only the
  bird's own label shows, at the clip's start. Labels sit at the top of the
  plot, on up to three rows, and the rest are dropped. A label is a button
  beside the slider, never inside it: a tap seeks to its window and plays.
  Detection times are whole seconds, so a label can be up to a second off.
- **Confirmations** all use `ConfirmDialog`: full-size buttons, an icon on each,
  Escape cancels, focus starts on Cancel. Both are `type="button"` because the
  dialog often sits inside the form it guards.
- **Modals** are Radix: `ConfirmDialog`, `ModalDialog`, or `InfoTip`. They hold
  focus and hide the page behind them, then give focus back to what opened them,
  or to `main` if that has gone. None is ever taller than the screen: the card scrolls, and a
  longer form (Detection, Location) scrolls only its fields, so its title and Save always show. The menu drawer does the same by hand so it can
  keep its slide.
- **Sharing**: Share opens a modal holding an image of the window; opening it
  sends nothing, and there is no text summary. A Top Birds / Highlights toggle,
  opening on Top Birds, picks between two 1080×1920 portrait cards drawn on a
  canvas in the browser (`lib/share-image.ts` picks what goes on them,
  `lib/share-image-canvas.ts` draws them). It is hidden, leaving Top Birds, when
  the window has no highlighted bird, and Share is disabled when nothing was
  heard. The cards differ only in their rows. Top Birds lists the top five birds
  with thumbnails and counts, busiest first and without rank numerals. Highlights
  shows one bird for each highlight the window has, in the Highlights card's
  order, its thumbnail and name on the left and the highlight's name as a muted
  kicker on the right; a bird leads a second highlight only when that one has no
  other bird. Both run header, collage, rows, then totals (the other orders were
  tried and dropped). The totals (detections, species, peak hour) are spaced edge
  to edge (the first and last touch the margins, the gaps between are equal, each
  halved by a vertical hairline), each number centred over its label. The collage
  runs half a margin past the text on both sides; holding every block to one exact
  edge was tried and dropped. No horizontal hairlines anywhere on the card. The
  collage is packed by the same `lib/collage-layout.ts` as the Collage view, with
  its own draw of flying birds made when the modal opens, filling whatever height
  the other blocks leave. It shows every painted bird; where none is painted it
  falls back to photos, and a picture that won't load is left out before packing.
  As in the app, bird names are moss at 600 and the title is moss. The card's
  header is Timeline's own page title ("Daily — Nov 23rd, 2026", or "All Time";
  both from `periodTitle`) with the station name under it: no logo. Paintings
  stand bare, with no disc behind them. It uses theme tokens, so it matches the
  theme it was made in, and nothing is generated or sent anywhere. Both cards draw
  when the modal opens, so switching is instant. Download is always there, Copy
  where the browser can put an image on the clipboard (not on plain-HTTP LAN
  addresses), and Share as primary where the share sheet takes files.
- **Explanations**: `InfoTip` opens a modal from the info icon. `Hint` is the hover
  tooltip, and a tap opens it too.
- **Outcomes** arrive as toasts, never as a status line or coloured stripe on a
  card. A toast's colour follows the outcome, never the kind of action: anything that
  succeeded is moss, a destructive delete or reset included; a failure is clay.
- **Announcements**: anything that changes in place without moving focus and that
  a screen reader needs (result counts, a selection, a quiz guess) goes through
  `announce` or `useAnnounceChange`, which speak from one polite region. Live says
  a new main bird at most once a minute and never reads the log.
- **Headings**: a card title is an `h2` (`CardHeader`, or `Kicker as="h2"`), and
  whatever sits under it steps down from there.

## Layout

- The shell is pinned to the viewport and only `main` (`#app-scroll`) scrolls, with
  its scrollbar gutter always reserved. Scroll reset targets `main` and
  `[data-scroll-reset]`; a control that reshapes a view in place passes
  `resetScroll: false`.
- Very wide windows (past about 2000px): extra width goes to every column, not only the last.
  On Today and Timeline the Activity card keeps 60% (`BODY_CARD_WIDTH`), and the hour cells
  widen with it. The bird page's day squares grow (`--day`), so the left column does too.
  Recordings on Verify birds and Learn grow taller as they grow wider. Cards that would only
  gain empty space gain columns instead: Station four, Filters groups four, Settings two,
  Learn's answers four, Timeline's grid four and then five.
- The sidebar takes its column from `xl` (1280px), the narrowest window that still
  fits the timeline's full heat map beside it. Below that the menu bar stands in.
- Below `xl`, wherever the menu bar stands in for the sidebar (phones and
  tablets; both bars get shorter on a phone held sideways, `short:`), a bottom tab bar (`bottom-tab-bar.tsx`) also holds the five Explore
  pages, from the same list as the sidebar (`EXPLORE_LINKS`). It sits under
  `main` in the column, never over it, and pads for the home indicator
  (`safe-area-inset-bottom`, which needs `viewport-fit=cover`). Each tab is an
  icon over an 11px label in its own flush cell, with `--line` hairlines
  between cells; active fills the whole cell (down through the home-indicator
  padding) in the nav rows' active fill. Station pages stay in the drawer.
- Explore tabs remember your spot, like an app's tabs: each tab (bottom bar and
  sidebar alike, via `useTabLink` in `tab-spots.ts`) links back to the last URL you
  were on inside it, so page state belongs in search params, never component
  state. Tab pages key scroll restoration by URL, so the scroll position comes
  back too. Tapping the tab you're already on goes to its plain default.
- Anything in a variable-width track responds to its card through container
  queries, not the viewport.
- Grids holding long names use `minmax(0,1fr)` or `grid-cols-1`, never the implicit
  auto track, so a name truncates instead of widening the page.
- Cards are titled with `CardHeader`, a 45px band. Bands, hairlines and rows bleed
  through the card's padding and pad back in with `--page-gap`, never a fixed 16px.
- The sidebar's wordmark band stands `--masthead-h` with its hairline. The
  wordmark link (24px wordmark, site name under it) fills the band less 0.5rem
  on every side, so its focus ring fits inside the card.
- Mastheads stand `--masthead-h`, level with the sidebar's wordmark band. Their
  words come from `lib/page-headers.ts`.
- The bird page's visit log shows 10 rows a page and never scrolls. Its full page
  sets the row's height; the hour and month charts beside it stretch to match it,
  never the other way round.
- Empty wording comes from `lib/empty-messages.ts`: name what's missing and stop.
  A card keeps its title whether full or empty. Today drops Hourly activity while the
  day has no detections, since Activity and Visit log already say so.

## Behaviour

- **Navigation never waits on the server.** `beforeLoad` uses the browser's last
  copy of the station's name and artwork and refreshes it behind the click (`lib/site-info.ts`).
- **The URL holds the view**: search, sort, page, period, date. Typed filters
  debounce into it. The search parser is JSON, so any schema that can receive a
  numeric-looking string coerces it (`z.coerce.string()`). A page past the last
  shows the last. Search-bearing nav links set `includeSearch: false`.
- **Time**: detection timestamps are the station's wall clock with no zone and are
  printed as written. "Today" is the station's today (`lib/station-time.ts`), not
  the viewer's. Dates are pinned to en-US and window arithmetic runs in UTC on day
  strings. Ages are measured on the server from one clock reading per snapshot;
  `useAgeOffset` stays 0 through hydration and only moves them forward.
- **Hydration**: the first client render matches the server's. Browser-only values
  (the viewer's zone, sessionStorage, picker support) are read after mount, and
  focus is set from an effect.
- **Polling**: one request at a time, none in a hidden tab, and an answer older
  than the latest is dropped. Full-table reads such as Highlights run from the route
  loader, never on a poll. SQLite is synchronous, so a slow query holds the whole
  server; time filters keep a bare `Date` bound the index can seek on. Repeated
  reads go through `lib/shared-read.ts`: keyed on `PRAGMA data_version` where the
  answer comes from the database, always with a maximum age, because the clock moves
  and clips leave the disk without a commit. Clock-derived fields are stamped per
  response. `detections.Date` has `DATE` affinity, so a join to a `TEXT` date column
  needs `+d.Date` to use the other table's key.
- **Timeline**: every real day draws the normal page, whether quiet, ahead or before
  the station. The arrows walk one window at a time with no limit, and a period
  switch re-anchors on the latest day in the window with detections. Only a Daily
  address that isn't a date replaces the page. An empty station keeps its controls.
- **Today** is the station's today at a glance (since midnight), in two
  columns (from 1800px) under the standard page header (`PageHeaderCard`). The right
  column holds Visit log (every visit of the day, the newest bird first; a row
  flashes when it arrives or its visit gains a detection; one button in its
  header, Newest with a down arrow or Oldest with an up arrow, flips the list,
  starting at Newest on each page load, and scrolls it back to the top; it has no
  info popup),
  then Hourly activity: the bird page's Detections by hour card as bars, each colored
  by the Activity heat ramp (`heatColor`, log scale, the busiest in full moss) (same
  header band, grid, axes, hover popover and cursor band, hidden from assistive
  tech beside its own data table, no tab stops). Every hour without detections,
  quiet so far or still ahead, keeps a short `track` stub (a stacked series left
  out of the popover, a fixed 3px), so the day reads as 24 slots, and any hour
  with a detection draws at least 6px so it always stands taller than a stub. Timeline
  shows the same card (`components/hour-bars-card.tsx`) beside Highlights, summed
  over whatever window is shown, in place of a line chart. The collage is
  Timeline's Activity card unchanged, title and Reshuffle included; overnight its
  header summary starts with Yesterday. The card is always Timeline's size: the full content
  width below 1800px, and from 1800px Timeline's 60% (never under 72rem) on the left, with Visit log
  over Hourly activity in a right column that takes whatever width is left. Visit log's rows
  scroll inside its card, under a 26px straight `--scroll-shade` along the bottom edge while
  rows sit below it (`useRowsBelow`), gone at the last row and never over the scrollbar: stacked, the card stands at most clamp(20rem, 60vh, 36rem); from 1800px
  both columns are as tall as the window allows under the header, Hourly activity
  keeps its own 18rem and Visit log fills the rest, so the page doesn't
  scroll (with no toolbar above it, the collage is taller than Timeline's there).
  In one column (below 1800px) it stacks: header,
  Activity, Hourly activity, Visit log. That is also the source order at every
  width: from 1800px grid placement, never `order`, puts Activity on the left and
  Hourly activity under Visit log on the right. Hourly activity has no tab
  stops, so keyboard focus still runs Activity, then Visit log. The bars and
  collage read Timeline's Daily query (`timelineQuery` in
  `lib/timeline-page.ts`), so the pages share a cache; the list comes
  from the polled snapshot, and the day cards refetch only when its newest
  detection changes. The collage repacks only when a bird or its count changes.
  Until today's first detection everything shows yesterday, so the page isn't
  blank overnight. Live carries no Highlights and no audio stream: Highlights
  belong to Timeline with its Share, and Listen is a Station card.
- **Displays** are optional small Wi-Fi screens, and no page of the site shows or links to
  them. Each asks `/api/display` for a picture at its own size (`lib/display-image.ts`,
  wordmark from `scripts/render-display-wordmark.ts`) on bare `--paper`, with no sidebar
  or cards.
  One header line: the wordmark on the left (tapping it goes back to the collage) and,
  on the collage only, the counts on the right ("Yesterday", when it is, then
  detections and species, as the Timeline summary sets them). List and Activity put a
  muted title there instead ("Most heard", "Hour by hour"); a bird's page has Back,
  drawn as the site's buttons draw it (lucide's chevron in a box 8/7 of the type, 4/7
  before the word), and nothing on the right. Three dots (Birds, List, Activity) sit
  centred in a footer as tall as the header, which every view keeps, dots or not; each
  view's content sits centred between the two, a full page of rows setting where a
  short last page sits. Activity's hours hang from one
  line: a hairline through the night, a sand stretch from sunrise to sunset with the
  two times over its ends in the sunrise and sunset tokens, and the hours every three
  centred under ticks.
  A touch board passes each tap and swipe to the station and gets the screen it leads to
  (`lib/display-screens.ts`); buttons step through every page. The views are the collage
  (a quarter of the birds flying, as on the site, the same ones all day), a list of every
  bird busiest first (two columns where they fit, zebra rows, "Last heard" under the name)
  and the day by hour on the house heat ramp, square cells and names that truncate. List
  and Activity page by swipes rather than scroll. Tapping a bird in any of them opens its
  page: its flying painting (perched where it has none), moss name over the bark binomial,
  Detections, First heard and Last heard as kicker and figure, and its hours as bars;
  Back returns to the view. A minute untouched goes back to the collage. It shows
  today, or yesterday while today is empty, exactly as Today does; only a station that
  heard nothing either day gets the empty nest over "No birds yet" and a note, with
  nowhere to swipe. A board carries its own Connecting, Set up and Station offline
  pictures (`scripts/render-display-messages.ts`), each one bird over a bold line and
  muted notes, since it shows them without a station. Type and margins scale with the
  picture's size. In black and white the paintings are dithered and outlined.
  `docs/DISPLAYS.md` is the owner's guide.
- **Highlights**: the rules are pure and belong to Timeline
  (`lib/highlights-data.ts`), with thresholds and their guide together in
  `lib/highlight-thresholds.ts`. A day with no recordings means the station was
  down: it is skipped, not held against a bird.
- **After dark** runs from nautical dusk to nautical dawn at the station's
  location, and a call before dawn belongs to the night before. Night is when
  BirdNET misfires most, so a bird needs one call at 85%+ and insect lookalikes
  (`INSECT_LOOKALIKES`) never count.
- **Rare** has one meaning, the owner's `rareMax` (that many records or fewer, in all),
  for the Rare flag, the Review queue and the quiz pools alike. Pools split by familiarity, never by time. Common is ranked, not a
  fixed count: the most-heard third of species past rare, with a floor
  (`COMMON_FLOOR`) so a young station's first loud hour doesn't fill it; Uncommon is
  what lies between. While the station has under `SETTLING_DAYS` days of detections
  the page opens on All and says the groups will shift. A pool too small to deal a
  round is disabled, never offered only to come up empty.
- **Learn** opens straight into a quiz, one question at a time. Tabs above it pick the birds
  (Common, Uncommon, Rare, All; a select on phones), and each tab keeps its own quiz to come
  back to. Restart sits beside them and asks first,
  unless the quiz is over. There is no start page and no help popup:
  the page has to be plain without them. A quiz asks every bird in the chosen group once,
  one try each: no capped rounds and no repeats. The question is written out, play is a
  labelled button at the right, in line with Check (`isPrompt` on `SpectrogramPlayer`), and the clip's date and confidence
  stay off: beside a quiz, 98% read as a score. Next plays the clip by itself, from inside
  the tap (`flushSync`, then the player's handle), or iPhones keep it silent. A tap on a bird
  only picks it; Check answers. The card's foot carries the hint, then the verdict. It is
  always plain paper and always the same size, with room for two lines; only the verdict's
  first words take `--correct` or clay, and the answers carry the rest of the color. It sits at
  the end of the card and never floats over the birds. Buttons that change label (play and
  pause, Check and Next) keep their size. On phones a bar on top has a notch per bird. The list beside the quiz, This round, marks each bird Correct
  in green (`--correct`) or Incorrect in clay. Nothing on a question may point at its answer, and a loader
  rerun never swaps the quiz being played. A pick by number moves focus to Check, Next goes
  to the clip, the end to the results.
- **Settings** (`/settings`) is one card with one Save: Show birds as, then Rare
  and the other Highlights thresholds. Nothing in it
  restarts anything. Reset settings sits in the card's footer, asks first, and returns
  every value to its default; Save and Reset show as disabled when there is nothing to do. Artwork picks illustrations or photos for the whole
  station; `SpeciesImage` applies it, so data keeps naming the painting and no page
  has to know.
- **Station or Settings**: split by subject, not by "status vs config". Station is the
  station itself: its readings, its setup (name, location), how it listens (Detection), its
  upkeep (updates, backups and restores). Settings is how the site shows and judges birds,
  for everyone. Nothing on Settings restarts BirdNET or affects whether the
  station works, and Settings never repeats a Station reading. A setting finds its page by
  what it is about: if it changes what the station hears or keeps, it is Station; if it changes
  what people see, it is Settings. Exporting detections is neither: it is the Download button on
  Detections, which exports exactly what the search and date filters match, every page of it.
  It sits in the toolbar beside the date range, labelled just Download (the file is a CSV), never in the page header.
  There is no Audio input, Recording or Storage setting anywhere:
  they are technical knobs, not taste, and the install defaults are right (one USB mic on
  `default`; 15 s recordings, 6 s mp3 clips; past 95% full, delete the least confident clips
  while each species keeps its 10 best, with no per-species cap). `REC_CARD`, `CHANNELS`,
  `RTSP_STREAM`, `RECORDING_LENGTH`, `EXTRACTION_LENGTH`, `AUDIOFMT`, `FULL_DISK`,
  `PURGE_THRESHOLD`, `PURGE_KEEP_PER_SPECIES` and `MAX_FILES_SPECIES` live only in the config
  file; no save, reset or restore touches them. Storage shows only on Station.
  Detection has no species-frequency threshold either: `SF_THRESH` stays at 0.03 in
  the config file, and the Filters page's Always is the per-species exception.
  A config value outside a card's range shows as that field's default instead of failing
  the page; the file keeps it until the card is saved.
- **Station** (`/station`; code and checks still say health) shows no birds and no detection counts. The page has no summary of its own: one
  standard card per check, in a fixed order (Name, Address, Location, Audio input, Power supply,
  BirdNET model, Storage, Updates, Backups). Every card is one grid cell (a two-row
  Location was tried and dropped). Location's map is short and runs edge to edge under the
  header, with the coordinates and time zone beside Change location, so the cards in its
  row barely stretch. Cards carry no status pills: state shows in
  the card itself. A healthy card is plain, with its reading as the figure and a sentence
  under it. A broken check is not a separate list: its own card wears the error tones
  (`--toast-error-fill/-line`, clay title) with the problem and its fix bottom left. A
  warning wears the warning tones. While the station name is empty or the location is unset
  or still the installer's guess, the station is setting up, and every failing card wears the
  warning tones instead of red. A guessed location (`LOCATION_SOURCE=ip`) shows the guessed
  place and asks to Check location, and only saving the Location dialog confirms it; renaming
  the station doesn't. A missing `LOCATION_SOURCE` counts as confirmed. A confirmed location
  whose time zone is more than 3.5 hours from its longitude's solar time warns only on the
  Location card. That card draws the station on a map, so a wrong place shows at a glance.
  Address depends on the device looking at it (`lib/station-address.ts`): opened by name it is
  plain, opened by number it wears the warning tones and offers the name when the name works on
  that device, or else a dialog with the one step in the router. Marking the number reserved
  settles it for every device, until the router gives out another.
  A station still on the default name only warns on its Name card, never puts the station in
  setup, so a station that keeps it still shows real problems in red. A reading
  this computer can't give says "Not known" in muted text. Power supply and Updates only
  ever warn. Actions live on the card they act on: Restart BirdNET and Tune detection
  (a dialog of the four Detection values, which restarts BirdNET on save) on BirdNET model; Change
  or Set name and location, each in a small dialog; Restart the Pi and Shut down on Power
  supply; Install (confirmed), Check for updates and the Install automatically On/Off, which saves on click; Download a backup, whose dialog
  offers everything or without clips, and Restore a backup, whose dialog uploads, shows what's
  in the file, then asks before replacing anything, and holds the safety copy's Undo and Delete. Each warning
  takes the place of the dialog's content, with Back: no dialog ever opens over another. A failing Audio input offers only Check again, which
  re-reads the station and toasts whether audio now works, since its fixes happen at the Pi.
  A full disk offers no action: its fix is freeing space or a bigger SD card via backup and
  restore. Station has no reset: name and location have no default, and Detection is a
  handful of values on one dialog. Card logic is pure in
  `lib/health-cards.ts`. The Station row in the sidebar carries the only mark: the
  number of cards that need a look (problems, warnings and setup steps, an offered update
  included), clay when any is broken and sand otherwise, and nothing when all is well. The
  phone's menu button shows the same as a dot.
- **Checks**: pure checks live in `lib/health-data.ts`. A state
  that can't be read, or a mid-restart service, is unknown and never listed, and audio
  and the analyzer wait out 5 minutes of uptime. Audio input names the microphone and fails
  on the first of: no capture device in `/proc/asound` (checked at once, because with none
  PulseAudio falls back to a silent monitor and recording carries on); a `REC_CARD` naming a
  card that isn't connected; no new recording; digital silence (peak under 2 LSB) in the last
  3 seconds of the newest recording. Silence is judged by digital zero, never loudness, so a
  quiet yard passes. Recording is judged by the `StreamData` folder's own mtime, because the
  analyzer deletes the files. The installer names every station
  "Backyard Station" (`DEFAULT_SITE_NAME`); that name, or one equal to the hostname (what older
  installers wrote), counts as the default. A purging disk
  alarms 2 points past `PURGE_THRESHOLD`, since it rests near that line when healthy;
  a keeping disk warns 5 points before it, since services stop there. Power supply warns
  after a dip since boot (`vcgencmd get_throttled`). A backup counts when a
  download finishes (`last-backup.json` in `Songbook-data`); one over 30 days old needs a look,
  and so does none yet once the first detection is 30 days old (a new station has little to lose).
  Until then the card stays plain, even during setup, when it offers only Restore a backup.

- **Installable app**: `public/manifest.webmanifest` plus `public/sw.js`, registered
  only in production builds. The worker caches nothing but `offline.html` and the
  logo: pages go to the network, and a failed navigation shows the offline page.
  Station data is never cached, so an installed app never shows stale birds.
  Paintings are cached for a week under a fixed file name, so their URLs carry
  the release (`illustrationUrlFor` adds `?v=<version>`): a repaint shows on the
  next release instead of up to a month later.
  Icons come from `npm run link-images`; the maskable one keeps the logo inside
  the middle 80% circle.

## Data and security

- **`detections` can't grow a column**: its columns are a fixed contract with the
  station, so the web UI never adds one. Review state lives in `reviews`, keyed
  on date, time, species and file (rowids get recycled), created on first write and
  never on a read path. Review never writes to `detections.Confidence`, and a
  sign-off is removed with its detection.
- **Review** has four actions: Correct, Change bird, Not sure and Delete. Only
  Delete asks first; picking a bird in Change bird is its own confirmation. Not
  sure (`action = 'unsure'` in `reviews`) keeps the detection, takes it out of
  the queue, and marks that recording with `UnsureMark` (a sand `?` chip whose
  `Hint` says why) wherever a single recording shows: Detections rows, the bird
  page's visit log and Best recording. A bird whose every detection is marked
  not sure is in doubt itself: its All Birds card takes the warning line as its
  border and as faint 135° hatching (sand 14%, 12px apart) over the card's own gradient, with the `?`
  chip top right. One confirmed or unreviewed detection clears it.
- **No sign-in, home network only.** Everyone who can open a station can do everything, so it
  refuses visits from the internet (`localOnly` in `start.ts`, `lib/visit-source.server.ts`): any
  proxy header, a public name in `Host` (which also stops another site from pointing its name at
  the station), or a client address outside the station's own networks. Nothing turns this off
  on a station. The public demo skips it and refuses every change instead.
- **Other websites can't command a station.** Server functions, and API routes that change
  something, check that the request came from the station's own pages (`csrf` in `start.ts`).
- **Zod checks every input.** Search params and server function inputs are Zod
  schemas, never hand-written checks. A bad search param falls back with `.catch()`
  rather than failing the page; shared params live in `lib/search-schema.ts`.
- **Clips can carry voices.** The analyzer drops audio when it hears a person, before a clip is
  saved (Privacy threshold), but a faint voice can get through. Audio responses are
  `private, no-cache`.
- **Detection reads never carry `Lat` or `Lon`**: the coordinates are the owner's home, and
  shared images and the public demo are made from the same reads.
- **Backups** carry the database, the settings cards that describe the data, species
  lists and optionally clips, as a tar whose last entry holds every file's checksum,
  so a cut-off download fails the check. The Updates card and the config-only audio,
  recording, storage and `SF_THRESH` values never travel: they belong to the machine or stay at install defaults. Add to `backupSettingsSchema` only
  what a new station should inherit.
- **Restores** never touch live data until a backup has passed every check and the
  owner has seen what's in it. The database is replaced inside one transaction on the
  existing file, so a failure changes nothing and open connections stay valid. A
  safety copy is written first; a failure rolls back from it, and it stays until the
  owner undoes or deletes it, which a further restore waits on. Work files live in
  `Songbook-data` beside `Extracted`, so clips move by rename, on the same disk.
- **`birdnet.conf`**: write through a temp file beside the real file, which keeps the
  symlink a symlink. Leave every other line untouched and append a missing key.
- **`systemctl`**: service names are validated against the known cards and its output
  never reaches the browser. Updates start with `--no-block`, since an install
  restarts this server.
- **Client bundles**: modules imported by client code stay free of server imports,
  with pure metadata split out (`timeline-periods.ts`, `learn-pools.ts`).
