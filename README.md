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

Each responsive class is a rule inside a `min-width` media query. The plugin leaves those rules alone and adds a copy of each one inside `@supports`. Each copy publishes its value as a custom property tagged with its breakpoint, and a shared CSS `@function` interpolates between the nearest values below and above the current viewport:

```css
@supports (top: --fl()) {
  /* The shared interpolator; the suffix is a hash of the generated functions */
  @function --fl_t8xlm(--v0, --v48rem) {
    --lo: var(--v0);
    --lo-w: 20rem;
    --hi: var(--v48rem, var(--lo));
    --hi-w: if(style(--v48rem): 48rem; else: 99999px);
    @media (width >= 48rem) {
      --lo: var(--v48rem, var(--v0));
      --lo-w: if(style(--v48rem): 48rem; else: 20rem);
      --hi: var(--lo);
      --hi-w: 99999px;
    }
    result: clamp(min(var(--lo), var(--hi)),
      calc(var(--lo) + (var(--hi) - var(--lo)) * ((100vw - var(--lo-w)) / (var(--hi-w) - var(--lo-w)))),
      max(var(--lo), var(--hi)));
  }
  @function --fl_t8xlm-mt() { result: --fl_t8xlm(var(--fl-mt-0), var(--fl-mt-48rem)); }

  @property --fl-mt-0 { syntax: "*"; inherits: false; }
  @property --fl-mt-48rem { syntax: "*"; inherits: false; }

  @layer utilities {
    .mt-6     { --fl-mt-0: 1.5rem; margin-top: --fl_t8xlm-mt() }
    .md\:mt-8 { --fl-mt-48rem: 2rem }
    @media (width >= 48rem) {
      .md\:mt-8 { margin-top: --fl_t8xlm-mt() }
    }
  }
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
- **Important utilities:** `md:mt-8!` keeps a single utility stepped

Units and properties in the first two groups usually mark a state switch (`opacity-0 md:opacity-100`). Turn them on with `include`, or keep a fluid property stepped everywhere with `exclude`.

## Options

| Option | Default | Description |
|---|---|---|
| `minWidth` | `'20rem'` | Viewport width where the base value sits (px, rem, em, or a number in px). |
| `containerMinWidth` | `minWidth` | The same for container variants like `@md:`. |
| `include` | `[]` | Groups to make fluid as well: `percentages`, `viewport-units`, `container-units`, `borders`, `transforms`, `opacity`, `font-weight`, or `'all'`. |
| `exclude` | `[]` | Property names to keep stepped, such as `'max-width'`. |
| `properties` | type and spacing | Replaces the default property list. |
| `layers` | `['utilities']` | Layers to read. `null` reads every rule (needed for unlayered CSS), and `'auto'` falls back to every rule when there's no utilities layer. |
| `prefix` | `'fl'` | Prefix for the generated names. |

## Browser support

It's experimental and built on CSS `@function` and `if()`, which Chromium 139+ (Chrome, Edge) and Safari 27.3+ support. Other browsers, Firefox included, get your original stepped CSS.

MIT
