# postcss-autofluid

Responsive sizes scale smoothly between your breakpoints, with no changes to your markup.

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

Requires Node 20+ and PostCSS 8.4+.

## How it works

Each responsive class is a rule inside a `min-width` media query. The plugin leaves those rules alone and adds a copy of each one inside `@supports`. Each copy publishes its value as a custom property tagged with its breakpoint, and a shared CSS `@function` interpolates between the nearest values below and above the current viewport:

```css
@supports (top: --fl()) {
  @function --fl-mt() { result: --fl(var(--fl-mt-0), var(--fl-mt-48rem)); }

  .mt-6     { --fl-mt-0: 1.5rem; margin-top: --fl-mt() }
  .md\:mt-8 { --fl-mt-48rem: 2rem }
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

It's experimental and built on CSS `@function`, which only Chromium 139+ supports. Other browsers get your original stepped CSS.

MIT
