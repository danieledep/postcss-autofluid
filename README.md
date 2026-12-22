# postcss-autofluid

Responsive sizes scale smoothly between your breakpoints, with no changes to your markup.

![The playground page shrinking from 1280px to 360px while its heading, gaps and padding scale smoothly](https://raw.githubusercontent.com/danieledep/postcss-autofluid/main/.github/autofluid-demo.gif)

```html
<h1 class="text-2xl md:text-4xl xl:text-6xl">  <!-- 24px → 36px → 60px, smoothly -->
```

[Demo](https://danieledep.github.io/autofluid-docs/) · [Playground](https://stackblitz.com/github/danieledep/postcss-autofluid/tree/main/examples/playground)

## Install

```sh
npm i -D postcss-autofluid
```

Add it to your PostCSS config after Tailwind:

```js
// postcss.config.js
export default { plugins: { '@tailwindcss/postcss': {}, 'postcss-autofluid': {} } }
```

**Vite.** Keep Tailwind in `vite.config.js` and add only `postcss-autofluid` to `postcss.config.js`. Don't set `css.transformer: 'lightningcss'`, because it skips PostCSS entirely.

**CommonJS** (webpack, Laravel Mix, Gulp). `require('postcss-autofluid')` returns the plugin:

```js
// webpack.mix.js
mix.options({ postCss: [require('@tailwindcss/postcss'), require('postcss-autofluid')] })
```

Requires Node 20+ and PostCSS 8.4+. Made for Tailwind 4; with Tailwind 3 or plain CSS, set `layers: null`.

**Claude Code skill.** `/plugin marketplace add danieledep/postcss-autofluid`, then `/plugin install autofluid@postcss-autofluid`. It sets up the plugin and fixes the classes that don't scale well.

## How it works

To scale, an element needs two facts: the size it has now, and the next size it is heading for. The plugin adds both to your CSS as custom properties and never changes or removes what you wrote.

Each rule with a size that can scale says what it is now, and hands the property to a CSS `@function`:

```css
.mt-6 {
  margin-top: 1.5rem;
  --fl-mt: 1.5rem;                 /* the size now */
  margin-top: --fl_kynfc-mt();     /* browsers without @function ignore this line */
}
```

Each rule at a breakpoint offers its size as the next one, on screens that haven't reached it yet. The function draws a straight line between the two:

```css
@supports (top: --fl()) {
  @media (width < 48rem) {
    .md\:mt-8 { --fl-mt-next: 2rem; --fl-mt-at: 48rem }
  }

  /* The shared math; the suffix is a hash of the generated functions */
  @function --fl_kynfc(--now, --from, --next, --at) {
    result: if(
      style(--next): calc(var(--now) + (var(--next) - var(--now))
        * clamp(0, (100vw - var(--from)) / (var(--at) - var(--from)), 1));
      else: var(--now)
    );
  }
  @function --fl_kynfc-mt(--start: 20rem) {
    result: --fl_kynfc(var(--fl-mt), var(--start), var(--fl-mt-next), var(--fl-mt-at));
  }

  /* Tokens don't leak into child elements */
  @property --fl-mt { syntax: "*"; inherits: false; }
  @property --fl-mt-next { syntax: "*"; inherits: false; }
  @property --fl-mt-at { syntax: "*"; inherits: false; }
}
```

Every value still matches what you wrote at its breakpoint.

## What becomes fluid

A property becomes fluid on an element when it has a size at two or more breakpoints. By default this covers lengths in `px`, `rem`, `em`, `ch`, `lh`, `pt` and similar units on:

- margin, padding, inset, gap, scroll margin and scroll padding, including logical sides (`ms-*`, `pe-*`) and `space-x-*` / `space-y-*`
- font size, line height (unitless ratios too) and letter spacing
- width and height with their min and max, and `flex-basis`
- border radius

Container variants (`@md:`) interpolate over the container's width, and theme variables redefined per breakpoint on `:root` interpolate too.

## What doesn't become fluid

- **Other units:** percentages, viewport and container units (`w-1/2`, `h-screen`)
- **Other properties:** border widths, transforms, opacity, font weight, colors, display
- **Keywords:** `auto`, `none`, `fit-content`. They act as walls, so the value steps there.
- **State variants:** `hover:`, `focus:`, `first:` and similar
- **A shorthand next to its longhand:** `p-4 md:px-8` steps, while `px-4 md:px-8` is fluid. Turn it on with `include: 'shorthands'`.
- **Important utilities:** `md:mt-8!` keeps a single utility stepped

Units and properties in the first two groups usually mark a state switch (`opacity-0 md:opacity-100`). Turn them on with `include`, or keep a fluid property stepped everywhere with `exclude`.

## Options

| Option | Default | Description |
|---|---|---|
| `minWidth` | `'20rem'` | Viewport width where the base value sits (px, rem, em, or a number in px). |
| `containerMinWidth` | `minWidth` | The same for container variants like `@md:`. |
| `include` | `[]` | Groups to make fluid as well: `percentages`, `viewport-units`, `container-units`, `borders`, `transforms`, `opacity`, `font-weight`, `shorthands`, or `'all'`. `shorthands` scales `p-4 md:px-8` or `rounded-md md:rounded-t-xl`, and adds the most CSS. |
| `exclude` | `[]` | Property names to keep stepped, such as `'max-width'`. |
| `properties` | type and spacing | Replaces the default property list. |
| `layers` | `['utilities']` | Layers to read. `null` reads every rule (needed for unlayered CSS), and `'auto'` falls back to every rule when there's no utilities layer. |
| `prefix` | `'fl'` | Prefix for the generated names. |

## Browser support

It's experimental and built on CSS `@function` and `if()`, which Chromium 139+ (Chrome, Edge) and Safari 27.3+ support. Other browsers, Firefox included, get your original stepped CSS.

MIT
