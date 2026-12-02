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

A property becomes fluid when it has a size at two or more breakpoints. By default the plugin covers margin, padding, inset, gap, scroll margin and padding, `space-*`, font size, line height, letter spacing, width and height with their min and max, `flex-basis` and border radius, in px, rem, em, ch, lh and similar units.

## What doesn't become fluid

Everything else remains as before. That includes percentages, viewport and container units, border widths, transforms, opacity and font weight, because a responsive change there is usually a state switch, like `opacity-0 md:opacity-100`. You can turn any of them on with `include`. To keep a single utility stepped, mark it `!important` (`md:mt-8!`).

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
