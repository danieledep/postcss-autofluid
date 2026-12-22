---
name: autofluid
description: Use when adding postcss-autofluid to a Tailwind project, or when fixing responsive classes so they scale fluidly without swollen gaps or collapsed padding.
---

# Add autofluid

1. `npm i -D postcss-autofluid`. Add it to `postcss.config.js` after `@tailwindcss/postcss`. With `@tailwindcss/vite`, the PostCSS config holds only autofluid. For Tailwind 3 or plain CSS, set `{ layers: null }`.
2. Rule: a property is fluid when an element has a size for it at 2+ breakpoints (`gap-4 md:gap-8`). A shorthand counts for its axes, sides and corners, so `gap-4 md:gap-x-8` and `p-6 md:pt-24` are fluid too.
3. Fix the classes:
   - **Layout flips** (`flex-col md:flex-row`, `grid-cols-1 md:grid-cols-3`): write `gap-y-10 md:gap-x-16`, not `gap-10 md:gap-16`, or the stacked gap swells just below `md`. Keep plain `gap-*` only when the spacing has the same role in both layouts.
   - **Zero resets** (`mt-8 md:mt-0`, `px-4 md:px-0`, `p-4 md:px-0`) shrink to ~0px on the old layout. Use a parent `gap-y-*` instead, or end with `!` (`md:mt-0!`) to keep it stepped.
   - **Start and end sides** (`p-4 md:ps-8`) can still step where the project also changes `pl-*` or `pr-*` at a breakpoint: use `pl-*`/`pr-*` or the same utility throughout.
   - **Transforms and opacity step.** For a moving offset use `relative top-8 md:top-16`, not `translate-y-*`. For size use `size-*`/`w-*`, not `scale-*`. Opacity is a switch; leave it.
   - **Big value in a narrow new column** (a value that only fits at `lg`): add a stop, e.g. `md:text-4xl lg:text-5xl`.
4. Check in Chrome at widths just below each breakpoint (e.g. 760px): no swollen gaps, no padding near 0, no overflow. Fluid sizing needs Chrome 139+ or Safari 27.3+; other browsers keep the stepped CSS.
