# postcss-autofluid playground

A minimal Vite + Tailwind 4 project with `postcss-autofluid` installed.

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/danieledep/postcss-autofluid/tree/main/examples/playground)
[![Edit in CodeSandbox](https://codesandbox.io/static/img/play-codesandbox.svg)](https://codesandbox.io/p/github/danieledep/postcss-autofluid/main?file=/examples/playground/index.html)

Edit `index.html` and resize the preview. Every size is plain responsive Tailwind; the plugin makes it scale smoothly between breakpoints.

- `vite.config.js` runs Tailwind through `@tailwindcss/vite`.
- `postcss.config.js` adds `postcss-autofluid`, which Vite runs after Tailwind. Plugin options go here.
- `src/style.css` shows a theme variable redefined per breakpoint.

Run it locally:

```sh
npm install
npm run dev
```

Fluid values need a browser with CSS custom functions (Chromium 139+ or Safari 27.3+). Other browsers get Tailwind's stepped values.
