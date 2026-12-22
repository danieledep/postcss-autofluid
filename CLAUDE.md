# CLAUDE.md

Context for working on this repo. Read before changing `index.js`.

## What this is

A PostCSS plugin that runs *after* `@tailwindcss/postcss` and makes Tailwind's
responsive utilities fluid with zero markup changes. `mt-6 md:mt-8` interpolates
between 1.5rem and 2rem across the viewport; a lone `mt-6` stays 1.5rem.

## Why it's a post-processor and not a Tailwind plugin

This was investigated against the Tailwind v4 source (`packages/tailwindcss/src/compat/plugin-api.ts`):

- `matchVariant`'s callback is `(value, { modifier }) => string | string[]`. It never
  receives the utility's AST, so a variant cannot know which property it wraps.
  The v3 `container` / `modifySelectors` escape hatch is gone — `addVariant` only
  accepts `string | string[] | CssInJs`.
- Variants *can* inject declarations (a returned string ending in `}` is parsed as
  CSS and `@slot` is injected), but they can't rename the utility's declaration.
- `matchUtilities` knows the property and value but not the breakpoint.
- CSS cannot compose custom-property names at runtime, so the two halves can't be
  glued together in the browser either.
- v4's Oxide scanner is plain-text and has no custom extractor hook, so a `~`
  prefix is not viable anyway.

Tailwind's *output* is the first place breakpoint (media query) and property+value
(declaration) sit on the same node. So we read that. The plugin never needs
element context — each class publishes a uniquely named token and the cascade
assembles whatever co-occurs on an element.

## Design constraints — keep these

- Only add. Nothing the author or Tailwind wrote is changed, moved or removed:
  taking the plugin's declarations out of the output gives the input back (a
  test does exactly that). Up to 0.5.6 the rules were not written to at all
  and a copy of each one ("twin") was appended; Dan chose writing inside the
  rules because every selector was in the file twice (about a third off the
  added CSS, gzipped).
- An addition sits right after the declaration it follows: `--fl-mt: <value>;
  margin-top: --fl_<hash>-mt()`. It therefore wins precisely where the
  original does, with no cascade position to mirror, no fixed value to
  re-assert and no shorthand to keep from overriding a longhand (`p-4 pt-2`).
  A rule gets one only when its property has a next size further up.
- A call never holds a `var()`. A declaration with one is not dropped at parse
  time by a browser without functions: it is kept, fails later, and takes the
  stepped declaration above with it. Passing the value as an argument
  (`--fl-mt(var(--spacing-x))`) broke 4,025 of 14,412 computed values in
  Firefox 162. Hence the value on its own `--fl-mt` line. A custom property
  takes any value at all, so `--tw-translate-x: --fl_<hash>-translate-x()`
  goes inside its own nested `@supports`.
- Two facts per element and property: the size now (`--fl-mt`) and the next one
  up (`--fl-mt-next`, reached at `--fl-mt-at`). A responsive rule *offers* its
  value as the next size below its breakpoint: `@media (width < 48rem) {
  .md\:mt-8 { --fl-mt-next: …; --fl-mt-at: 48rem } }`. Offers are written
  widest breakpoint first, so the nearest one an element has wins. The width
  the size now belongs to is the call's one argument (`--fl-mt(48rem)`), empty
  for a base value. So the function has the same few arguments however many
  breakpoints a build has.
- Offers keep their rule's conditions and layer and trade only the breakpoint
  for its opposite. They live in the appendix with the functions.
- The exception is an offer made *before* a rule for a narrower width: that
  rule wins at the offer's breakpoint too, so the offer is no next size for
  it. `.container` is one case (all its widths precede `max-w-4xl`, and up to
  0.5.6 `container max-w-4xl` grew to 1536px), `min-[900px]:` before `sm:`
  another (Tailwind sorts px breakpoints before rem ones), `dark:` after them
  all a third. Such an offer is written before the first rule it loses to
  (`until` in `index.js`), and every rule that beats it clears it
  (`outranks`).
- Position then says two things, which offer is nearer and which rule wins,
  and they can disagree: `min-[900px]:` must come before `sm:`, and after
  `lg:`, which comes after `sm:`. An offer caught in that gets a token for its
  own breakpoint (`alone`, `--fl-mt-900px`), read through the same bands as the
  ahead tokens below. Ordering alone was tried first and had 900px skipped on
  the way to `lg:`; only the random test in `test/browser.test.mjs` caught it,
  since every value was still right at every breakpoint. A wall with a token of
  its own is `var(--fl-mt)`: a line towards the size now is flat. All of this
  takes the saving from 36% to 31%, on builds that have such rules.
- With `include: 'shorthands'`, a shorthand also speaks for its axes, sides
  and corners (`LONGHANDS` in `lib/values.js`), so `p-4 md:px-8`, `pt-2 md:p-8` and `rounded-md
  md:rounded-t-xl` scale. Off by default, where they step: Dan wanted the
  whole saving for everyone and the mix is not that common.
  Its rule gets a token and call per longhand, but only for one the build
  sets somewhere and changes further up. The token points at the shorthand's
  own (`--fl-px: var(--fl-p)`, `--fl-px-next: var(--fl-p-next)`), which makes
  the text the same in every rule: repeating the value cost 45% more gzipped.
  Offers of the longhand itself come later at the same width and win, as in
  Tailwind. `showing()` leaves out calls that later ones cover: `padding`
  under both axes, an axis under both sides or ends, ends under both sides.
  Measured over 0.5.6 on five builds, gzip: 31% smaller without any of this,
  24% with the axes alone, 5% with everything (2% before `showing()`).
  Generating it only for mixes found in the source files (a `content` option)
  would make that 26%; Dan turned it down.
- One shared `@function --fl_<hash>(--now, --from, --next, --at)` for the math
  and one `--fl_<hash>-<name>()` per property. The hash is of the text of all
  of them, so stylesheets with the same functions share names and any others
  don't redefine each other (functions are page-global; verified in Chromium
  153 that a later `--fl()` with other parameters broke an earlier sheet's
  elements, and in 157 that a later function reading other tokens did).
  Tokens and the `@supports (top: --fl())` check keep plain names. One
  `@property … inherits: false` per *published* token.
- `revert-rule` does not pay here. It would let one shared `[class]` rule make
  every call, so rules only publish values. But that rule comes after all of
  Tailwind, so every rule that beats a fluid one has to clear its tokens, and
  a longhand has to be published to survive a shorthand (`p-4 pt-2`), as twins
  did. Measured on five builds: without that, 3% smaller gzipped, no gain
  after brotli, and wrong sizes; with most of it, 14% larger (19% after
  brotli) and still not right everywhere. It also needs Chrome 148.
- A rule whose list mixes selectors to read with ones to leave alone
  (`.mt-6, .prose > p`) gets a copy with the first kind right after it, and
  the copy gets the additions.
- Tokens and functions are named after the property's short name, not the
  property: `--fl-mt-next`, `--fl_<hash>-mt()`. `SHORT` in `lib/names.js`
  is the table: Tailwind's names (`px`, `max-w`, `rounded-tl`, `gap-x`),
  and `fs`, `lh`, `ls` for type, which Dan chose over `text`, `leading`,
  `tracking` and over index names (`--fl-7-48rem`: 3 to 5 points smaller,
  unreadable). A channel is `<name>` or `<name>-num` (`slug()` in
  `index.js`). A property outside the table keeps its full name, and
  `namer()` drops a short name when a listed property is really called
  that (`--w` next to `width`), so two properties never share tokens.
  The property name is written a few hundred times per build: measured
  12 to 17% of the appendix minified.
- The functions, offers and copies sit inside `@supports (top: --fl())`, and the
  calls are dropped at parse time, so non-supporting browsers get plain
  Tailwind. There is deliberately no degraded middle state.
- Input arrives in two shapes. Tailwind flattens `@media { .sel { … } }` only
  when its optimizer runs; with it off (dev and watch builds) the query sits
  *inside* the rule. Both carry the same facts, so the walk starts at each
  declaration and climbs, which reads either. Never assume the breakpoint is an
  ancestor of the rule. Additions go next to the declaration, wherever that is;
  offers are always emitted flat.
- The plugin's own output is not input: a stylesheet that already holds
  `@supports (top: --fl())` is returned untouched (double-configured
  pipelines). A prebuilt sheet concatenated with fresh Tailwind output
  therefore stays as it is, plain Tailwind for the fresh part.
- Breakpoints are discovered from the output, not configured. Layers default
  to `['utilities']`: that is the fence that keeps authored CSS in
  `components`, `base` and unlayered sheets out. Dan chose the explicit list
  over `'auto'` (still accepted: utilities if present, else everything).
  Tailwind v3 output is unlayered, so it needs `null` or `'auto'`; when
  responsive values exist but no listed layer does, the plugin warns rather
  than emit nothing silently. Reading `components` too was measured on four
  real codebases at +0–2 points of size; a fixed component value then curves
  towards a responsive utility on the same element.
- The default scope is type and spacing: `DEFAULT_PROPERTIES` in
  `lib/options.js`, and absolute and font-relative `LENGTH_UNITS`. Dan chose
  this because a responsive value is often a switch, not a scale
  (`-translate-x-full lg:translate-x-0`, `opacity-0 md:opacity-100`,
  `w-full md:w-1/2`), and interpolating a switch shows states Tailwind never
  does. Everything else is an opt-in group in `GROUPS` (`include`):
  `percentages`, `viewport-units`, `container-units` add units; `borders`,
  `transforms`, `opacity`, `font-weight` add properties; `shorthands` ties
  shorthands to their longhands; `all` is every group. There is no
  per-element opt-out by design; `!important` is the documented escape
  hatch, `exclude` the per-property one.
- Options are validated in `normalize()` and a bad one throws at creation
  with a `postcss-autofluid:` prefix. A single string is accepted
  for any list, a number for a width is px. `units` (removed after 0.4) throws
  with a pointer to `include`.
- Only lengths interpolate, plus unitless numbers on `NUMBER_PROPS`
  (`line-height`) and the kinds below. `interpolable()` resolves `var()` through the root theme
  (Tailwind emits used theme variables on `:root, :host`; `themeAt()` in
  `lib/variables.js` is the one definition: the last root value at or
  below a breakpoint, under no condition but `@layer`) and the
  rule's own custom properties (`space-y-*` sets `--tw-space-y-reverse`), and
  accepts arithmetic over the enabled units with at least one length.
  `calc()` mixes them, so the ends of a curve need not share a unit.
  Keywords, units not enabled, other unitless numbers and unresolvable
  variables are *fixed*: left as written, never published.
- With `percentages` on, percentages interpolate everywhere, heights
  included. Known cost: in an auto-height parent a percentage height (or
  `top`, `flex-basis`) can't resolve and the whole `calc()` becomes auto, so
  `h-12 md:h-1/2` there is auto below md where Tailwind keeps 3rem. Dan chose
  this over keeping `%` fixed on those properties; it is documented in the
  README.
- Four more value kinds, by property: `RATIO_PROPS` (`opacity`, `scale`,
  `--tw-scale-*`) take numbers and `%` on one channel, with each `N%`
  published as `N/100` (the optimizer turns `opacity: 50%` into `.5`; a
  percentage behind a variable is resolved at build time for that, any
  other variable stays live);
  `ANGLE_PROPS` (`rotate`, v3's `--tw-rotate`) take angles, zero as `0deg`;
  `WEIGHT_PROPS` (`font-weight`, short name `fw`) take plain numbers on
  the property's own channel, never published as `0px`. Keywords stay
  fixed. Verified in Chromium: `font-light md:font-black` computes 600
  halfway.
- Tailwind composes translate and scale at runtime from per-axis variables
  (`translate: var(--tw-translate-x) var(--tw-translate-y)`), so those
  variables *are* the fluid properties: the addition sets
  `--tw-scale-x: --fl_<hash>-scale-x()` and Tailwind's own `scale:` declaration
  picks it up. Verified in Chromium: a custom function in a `syntax: "*"`
  variable evaluates on the element. Their names are Tailwind's
  (`scale-x`, `translate-y`; `lib/names.js`).
  Transform functions (`--tw-rotate-x: rotateX(12deg)`) stay fixed.
- Tokens belong to a *channel*: the property itself for lengths,
  `<prop>-num` for numbers. Each channel has its own tokens and function; a
  value of another channel (or a fixed one) at a breakpoint is a wall for every
  other channel of the property. Number values stay verbatim
  (`var(--tw-leading, …)`), so `leading-*` keeps winning over `text-*` at
  runtime exactly as in Tailwind.
- Container breakpoints are a second axis (`cq`), with tokens of its own
  (`-cq-next`, `-cq-at`) and `100cqw` in the math. A property that has both
  kinds in a build gets three functions: `-vw` and `-cq` for values set under
  a breakpoint of that axis, which stay on it, and a plain one for base
  values, which follows the viewport if the element says anything there, else
  the container. Without container breakpoints the output has none of this.
- A fixed value at a breakpoint is a wall: it offers `initial` as the next size,
  which clears the ones from further up, so the size below it holds still. It
  is skipped when nothing further up exists to clear.
- `sr-only` and `not-sr-only` are a switch (`SWITCH` in `lib/context.js`,
  matched on the end of the class name so variants and prefixes are
  covered). Every value they set is fixed: a wall at its
  breakpoint, never published, and never the reason a property turns fluid.
  It is the one place a class name is read; the visually-hidden box
  (`width: 1px`, `margin: -1px`, `padding: 0`) is otherwise
  indistinguishable from a size.
- `UTILITY` also accepts `:where(.cls > :not(:last-child))`, the child
  selector `space-x-*` and `space-y-*` use. It is zero-specificity like
  class-based `dark:`. No other child
  selector is read.
- The interpolator works on one value, so a multi-value shorthand is split into
  its longhands before anything else runs. A list with no known decomposition
  (`border-radius`) keeps its literal value. The guard is what keeps
  hand-written `padding: 0 20px` from collapsing to `unset`.
- A root variable redefined per breakpoint (`:root { --h1: 64px; @variant md
  { --h1: 96px } }`) makes the utilities that read it fluid, without the
  variable itself changing. Dan chose this over interpolating the variable
  on `:root`, which would reach every reader of it and so lose the property
  fence (`translate-x-(--my-var)`, `grid-cols-(--columns)`). The rule
  that reads it publishes one token *ahead* for each breakpoint above where a
  variable it reads changes (`--fl-fs-48rem`), and the function, in one
  `@media` band per breakpoint, tells the ones passed (where the line starts)
  from the ones to come. The size now reads the live variable; the ahead
  tokens read *copies* of it, `--fl--h1-48rem` (doubled dash: clear of every
  token name). `lib/variables.js` holds the rules:
  - Only the root makes a variable responsive: a base value there plus
    either a value under a breakpoint or one that reads a responsive
    variable (aliases, to a fixed point). Not any rule: Tailwind's `--tw-*`
    variables are set under `md:` on utilities all the time, and
    `var(--tw-leading, …)` must stay live.
  - A copy mirrors its declaration (selectors, nesting, wrappers, order,
    `!important`) minus the breakpoint, so the cascade settles copies as it
    settles the variable. Every declaration of a copied variable is copied,
    anywhere in the stylesheet, which is what makes
    `.section { --h1: 40px }` hold. Nothing inside `@keyframes`,
    `@function` or other non-wrapper at-rules: a copy would redefine them.
  - A declaration sets the copy at its own breakpoint, and at each one
    above where a variable it reads changes, and clears (`initial`) the
    rest above. A cleared copy makes the token that reads it invalid: no
    token, straight line. Setting every copy above to the same value
    instead was tried first and is simpler, but then a breakpoint only one
    scope uses (`sm:[--h1:40px]`) put a knot in every other heading's curve.
  - A value reading one variable at one of its breakpoints reads that copy
    alone. Between its breakpoints (`lg:p-xs`), or with several variables,
    each falls back through its copies below (`var(--c-48rem, var(--c-0))`)
    so the token always stands; otherwise an override that clears a copy
    takes the token with it and the value at that breakpoint is wrong.
  - Only copies some published token reads are emitted: `index.js` collects
    the values it publishes through copies and hands them to `copies()`,
    which closes over aliases. `at()` has no side effects.
  - Everything else stays live and steps as in Tailwind: a value that
    changes kind between breakpoints, container tokens, non-fluid
    properties, variables only non-root rules change. Fail towards plain
    Tailwind, never towards a guess.
  - What the stylesheet does not contain cannot be copied: inline styles,
    JS, separately built stylesheets. Documented in the README gotchas.
- Tokens published ahead outlive their rule: `p-xs sm:p-0` came back to 16px
  at md. Every rule that takes over the family therefore clears (`initial`)
  the ahead tokens it does not set itself, and an offer clears those at or
  above its breakpoint, since the element will have left them by then.
  Keywords need none (they take the property) and container offers none.
  Builds without responsive variables have no ahead tokens.
- A bare zero is published as `0px` (`0deg`), and a percentage ratio as its
  number. Where that depends on what a responsive variable holds at a
  breakpoint, the rule is followed by a small one under `@media (width >= …)`
  that publishes the size now again.
- No dependencies beyond `postcss`. Tests use `node:test`; the browser test
  skips itself when `playwright` / `@tailwindcss/postcss` are absent, unless
  `BROWSER_TEST` is set. CI has a `browser` job that installs them and sets
  it. The browser test checks every group (`include: 'all'`) and the
  defaults, and random elements against a model of its own at every width.
- Layout: `index.js` is the plugin (walk, channels, additions, offers);
  `lib/options.js` defaults and validation; `lib/values.js` value
  classification; `lib/context.js` selector and breakpoint reading;
  `lib/names.js` the short names; `lib/variables.js` responsive root
  variables and their copies;
  `lib/interpolator.js` the shared function and its name.

## Things that looked fine and were not (all fixed, all covered by tests)

Entries that speak of twins and stop tokens describe the output up to 0.5.6.
What each protects still holds, and is tested against the current output.

Found by rendering real Tailwind 4.3 and 3.4 output in Chromium 141 and diffing
computed styles against plain Tailwind at a dozen widths:

- Custom properties inherit. Without `@property … inherits: false`, a child with
  `mt-4` inside an `md:mt-8` parent got 32px.
- `w-64 md:w-full lg:w-96` rendered 923px and 441px between md and lg (should
  be 100%): `100%` is not a keyword, so it was tokenised and interpolated
  against `24rem`; and `md:mt-auto` let the band below bend towards `lg`.
  Hence the length-only fence and the walls. (Percentages were later
  let back in on purpose: `md:w-full` now bends towards `lg:w-96`. The
  keyword half of the fix stands.)
- Tailwind's optimizer rewrites `calc(var(--spacing) * 0)` to a bare `0`. As
  a token, `0` inside `calc()` is a <number>, so the interpolation was invalid
  and `top-0`, `left-0`, `m-0`, `inset-0` fell back to `auto`/initial in every
  production build. Found on the showcase site. Zero tokens are now published
  as `0px`, and the browser test runs on optimized output as well as dev.
- An unconditional twin for `md:px-12` set `padding-inline` to an invalid value
  below `md`, which reset `padding-left` from the `p-4` shorthand to 0. Hence:
  the property is only handed over inside the original's media.
- Unconditional twins outranked every same-specificity variant emitted earlier
  (`dark:`, `print:`, `max-md:`, `@md:`, `md:max-lg:`, class-based `dark:` via
  `:where()`) and every keyword (`md:mt-auto`). Hence: mirror the ancestors,
  re-assert keywords.
- Tailwind escapes a leading digit as `\32 ` (hex escape + space); `2xl:` was
  silently skipped.
- Tailwind v3 output is unlayered; a hard-coded `@layer utilities` would have
  ranked *below* it and never applied.
- Walking up from the *rule* missed every declaration in unoptimized Tailwind
  output, where the breakpoint is nested inside the rule. `props` came out
  empty and the plugin returned having emitted nothing — no error, no warning,
  and `@supports` made it look like ordinary lack of browser support. Measured
  on Tailwind 4.1.13: 6 responsive declarations, 0 `@function` blocks emitted.
  A no-op with responsive values present now warns.

- `md:` on an `@utility` with its own `@variant md` nests one breakpoint
  inside another. The inner query was kept as a condition on the token, which
  then sat inside `@media` while the outer token was appended after it flat,
  so the outer value won from md up. Implied min-width queries are not
  conditions, and `groupFor` never skips back past a token-only rule that
  publishes the same token for the same selector. In production the optimizer
  also merges identical bodies into lists (`.h1, .md\:h0`), which `UTILITY`
  rejected; lists are now split into their selectors.
- `rounded-[4px/8px]` emits `border-radius: 4px/8px` with no spaces, so it is
  one "part" and passed the length fence; as a token, `calc(4px/8px + …)` is a
  number and every corner went to 0. The optimizer strips the spaces from
  `4px / 8px` too. A top-level `/` now makes a value fixed.
- `mt-4 md:mt-8 @md:mt-12` showed the `md` value inside a matching
  container: the container value was a base token under its query, and the
  viewport token above it won. Hence the `--cq` flag.
- The optimizer folds `rounded-full`'s `calc(infinity * 1px)` into
  `2147483647px`, which then interpolated: `rounded-sm md:rounded-full` was a
  pill a few pixels above the base in production only. Tailwind 3 writes
  `9999px`. Lengths of 9999 units or more (`HUGE`) are fixed.

- `w-24 lg:sr-only` shrank to 4px just below lg, `p-4 lg:sr-only` lost its
  padding on the way, and `sr-only md:w-40` was 136px wide (and still
  clipped) at 700px. Found in a real project's output: `.lg\:sr-only`
  published width, height, margin and padding tokens at 64rem. Hence
  `SWITCH`.
- `p-4 pt-2` rendered 16px on top in any build with a responsive `padding`
  and no responsive `padding-top`: `.pt-2` had no twin, and the twin of
  `.p-4`, appended after everything, overrode it. (Writing in place ended this.) On main this hid behind
  real codebases having most longhands responsive somewhere. Hence
  `footprint()` then; nothing is needed now.
- `--spacing-none: 0` as a token is `var(--spacing-none)`, which passed the
  written-zero check, and `calc(12px + (0 - 12px) * …)` is invalid:
  `p-xs md:p-none` had no padding below md. A zero is now looked for behind
  variables too, but only ones declared once, on the root: `--header: 0`
  that a layout class sets to `64px` must stay live.
- With responsive variables, `p-xs sm:p-0` returned to 16px at md and
  `mt-(--pad) md:mt-0` to 96px at lg (the variable's values, published
  ahead by the earlier rule). Hence the clearing of ahead tokens.

## Runtime assumptions — verified in Chromium 141 (and 153 for the stop tokens)

1. An unset `var(--x)` passed as a `@function` argument yields a
   guaranteed-invalid parameter, so `style(--param)` is false and the `var()`
   fallback chain engages.
2. Boolean-form `style(--param)` is accepted in `if()` inside a function body.
3. `@supports (top: --fl())` is true only where custom functions are supported.
4. `@function`, `@property` and `@layer` are all honoured inside `@supports`.
5. esbuild, Lightning CSS and cssnano keep the output semantically intact.
6. Vite runs `postcss.config.js` after `@tailwindcss/vite`, so the plugin slots
   in with no ordering work; but `css.transformer: 'lightningcss'` bypasses
   PostCSS entirely. Vite also warns about any node without a `source`, so
   every generated node carries one (additions point at the declaration they follow).
7. Verified in Chromium 153: `@container` rules are honoured inside a
   `@function` body and query the calling element's container; `100cqw`
   resolves there; `if()` accepts `style(--a) or style(--b)`; a unitless
   number interpolates through the same `calc()` as a length. esbuild,
   Lightning CSS and cssnano keep this output intact too.

8. Verified in Chromium 153: `initial` on a registered `syntax: "*"` token
   makes it guaranteed-invalid again, so `style(--param)` is false as for an
   unset one; a token whose `var()` reads a cleared (or missing) copy is
   invalid the same way; an unregistered copy that reads another copy is
   resolved where it is declared and inherits resolved, exactly like the
   alias it copies.

## Known trade-off

An element with both viewport and container tokens for one property is right
at every breakpoint, but steps into the container value instead of bending
towards it: the two curves run over different widths.

A value that reads several responsive variables always has a token at each of
their breakpoints, cleared copies or not, so inside a scope that overrides
one of them the curve can hold flat up to a breakpoint instead of running
straight through it. Right at every breakpoint; only the shape differs.

Breakpoints in `rem` assume the root font size is the browser's default: a
media query measures `rem` and `em` against the initial font size, the
function body against the root's and the element's. `html { font-size:
62.5% }` gave 48px at 768px for `mt-4 md:mt-8 lg:mt-12` (Chromium 157), and
`em` breakpoints bend the curve between breakpoints on any element with its
own font size. Writing px into the math instead would break the more common
case, a user's larger default font. Documented in the README gotchas.

Reviewed and left alone, each a way to write CSS that Tailwind itself gets
wrong or that fails towards plain Tailwind: breakpoints emitted out of
ascending order (a v3 `screens` object out of order, which Tailwind's docs
rule out); two breakpoints of one width under different spellings (`md:`
with `min-[768px]:`) on one element and property; `minWidth` above the
smallest breakpoint (wrong only below both widths); a two-value shorthand
split into logical axes under a vertical writing mode (splitting into
sides would stop `p-[1rem_2rem] md:py-8` from interpolating).

Without `shorthands`, `p-4 md:px-8` steps at md, and `p-4 md:p-8 md:pt-2`
grows to 2rem on top and then drops to 0.5rem. With it, logical ends and
physical sides are still separate properties to the plugin, since
only the browser knows which is which: `pl-4 md:ps-8` steps, and so does `p-4
md:ps-8` in a build that changes `padding-left` somewhere, where the call for
the side wins. Right at every breakpoint. The same goes for a size that ends (`w-64 md:max-lg:w-80
xl:w-96`): from lg the element is back on the line from `w-64` to `xl:w-96`,
where Tailwind shows 16rem. A range variant also clears offers for
breakpoints above its own end, which can make its line aim one further.

`max-md:p-xs` bends towards the variable's md value below md, though the
class is off from md up: the ahead token is published under the rule's
condition, and a condition is not read for what it excludes.

## Semantics worth knowing

A non-breakpoint variant is a base value under its condition. Built-in media
variants ordered before the breakpoints are overridden by them, as in
Tailwind, and those ordered after (`dark:`, most custom variants) win at every
width, also as in Tailwind: they clear the offers that come before them. (Up
to 0.5.6 a `dark:` value bent towards a `md:` one.)

## Possible next steps

- Named containers (`@md/card:`) are still conditions: `cqw` always measures
  the nearest container, which need not be the named one.
- A Vite/Lightning CSS pass after this plugin must not strip `@function`; the
  three common minifiers were checked, others were not.

## Origin

Continues the series at dan-webnotes.com: the July 2025 tilde-variant experiment and
PostCSS Clampwind. This repo is the version of that idea that needs no new syntax.
