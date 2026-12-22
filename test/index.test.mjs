import { test } from 'node:test'
import assert from 'node:assert/strict'
import postcss from 'postcss'
import autofluid from '../index.js'

// What `@tailwindcss/postcss` emits for:
//   <div class="mt-6 md:mt-8 text-base xl:text-xl 2xl:mt-11 hover:mt-8 md:flex
//               md:mt-auto mt-6! max-md:mt-2 @md:mt-8 dark:mt-10 dark:md:mt-4">
const fixture = `
@layer theme {
  :root, :host {
    --spacing: 0.25rem;
    --text-base: 1rem;
    --text-base--line-height: calc(1.5 / 1);
    --text-xl: 1.25rem;
    --text-xl--line-height: calc(1.75 / 1.25);
  }
}
@layer utilities {
  .mt-6 { margin-top: calc(var(--spacing) * 6); }
  .mt-6\\! { margin-top: calc(var(--spacing) * 6) !important; }
  .text-base {
    font-size: var(--text-base);
    line-height: var(--tw-leading, var(--text-base--line-height));
  }
  @media (hover: hover) {
    .hover\\:mt-8:hover { margin-top: calc(var(--spacing) * 8); }
  }
  @media (width < 48rem) {
    .max-md\\:mt-2 { margin-top: calc(var(--spacing) * 2); }
  }
  @media (width >= 48rem) {
    .md\\:mt-8 { margin-top: calc(var(--spacing) * 8); }
    .md\\:mt-auto { margin-top: auto; }
    .md\\:flex { display: flex; }
  }
  @media (width >= 80rem) {
    .xl\\:text-xl {
      font-size: var(--text-xl);
      line-height: var(--tw-leading, var(--text-xl--line-height));
    }
  }
  @media (width >= 96rem) {
    .\\32 xl\\:mt-11 { margin-top: calc(var(--spacing) * 11); }
  }
  @container (width >= 28rem) {
    .\\@md\\:mt-8 { margin-top: calc(var(--spacing) * 8); }
  }
  @media (prefers-color-scheme: dark) {
    .dark\\:mt-10 { margin-top: calc(var(--spacing) * 10); }
    @media (width >= 48rem) {
      .dark\\:md\\:mt-4 { margin-top: calc(var(--spacing) * 4); }
    }
  }
}
`

// Most cases below are bare fragments with no layers, shaped like Tailwind v3
// output, so they read every rule; anything layered keeps the default.
const options = (css, opts) => ({ ...(/@layer\b/.test(css) ? {} : { layers: null }), ...opts })

const unhash = (css) => css.replace(/--([a-z][a-z0-9-]*?)_[0-9a-z]{5}\b/g, '--$1')
const run = async (css, opts) =>
  unhash((await postcss([autofluid(options(css, opts))]).process(css, { from: undefined })).css)

const warningsFor = async (css, opts) =>
  (await postcss([autofluid(options(css, opts))]).process(css, { from: undefined })).warnings().map((w) => w.text)

const isAppendix = (node) => node.name === 'supports' && node.parent.type === 'root' && /^\(top: --[\w-]+\(\)\)$/.test(node.params)

/** Just the block the plugin appends: the functions, the registrations and the next sizes. */
const appendix = async (css, opts) => {
  const out = await run(css, opts)
  return out.slice(out.lastIndexOf('@supports (top: '))
}

/** One line, one formatting. */
const flat = (css) => css.replace(/\s+/g, ' ').replace(/;? \}/g, '; }')

/** The contents of a node on one line, in one formatting whatever the input's was. */
const tidy = (node) => {
  const clean = node.clone()
  clean.cleanRaws()
  clean.walk((child) => child.cleanRaws())
  return clean.nodes.map(String).join('; ').replace(/\s+/g, ' ').replace(/;? \}/g, ' }').replace(/\};/g, '}').replace(/;?\s*$/, '')
}

/** The at-rules above a node, outermost first, without the appendix itself. */
const above = (node) => {
  const at = []
  for (let p = node.parent; p.type !== 'root'; p = p.parent) if (p.type === 'atrule' && !isAppendix(p)) at.unshift(`@${p.name} ${p.params.replace(/^\(/, '(').trim()}`)
  return at.join(' ')
}

/** A rule the plugin wrote to offer a next size: in the appendix, or next to the rule that makes it. */
const isOffer = (rule) => rule.nodes.length > 0 && rule.nodes.every((n) => /^--fl-.*(-next|-at|-\d+rem)$/.test(n.prop ?? ''))

/** What the stylesheet's own rules say for a selector, additions included. */
const inside = (css, selector) => {
  const found = []
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector === selector && !isOffer(rule)) found.push(tidy(rule))
  })
  return found
}

/** What the plugin offers as a next size for a selector, in the appendix or not: `<at-rules> | <declarations>`. */
const offers = (css, selector) => {
  const found = []
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector === selector && isOffer(rule)) found.push(`${above(rule)} | ${tidy(rule)}`)
  })
  return found
}

/** The stylesheet with everything the plugin added taken out again. */
const without = (css) => {
  const root = postcss.parse(css)
  root.walkAtRules('supports', (at) => { if (/^\(top: --fl\(\)\)$/.test(at.params)) at.remove() })
  root.walkRules((rule) => {
    if (!isOffer(rule)) return
    let empty = rule
    while (empty.parent.nodes.length === 1) empty = empty.parent
    empty.remove()
  })
  root.walkDecls((decl) => { if (/^--fl-/.test(decl.prop) || /^--fl-/.test(decl.value)) decl.remove() })
  return root.toString()
}

// ── Where the additions go ─────────────────────────────────────────────────

test('only adds to the stylesheet: taking the additions out gives Tailwind\'s output back', async () => {
  const out = await run(fixture)
  assert.notEqual(out, fixture)
  assert.equal(without(out).trim(), fixture.trim())
})

test('writes the size now, and the call that reads it, right after the declaration they follow', async () => {
  const out = await run(fixture)
  assert.deepEqual(inside(out, '.mt-6'), [
    'margin-top: calc(var(--spacing) * 6); --fl-mt: calc(var(--spacing) * 6); margin-top: --fl-mt()',
  ])
  assert.deepEqual(inside(out, '.text-base'), [
    'font-size: var(--text-base); --fl-fs: var(--text-base); font-size: --fl-fs(); ' +
      'line-height: var(--tw-leading, var(--text-base--line-height)); --fl-lh-num: var(--tw-leading, var(--text-base--line-height)); line-height: --fl-lh-num()',
  ])
  // a rule under a breakpoint starts its line there
  assert.deepEqual(inside(out, '.md\\:mt-8'), [
    'margin-top: calc(var(--spacing) * 8); --fl-mt: calc(var(--spacing) * 8); margin-top: --fl-mt-vw(48rem)',
  ])
})

test('a call never holds a var(), so browsers without functions drop it and keep the declaration above', async () => {
  // a declaration with a var() is kept at parse time and fails later, taking the first value with it
  for (const css of [fixture, `:root { --a: 1rem } .mt-a { margin-top: var(--a) } @media (width >= 48rem) { :root { --a: 2rem } }`]) {
    const root = postcss.parse(await run(css))
    let calls = 0
    root.walkDecls((decl) => {
      if (decl.prop === 'result' || !/^--fl[-(]/.test(decl.value)) return
      calls++
      assert.match(decl.value, /^--fl-[\w-]+\([\w.]*\)$/)
    })
    assert.ok(calls)
  }
})

test('offers a responsive value as the next size below its breakpoint, in the layer of its rule', async () => {
  const out = await run(fixture)
  assert.deepEqual(offers(out, '.md\\:mt-8'), [
    '@layer utilities @media (width < 48rem) | --fl-mt-next: calc(var(--spacing) * 8); --fl-mt-at: 48rem',
  ])
  assert.deepEqual(offers(out, '.xl\\:text-xl'), [
    '@layer utilities @media (width < 80rem) | --fl-fs-next: var(--text-xl); --fl-fs-at: 80rem; ' +
      '--fl-lh-num-next: var(--tw-leading, var(--text-xl--line-height)); --fl-lh-num-at: 80rem',
  ])
  assert.deepEqual(offers(out, '.mt-6'), [])
})

test('offers come widest breakpoint first, so the nearest one wins', async () => {
  const css = `.mt-4 { margin-top: 1rem } @media (width >= 40rem) { .sm\\:mt-6 { margin-top: 1.5rem } }
    @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } @media (width >= 64rem) { .lg\\:mt-12 { margin-top: 3rem } }`
  const out = await appendix(css)
  const order = [...out.matchAll(/@media \(width < (\d+)rem\)/g)].map((m) => +m[1])
  assert.deepEqual(order, [64, 48, 40])
})

test('a rule with nothing above it to head for is left as it is', async () => {
  const out = await run(fixture)
  // 2xl is the last breakpoint margins speak at, xl the last for text
  assert.deepEqual(inside(out, '.\\32 xl\\:mt-11'), ['margin-top: calc(var(--spacing) * 11)'])
  assert.deepEqual(inside(out, '.xl\\:text-xl'), ['font-size: var(--text-xl); line-height: var(--tw-leading, var(--text-xl--line-height))'])
})

test('understands escaped leading digits such as 2xl', async () => {
  assert.deepEqual(offers(await run(fixture), '.\\32 xl\\:mt-11'), [
    '@layer utilities @media (width < 96rem) | --fl-mt-next: calc(var(--spacing) * 11); --fl-mt-at: 96rem',
  ])
})

test('declares one interpolator, and a function per fluid property that reads its tokens', async () => {
  const css = `.mt-6 { margin-top: 1.5rem } .text-sm { font-size: 0.875rem } .w-4 { width: 1rem }
    @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } .md\\:text-xl { font-size: 1.25rem } }`
  const out = flat(await appendix(css))
  assert.ok(out.includes(
    '@function --fl(--now, --from, --next, --at) { result: if(style(--next): ' +
      'calc(var(--now) + (var(--next) - var(--now)) * clamp(0, (100vw - var(--from)) / (var(--at) - var(--from)), 1)); else: var(--now)); }',
  ))
  assert.ok(out.includes('@function --fl-mt(--start: 20rem) { result: --fl(var(--fl-mt), var(--start), var(--fl-mt-next), var(--fl-mt-at)); }'))
  assert.deepEqual([...out.matchAll(/@function (--[\w-]+)/g)].map((m) => m[1]), ['--fl', '--fl-mt', '--fl-fs'])
})

test('registers every published token as non-inherited, and nothing else', async () => {
  const out = await run(fixture)
  const registered = [...out.matchAll(/@property (--[\w-]+)/g)].map((m) => m[1])
  const set = new Set()
  postcss.parse(out).walkDecls(/^--fl-/, (decl) => { set.add(decl.prop) })
  assert.deepEqual([...registered].sort(), [...set].sort())
  assert.equal(new Set(registered).size, registered.length)
  assert.match(flat(out), /@property --fl-mt-next \{ syntax: "\*"; inherits: false; \}/)
})

test('skips properties that never vary across breakpoints', async () => {
  const css = `@layer utilities { .w-full { width: 100% } .w-4 { width: 1rem } .mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } }`
  const out = await run(css)
  assert.match(out, /--fl-mt-next/)
  assert.doesNotMatch(out, /--fl-w/)
})

test('a keyword at a breakpoint keeps its rule as written and clears the next size', async () => {
  const out = await run(fixture)
  assert.deepEqual(inside(out, '.md\\:mt-auto'), ['margin-top: auto'])
  assert.deepEqual(offers(out, '.md\\:mt-auto'), ['@layer utilities @media (width < 48rem) | --fl-mt-next: initial; --fl-mt-at: 48rem'])
})

test('leaves !important declarations to win on their own', async () => {
  const out = await run(fixture)
  assert.deepEqual(inside(out, '.mt-6\\!'), ['margin-top: calc(var(--spacing) * 6) !important'])
  assert.deepEqual(offers(out, '.mt-6\\!'), [])
})

test('a rule under another condition is a size now like any other, and clears what it outranks', async () => {
  const out = await run(fixture)
  assert.deepEqual(inside(out, '.max-md\\:mt-2'), ['margin-top: calc(var(--spacing) * 2); --fl-mt: calc(var(--spacing) * 2); margin-top: --fl-mt()'])
  assert.deepEqual(inside(out, '.dark\\:mt-10'), [
    // it comes after the breakpoints, so `md:mt-8 dark:mt-10` is 10 at every width
    'margin-top: calc(var(--spacing) * 10); --fl-mt: calc(var(--spacing) * 10); --fl-mt-next: initial; --fl-mt-cq-next: initial; margin-top: --fl-mt()',
  ])
  assert.deepEqual(offers(out, '.max-md\\:mt-2'), [])
})

test('a next size keeps every condition of its rule but the breakpoint', async () => {
  assert.deepEqual(offers(await run(fixture), '.dark\\:md\\:mt-4'), [
    '@layer utilities @media (width < 48rem) @media (prefers-color-scheme: dark) | --fl-mt-next: calc(var(--spacing) * 4); --fl-mt-at: 48rem',
  ])
})

test('ignores non-fluid properties and selectors with extra specificity', async () => {
  const out = await run(fixture)
  assert.deepEqual(inside(out, '.md\\:flex'), ['display: flex'])
  assert.deepEqual(inside(out, '.hover\\:mt-8:hover'), ['margin-top: calc(var(--spacing) * 8)'])
})

test('accepts the zero-specificity :where() wrapper of class-based variants', async () => {
  const css = `.mt-6 { margin-top: 1.5rem } .dark\\:mt-10:where(.dark, .dark *) { margin-top: 2.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } }`
  assert.deepEqual(inside(await run(css), '.dark\\:mt-10:where(.dark, .dark *)'), ['margin-top: 2.5rem; --fl-mt: 2.5rem; margin-top: --fl-mt()'])
})

test('works on unlayered Tailwind v3 output', async () => {
  const css = `.mt-6 { margin-top: 1.5rem } @media (min-width: 768px) { .md\\:mt-8 { margin-top: 2rem } }`
  const out = await run(css)
  assert.doesNotMatch(out, /@layer/)
  assert.deepEqual(inside(out, '.mt-6'), ['margin-top: 1.5rem; --fl-mt: 1.5rem; margin-top: --fl-mt()'])
  assert.deepEqual(offers(out, '.md\\:mt-8'), ['@media (width < 768px) | --fl-mt-next: 2rem; --fl-mt-at: 768px'])
})

test('is a no-op when nothing is fluidable', async () => {
  const css = `.flex { display: flex } @media (width >= 48rem) { .md\\:mt-auto { margin-top: auto } }`
  assert.equal(await run(css), css)
})

test('is a no-op when no rule has a next size to head for', async () => {
  // a lone `md:mt-8` has no size below md that could scale
  const css = `@media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } }`
  assert.equal(await run(css), css)
  assert.deepEqual(await warningsFor(css), [])
})

test('honours prefix and minWidth options', async () => {
  const out = (await run(fixture, { prefix: 'fluid', minWidth: '320px' }))
  assert.match(out, /@function --fluid\(/)
  assert.match(out, /@function --fluid-fs\(--start: 320px\)/)
  assert.match(out, /--fluid-mt-next/)
  assert.doesNotMatch(out, /--fl-/)
})

test('gives every generated node a source location', async () => {
  const root = postcss.parse(fixture, { from: '/app.css' })
  await postcss([autofluid({ include: 'all' })]).process(root, { from: '/app.css' })
  const missing = []
  root.walk((node) => { if (!node.source?.input.file) missing.push(node.type + ' ' + (node.selector || node.prop || node.params)) })
  assert.deepEqual(missing, [])
  const line = (text) => fixture.split('\n').findIndex((l) => l.includes(text)) + 1
  const call = []
  root.walkDecls('margin-top', (decl) => { if (decl.parent.selector === '.mt-6') call.push(decl.source.start.line) })
  assert.deepEqual(call, [line('.mt-6 {'), line('.mt-6 {')])
  root.last.walkRules('.md\\:mt-8', (rule) => { assert.equal(rule.source.start.line, line('.md\\:mt-8 {')) })
})

test('a list with selectors to leave alone gets a copy with the others, right after it', async () => {
  const css = `.mt-6, .prose > p { margin-top: 1.5rem; color: red } .mt-4, .mt-5 { margin-top: 1rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.mt-6, .prose > p'), ['margin-top: 1.5rem; color: red'])
  assert.deepEqual(inside(out, '.mt-6'), ['margin-top: 1.5rem; --fl-mt: 1.5rem; margin-top: --fl-mt(); color: red'])
  assert.ok(out.indexOf('.mt-6 {') < out.indexOf('.mt-4, .mt-5'))
  // a list of utilities needs none
  assert.deepEqual(inside(out, '.mt-4, .mt-5'), ['margin-top: 1rem; --fl-mt: 1rem; margin-top: --fl-mt()'])
})

// What Tailwind emits for `container max-w-4xl md:max-w-sm`: every width of `.container` comes first
const container = {
  dev: `@layer utilities {
  .container { width: 100%; @media (width >= 40rem) { max-width: 40rem; } @media (width >= 64rem) { max-width: 64rem; } }
  .max-w-4xl { max-width: 56rem; }
  @media (width >= 48rem) { .md\\:max-w-sm { max-width: 24rem; } }
}`,
  optimized: `@layer utilities{.container{width:100%}@media (min-width:40rem){.container{max-width:40rem}}@media (min-width:64rem){.container{max-width:64rem}}.max-w-4xl{max-width:56rem}@media (min-width:48rem){.md\\:max-w-sm{max-width:24rem}}}`,
}
for (const [shape, css] of Object.entries(container)) {
  test(`a wider breakpoint that comes before a rule is no next size for it (${shape} output)`, async () => {
    const out = await run(css)
    const own = postcss.parse(out).first
    const made = []
    own.walkAtRules('media', (at) => { if (at.params.startsWith('(width < ')) made.push(at) })
    // its offers stay with it, widest first, before the rules that beat it
    assert.deepEqual(made.map((at) => at.params), ['(width < 64rem)', '(width < 40rem)'])
    assert.ok(own.index(made[1]) < own.nodes.findIndex((n) => n.selector === '.max-w-4xl'))
    assert.doesNotMatch(out.slice(out.lastIndexOf('@supports (top: ')), /container/)
    // and those clear them
    assert.deepEqual(now(out, '.max-w-4xl'), ['--fl-max-w: 56rem', '--fl-max-w-40rem: initial', '--fl-max-w-next: initial'])
    // 40rem is nearer than `md:`, which comes later, so it has a token of its own
    assert.deepEqual(now(out, '.container').length > 0 && published(out).includes('--fl-max-w-40rem: 40rem'), true)
    assert.deepEqual(next(out, '.md\\:max-w-sm'), ['--fl-max-w-next: 24rem'])
  })
}

// ── The two shapes of input ────────────────────────────────────────────────

/**
 * Turn flat output — `@media { .sel { … } }` — into the nested shape Tailwind
 * emits when its optimizer is off: `.sel { @media { … } }`. Only top-level
 * media whose children are all rules are inverted, which is enough to mirror
 * every flat fixture here.
 */
function nest(css) {
  const root = postcss.parse(css)
  root.walkAtRules('media', (at) => {
    if (at.parent?.type !== 'root') return
    const replacements = []
    at.each((rule) => {
      if (rule.type !== 'rule') return
      const inner = at.clone({ nodes: [] })
      rule.each((node) => inner.append(node.clone()))
      replacements.push(rule.clone({ nodes: [inner] }))
    })
    if (replacements.length === at.nodes.length) at.replaceWith(replacements)
  })
  return root.toString()
}

const equivalent = async (css, opts) => {
  const flat = await appendix(css, opts)
  const nested = await appendix(nest(css), opts)
  assert.equal(nested, flat)
  return flat
}

test('reads a breakpoint nested inside its rule, not just above it', async () => {
  const out = await run(
    `.mt-6 { margin-top: 1.5rem } .md\\:mt-8 { @media (width >= 48rem) { margin-top: 2rem } } @media (width >= 64rem) { .lg\\:mt-9 { margin-top: 3rem } }`,
  )
  assert.deepEqual(offers(out, '.md\\:mt-8'), ['@media (width < 48rem) | --fl-mt-next: 2rem; --fl-mt-at: 48rem'])
  // the additions stay inside the nested query, next to the declaration
  assert.deepEqual(inside(out, '.md\\:mt-8'), ['@media (width >= 48rem) { margin-top: 2rem; --fl-mt: 2rem; margin-top: --fl-mt(48rem) }'])
})

test('flat and nested input produce identical appendices', async () => {
  // simple responsive
  assert.match(
    await equivalent(`.mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } @media (width >= 64rem) { .lg\\:mt-12 { margin-top: 3rem } }`),
    /@media \(width < 64rem\)[^@]*@media \(width < 48rem\)/,
  )
  // two properties under one breakpoint share a rule
  assert.match(
    flat(await equivalent(`.p-4 { padding: 1rem; margin-top: 0 } @media (width >= 48rem) { .md\\:p-8 { padding: 2rem; margin-top: 2rem } }`)),
    /\.md\\:p-8 \{ --fl-p-next: 2rem; --fl-p-at: 48rem; --fl-mt-next: 2rem; --fl-mt-at: 48rem; \}/,
  )
  // (the breakpoint sits outside the layer, so every layer has to be read)
  assert.match(
    await equivalent(`@layer utilities { .mt-6 { margin-top: 1.5rem } } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } }`, { layers: null }),
    /--fl-mt-next/,
  )
  // a keyword value emits nothing at all
  assert.equal(
    (await equivalent(`.mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-auto { margin-top: auto } }`)).includes('--fl'),
    false,
  )
})

test('skips &-nested rules in the nested shape, as it does when flattened', async () => {
  const hover = `&:hover { @media (width >= 48rem) { margin-top: 2rem } }`
  const out = await run(`.mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } .hover\\:mt-8 { ${hover} }`)
  assert.deepEqual(inside(out, '.hover\\:mt-8'), [hover])
})

test('reads a breakpoint nested two deep inside a rule', async () => {
  const out = await run(
    `.mt-6 { margin-top: 1.5rem } .dark\\:md\\:mt-4 { @media (prefers-color-scheme: dark) { @media (width >= 48rem) { margin-top: 1rem } } }`,
  )
  assert.deepEqual(offers(out, '.dark\\:md\\:mt-4'), ['@media (width < 48rem) @media (prefers-color-scheme: dark) | --fl-mt-next: 1rem; --fl-mt-at: 48rem'])
})

test('warns instead of silently emitting nothing when responsive values go unread', async () => {
  // every responsive utility is behind extra specificity, so none is readable
  const warnings = await warningsFor(`@media (width >= 48rem) { .md\\:mt-8 > p { margin-top: 2rem } }`)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /nothing was made fluid/)
})

test('stays silent when there is simply nothing responsive to make fluid', async () => {
  for (const css of [
    `.flex { display: flex }`,
    `@media (width >= 48rem) { .md\\:flex { display: flex } }`,
    `@media (width >= 48rem) { .md\\:mt-auto { margin-top: auto } }`,
  ]) {
    assert.deepEqual(await warningsFor(css), [], css)
  }
})

// ── Fences: layer, value kind, walls ───────────────────────────────────────

const themed = (body) => `@layer theme { :root, :host { --spacing: 0.25rem; --leading-none: 1; --container-md: 28rem } } ${body}`

test('reads only @layer utilities when the stylesheet has one', async () => {
  const css = themed(`
    @layer components { .card { padding: 1rem } @media (width >= 48rem) { .card { padding: 2rem } } }
    @layer utilities { .mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } }`)
  const out = await run(css)
  assert.match(out, /--fl-mt-next/)
  assert.doesNotMatch(out, /--fl-p/)
  // an explicit null reads every layer again
  assert.deepEqual(offers(await run(css, { layers: null }), '.card'), ['@layer components @media (width < 48rem) | --fl-p-next: 2rem; --fl-p-at: 48rem'])
})

test('reads only the utilities layer by default, and says so when the stylesheet has none', async () => {
  const v3 = `.mt-6 { margin-top: 1.5rem } @media (min-width: 768px) { .md\\:mt-8 { margin-top: 2rem } }`
  const plugin = (opts) => postcss([autofluid(opts)]).process(v3, { from: undefined })
  const res = await plugin()
  assert.equal(res.css, v3)
  assert.equal(res.warnings().length, 1)
  assert.match(res.warnings()[0].text, /none inside @layer utilities.*layers: null/)
  // 'auto' and null read unlayered output
  for (const layers of ['auto', null]) assert.match((await plugin({ layers })).css, /--fl-mt-next: 2rem/)
  // a plain stylesheet with nothing responsive stays silent
  assert.deepEqual((await postcss([autofluid()]).process(`.a { margin-top: 1rem }`, { from: undefined })).warnings(), [])
})

test('does not warn about responsive CSS outside the layers it reads', async () => {
  const css = themed(`@layer components { @media (width >= 48rem) { .card { padding: 2rem } } } @layer utilities { .flex { display: flex } }`)
  assert.deepEqual(await warningsFor(css), [])
})

/** Every token published anywhere in the output, as `name: value`. */
const published = (css) => {
  const out = []
  postcss.parse(css).walkDecls(/^--fl-/, (decl) => { out.push(`${decl.prop}: ${decl.value.trim()}`) })
  return out
}
/** The additions in a selector's one rule: its size now, token by token. */
const now = (css, selector) => {
  const out = []
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector === selector && !isOffer(rule)) rule.walkDecls(/^--fl-/, (decl) => { out.push(`${decl.prop}: ${decl.value.trim()}`) })
  })
  return out
}
/** What a selector offers, whatever the breakpoint: its next sizes, token by token. */
const next = (css, selector) => {
  const out = []
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector === selector && isOffer(rule)) rule.walkDecls(/-next$/, (decl) => { out.push(`${decl.prop}: ${decl.value.trim()}`) })
  })
  return out
}

test('with percentages and viewport and container units opted in, interpolates every length and nothing else', async () => {
  const css = themed(`@layer utilities {
    .w-64 { width: calc(var(--spacing) * 64) }
    .w-full { width: 100% }
    .w-1\\/2 { width: calc(1/2 * 100%) }
    .w-screen { width: 100vw }
    .w-\\[50cqw\\] { width: 50cqw }
    .w-\\(--x\\) { width: var(--x) }
    .w-fit { width: fit-content }
    .max-w-md { max-width: var(--container-md) }
    @media (width >= 48rem) {
      .md\\:w-96 { width: calc(var(--spacing) * 96) }
      .md\\:max-w-\\[40rem\\] { max-width: 40rem }
    }
  }`)
  const out = await run(css, { include: ['percentages', 'viewport-units', 'container-units'] })
  assert.deepEqual(now(out, '.w-64'), ['--fl-w: calc(var(--spacing) * 64)'])
  assert.deepEqual(now(out, '.max-w-md'), ['--fl-max-w: var(--container-md)'])
  // calc() mixes them with rem, so the two ends need not share a unit
  assert.deepEqual(now(out, '.w-full'), ['--fl-w: 100%'])
  assert.deepEqual(now(out, '.w-1\\/2'), ['--fl-w: calc(1/2 * 100%)'])
  assert.deepEqual(now(out, '.w-screen'), ['--fl-w: 100vw'])
  assert.deepEqual(now(out, '.w-\\[50cqw\\]'), ['--fl-w: 50cqw'])
  // keywords and unknown variables keep their value
  assert.deepEqual(inside(out, '.w-\\(--x\\)'), ['width: var(--x)'])
  assert.deepEqual(inside(out, '.w-fit'), ['width: fit-content'])
})

test('interpolates opted-in percentage heights and offsets too', async () => {
  const css = `.h-12 { height: 3rem } .top-4 { top: 1rem }
    @media (width >= 48rem) { .md\\:h-1\\/2 { height: 50% } .md\\:top-1\\/2 { top: 50% } }`
  const out = await run(css, { include: 'percentages' })
  assert.deepEqual(next(out, '.md\\:h-1\\/2'), ['--fl-h-next: 50%'])
  assert.deepEqual(next(out, '.md\\:top-1\\/2'), ['--fl-top-next: 50%'])
})

test('with borders opted in, splits border widths into their sides and axes', async () => {
  const css = `.border-2 { border-width: 2px } .border-\\[1px_2px\\] { border-width: 1px 2px } .border-x-2 { border-inline-width: 2px 4px }
    @media (width >= 48rem) { .md\\:border-8 { border-width: 8px } .md\\:border-y-4 { border-block-width: 4px } .md\\:border-s-4 { border-inline-start-width: 4px } }`
  const out = await run(css, { include: 'borders' })
  assert.deepEqual(inside(out, '.border-2'), ['border-width: 2px; --fl-border: 2px; border-width: --fl-border()'])
  // only the longhands with a responsive value anywhere are taken over; the
  // declaration as written still says the rest
  assert.deepEqual(inside(out, '.border-\\[1px_2px\\]'), ['border-width: 1px 2px; --fl-border-y: 1px; border-block-width: --fl-border-y()'])
  assert.deepEqual(inside(out, '.border-x-2'), ['border-inline-width: 2px 4px; --fl-border-s: 2px; border-inline-start-width: --fl-border-s()'])
  assert.deepEqual(next(out, '.md\\:border-y-4'), ['--fl-border-y-next: 4px'])
})

test('by default, a shorthand and its longhands are apart', async () => {
  const css = '.p-4 { padding: 1rem } @media (width >= 48rem) { .md\\:px-8 { padding-inline: 2rem } .md\\:p-8 { padding: 2rem } }'
  const out = await run(css)
  assert.deepEqual(inside(out, '.p-4'), ['padding: 1rem; --fl-p: 1rem; padding: --fl-p()'])
  assert.deepEqual(next(out, '.md\\:p-8'), ['--fl-p-next: 2rem'])
})

test('with shorthands opted in, a shorthand speaks for its longhands, where one of them changes further up', async () => {
  const css = `.p-4 { padding: 1rem } .px-2 { padding-inline: .5rem } .pt-2 { padding-top: .5rem }
    @media (width >= 48rem) { .md\\:p-8 { padding: 2rem } .md\\:px-8 { padding-inline: 2rem } .md\\:p-auto { padding: inherit } }`
  const out = await run(css, { include: 'shorthands' })
  assert.deepEqual(inside(out, '.p-4'), ['padding: 1rem; --fl-p: 1rem; padding: --fl-p(); --fl-px: var(--fl-p); padding-inline: --fl-px()'])
  assert.deepEqual(inside(out, '.px-2'), ['padding-inline: .5rem; --fl-px: .5rem; padding-inline: --fl-px()'])
  // its own size goes to every longhand the build sets, a wall too
  assert.deepEqual(next(out, '.md\\:p-8'), ['--fl-p-next: 2rem', '--fl-px-next: var(--fl-p-next)', '--fl-pt-next: var(--fl-p-next)'])
  assert.deepEqual(next(out, '.md\\:p-auto'), ['--fl-p-next: initial', '--fl-px-next: initial', '--fl-pt-next: initial'])
  assert.deepEqual(inside(out, '.pt-2'), ['padding-top: .5rem; --fl-pt: .5rem; padding-top: --fl-pt()'])
  assert.doesNotMatch(out, /padding-block/)
})

test('with shorthands opted in, a shorthand its longhands say all of makes no call of its own', async () => {
  const sides = ['t', 'top', 'r', 'right', 'b', 'bottom', 'l', 'left']
  const css = `.p-4 { padding: 1rem } .px-4 { padding-inline: 1rem }
    @media (width >= 48rem) { .md\\:ps-8 { padding-inline-start: 2rem } .md\\:px-8 { padding-inline: 2rem }
    ${sides.flatMap((side, i) => (i % 2 ? [] : `.md\\:p${side}-8 { padding-${sides[i + 1]}: 2rem }`)).join(' ')} }`
  const out = await run(css, { include: 'shorthands' })
  // the ends lose to the sides, so they are left out as well
  assert.deepEqual(inside(out, '.p-4')[0].match(/padding[\w-]*: --fl/g).sort(), ['padding-bottom: --fl', 'padding-left: --fl', 'padding-right: --fl', 'padding-top: --fl'])
  assert.deepEqual(inside(out, '.px-4')[0].match(/padding[\w-]*: --fl/g).sort(), ['padding-left: --fl', 'padding-right: --fl'])
})

test('with shorthands opted in, a shorthand has nothing to say for an axis that never changes', async () => {
  const out = await run('.gap-4 { gap: 1rem } .gap-x-2 { column-gap: .5rem } @media (width >= 48rem) { .md\\:w-8 { width: 2rem } }', { include: 'shorthands' })
  assert.deepEqual(inside(out, '.gap-4'), ['gap: 1rem'])
  assert.deepEqual(inside(out, '.gap-x-2'), ['column-gap: .5rem'])
})

test('with transforms and opacity opted in, interpolates Tailwind transform variables, rotate angles and opacity', async () => {
  const css = themed(`@layer utilities {
    .translate-x-4 { --tw-translate-x: calc(var(--spacing) * 4); translate: var(--tw-translate-x) var(--tw-translate-y) }
    .scale-100 { --tw-scale-x: 100%; --tw-scale-y: 100%; --tw-scale-z: 100%; scale: var(--tw-scale-x) var(--tw-scale-y) }
    .-scale-y-110 { --tw-scale-y: calc(110% * -1); scale: var(--tw-scale-x) var(--tw-scale-y) }
    .rotate-0 { rotate: 0 } .opacity-50 { opacity: 50% } .opacity-0 { opacity: 0 }
    .rotate-x-12 { --tw-rotate-x: rotateX(12deg) }
    @media (width >= 48rem) {
      .md\\:translate-x-1\\/2 { --tw-translate-x: calc(1 / 2 * 100%); translate: var(--tw-translate-x) var(--tw-translate-y) }
      .md\\:scale-150 { --tw-scale-x: 150%; --tw-scale-y: 150%; --tw-scale-z: 150%; scale: var(--tw-scale-x) var(--tw-scale-y) }
      .md\\:rotate-45 { rotate: 45deg } .md\\:opacity-100 { opacity: 1 } .md\\:rotate-x-45 { --tw-rotate-x: rotateX(45deg) }
    }
  }`)
  const out = await run(css, { include: ['transforms', 'opacity', 'percentages'] })
  // the variable is the property; its tokens drop the leading dashes. A custom
  // property takes any value, so the call needs a check of its own
  assert.deepEqual(inside(out, '.translate-x-4'), [
    '--tw-translate-x: calc(var(--spacing) * 4); --fl-translate-x: calc(var(--spacing) * 4); ' +
      '@supports (top: --fl()) { --tw-translate-x: --fl-translate-x() } translate: var(--tw-translate-x) var(--tw-translate-y)',
  ])
  assert.deepEqual(next(out, '.md\\:translate-x-1\\/2'), ['--fl-translate-x-next: calc(1 / 2 * 100%)'])
  // a ratio's percentage is published as its number
  assert.deepEqual(now(out, '.scale-100'), ['--fl-scale-x: 1', '--fl-scale-y: 1', '--fl-scale-z: 1'])
  assert.deepEqual(now(out, '.-scale-y-110'), ['--fl-scale-y: calc(1.1 * -1)'])
  assert.deepEqual(next(out, '.md\\:scale-150'), ['--fl-scale-x-next: 1.5', '--fl-scale-y-next: 1.5', '--fl-scale-z-next: 1.5'])
  assert.deepEqual(now(out, '.opacity-50'), ['--fl-opacity: 0.5'])
  assert.deepEqual(now(out, '.opacity-0'), ['--fl-opacity: 0'])
  assert.deepEqual(next(out, '.md\\:opacity-100'), ['--fl-opacity-next: 1'])
  // an angle's zero is 0deg; transform functions are not values
  assert.deepEqual(now(out, '.rotate-0'), ['--fl-rotate: 0deg'])
  assert.deepEqual(next(out, '.md\\:rotate-45'), ['--fl-rotate-next: 45deg'])
  assert.doesNotMatch(out, /--fl-(tw-)?rotate-x/)
  // the composed `translate` / `scale` declarations are left to Tailwind
  assert.doesNotMatch(out, /\s(translate|scale): --fl/)
})

test('reads opted-in Tailwind 3 transforms, which compose every axis in transform', async () => {
  const css = `.rotate-0 { --tw-rotate: 0deg; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) }
    .scale-100 { --tw-scale-x: 1; --tw-scale-y: 1; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) scale(var(--tw-scale-x), var(--tw-scale-y)) }
    @media (min-width: 768px) {
      .md\\:rotate-45 { --tw-rotate: 45deg; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) }
      .md\\:scale-150 { --tw-scale-x: 1.5; --tw-scale-y: 1.5; transform: translate(var(--tw-translate-x), var(--tw-translate-y)) scale(var(--tw-scale-x), var(--tw-scale-y)) }
    }`
  const out = await run(css, { include: 'transforms' })
  assert.deepEqual(now(out, '.rotate-0'), ['--fl-tw-rotate: 0deg'])
  assert.deepEqual(next(out, '.md\\:scale-150'), ['--fl-scale-x-next: 1.5', '--fl-scale-y-next: 1.5'])
})

test('exclude leaves the named properties out of the list, and only those', async () => {
  const css = `.max-w-md { max-width: 28rem } .mt-6 { margin-top: 1.5rem } .p-4 { padding: 1rem } .pt-4 { padding-top: 1rem }
    @media (width >= 48rem) { .md\\:max-w-xl { max-width: 36rem } .md\\:mt-8 { margin-top: 2rem } .md\\:p-8 { padding: 2rem } .md\\:pt-8 { padding-top: 2rem } }`
  const out = await run(css, { exclude: ['max-width', 'padding'] })
  assert.doesNotMatch(out, /--fl-max-w|--fl-p\b(?!t)/)
  assert.match(out, /--fl-mt-next: 2rem/)
  assert.match(out, /--fl-pt-next: 2rem/)
  // it applies to a custom list too
  assert.doesNotMatch(await run(css, { properties: ['margin-top', 'max-width'], exclude: ['max-width'] }), /--fl-max-w/)
})

test('interpolates line-height ratios on a family of their own, walled off from lengths', async () => {
  const css = themed(`@layer utilities {
    .leading-6 { line-height: calc(var(--spacing) * 6) } .leading-tight { line-height: 1.25 }
    @media (width >= 48rem) { .md\\:leading-none { line-height: var(--leading-none) } .md\\:leading-10 { line-height: calc(var(--spacing) * 10) } }
  }`)
  const out = await run(css)
  assert.deepEqual(now(out, '.leading-6'), ['--fl-lh: calc(var(--spacing) * 6)'])
  assert.deepEqual(now(out, '.leading-tight'), ['--fl-lh-num: 1.25'])
  // each kind offers its own next size and clears the other's
  assert.deepEqual(next(out, '.md\\:leading-10').sort(), ['--fl-lh-next: calc(var(--spacing) * 10)', '--fl-lh-num-next: initial'])
  assert.deepEqual(next(out, '.md\\:leading-none').sort(), ['--fl-lh-next: initial', '--fl-lh-num-next: var(--leading-none)'])
})

test('a fixed value at a breakpoint is a wall the size below cannot see past', async () => {
  const css = themed(`@layer utilities {
    .w-64 { width: calc(var(--spacing) * 64) }
    @media (width >= 48rem) { .md\\:w-auto { width: auto } }
    @media (width >= 64rem) { .lg\\:w-96 { width: calc(var(--spacing) * 96) } }
    @media (width >= 80rem) { .xl\\:w-auto { width: auto } }
  }`)
  const out = await run(css)
  assert.deepEqual(inside(out, '.md\\:w-auto'), ['width: auto'])
  // it comes after lg's offer, and so clears it on an element that has both
  assert.deepEqual(offers(out, '.lg\\:w-96'), ['@layer utilities @media (width < 64rem) | --fl-w-next: calc(var(--spacing) * 96); --fl-w-at: 64rem'])
  assert.deepEqual(offers(out, '.md\\:w-auto'), ['@layer utilities @media (width < 48rem) | --fl-w-next: initial'])
  assert.ok(out.indexOf('(width < 64rem)') < out.indexOf('(width < 48rem)'))
  // above the last length there is nothing to clear
  assert.deepEqual(offers(out, '.xl\\:w-auto'), [])
})

test('a property whose only responsive values are fixed is left alone', async () => {
  const css = themed(`@layer utilities { .w-64 { width: 16rem } @media (width >= 48rem) { .md\\:w-auto { width: auto } } }`)
  assert.equal(await run(css), css)
})

test('publishes a bare zero as 0px, since 0 inside calc() is a number', async () => {
  // Tailwind's optimizer emits `top: 0` for `top-0` and `margin-top: 0` for `mt-0`
  const css = `.top-0 { top: 0 } .mt-4 { margin-top: 1rem } @media (width >= 48rem) { .md\\:top-4 { top: 1rem } .md\\:mt-0 { margin-top: 0 } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.top-0'), ['top: 0; --fl-top: 0px; top: --fl-top()'])
  assert.deepEqual(next(out, '.md\\:mt-0'), ['--fl-mt-next: 0px'])
})

test('keeps slash radii as written, since a top-level / is a separator, not division', async () => {
  // `rounded-[4px/8px]`; the optimizer also strips the spaces from `rounded-[4px_/_8px]`
  const css = `.rounded-sm { border-radius: 0.25rem } .rounded-\\[4px\\/8px\\] { border-radius: 4px/8px } .rounded-calc { border-radius: calc(1rem / 2) }
    @media (width >= 48rem) { .md\\:rounded-2xl { border-radius: 1rem } .md\\:rounded-\\[16px\\/32px\\] { border-radius: 16px/32px } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.rounded-\\[4px\\/8px\\]'), ['border-radius: 4px/8px'])
  assert.deepEqual(next(out, '.md\\:rounded-\\[16px\\/32px\\]'), ['--fl-rounded-next: initial'])
  // division inside calc() is still arithmetic
  assert.deepEqual(now(out, '.rounded-calc'), ['--fl-rounded: calc(1rem / 2)'])
})

test('treats lengths standing in for infinity as fixed', async () => {
  // Tailwind's optimizer folds `rounded-full`'s calc(infinity * 1px) into 2147483647px
  const css = `.rounded-sm { border-radius: 0.25rem }
    @media (width >= 48rem) { .md\\:rounded-full { border-radius: 2147483647px } .md\\:rounded-xl { border-radius: 0.75rem } }`
  const out = await run(css)
  assert.deepEqual(next(out, '.md\\:rounded-full'), ['--fl-rounded-next: initial'])
  assert.deepEqual(inside(out, '.md\\:rounded-full'), ['border-radius: 2147483647px'])
})

test('makes start and end utilities fluid, and splits two-value logical shorthands', async () => {
  const css = `.ms-4 { margin-inline-start: 1rem } .start-0 { inset-inline-start: 0 } .rounded-s-sm { border-start-start-radius: 0.25rem; border-end-start-radius: 0.25rem }
    .mx-pair { margin-inline: 4px 8px }
    @media (width >= 48rem) { .md\\:ms-8 { margin-inline-start: 2rem } .md\\:start-8 { inset-inline-start: 2rem } .md\\:rounded-s-2xl { border-start-start-radius: 1rem; border-end-start-radius: 1rem } .md\\:mx-pair { margin-inline: 8px 16px } }`
  const out = await run(css)
  for (const prop of ['ms', 'inset-s', 'rounded-ss', 'rounded-es', 'me']) assert.match(out, new RegExp(`@function --fl-${prop}\\(`), prop)
  assert.deepEqual(now(out, '.start-0'), ['--fl-inset-s: 0px'])
  assert.deepEqual(inside(out, '.mx-pair'), [
    'margin-inline: 4px 8px; --fl-ms: 4px; margin-inline-start: --fl-ms(); --fl-me: 8px; margin-inline-end: --fl-me()',
  ])
})

test('makes space-x and space-y fluid on the children they target', async () => {
  // what Tailwind emits for space-y-4 md:space-y-8 (dev output; the optimizer only drops the spaces around >)
  const css = themed(`@layer utilities {
    :where(.space-y-4 > :not(:last-child)) { --tw-space-y-reverse: 0; margin-block-start: calc(calc(var(--spacing) * 4) * var(--tw-space-y-reverse)); margin-block-end: calc(calc(var(--spacing) * 4) * calc(1 - var(--tw-space-y-reverse))) }
    :where(.space-y-reverse > :not(:last-child)) { --tw-space-y-reverse: 1 }
    @media (min-width:48rem) { :where(.md\\:space-y-8>:not(:last-child)) { --tw-space-y-reverse: 0; margin-block-start: calc(calc(var(--spacing) * 8) * var(--tw-space-y-reverse)); margin-block-end: calc(calc(var(--spacing) * 8) * calc(1 - var(--tw-space-y-reverse))) } }
  }`)
  const out = await run(css)
  // the reverse variable is the rule's own, so the value is known to be a length
  assert.deepEqual(now(out, ':where(.space-y-4 > :not(:last-child))'), [
    '--fl-mbs: calc(calc(var(--spacing) * 4) * var(--tw-space-y-reverse))',
    '--fl-mbe: calc(calc(var(--spacing) * 4) * calc(1 - var(--tw-space-y-reverse)))',
  ])
  assert.deepEqual(next(out, ':where(.md\\:space-y-8>:not(:last-child))'), [
    '--fl-mbs-next: calc(calc(var(--spacing) * 8) * var(--tw-space-y-reverse))',
    '--fl-mbe-next: calc(calc(var(--spacing) * 8) * calc(1 - var(--tw-space-y-reverse)))',
  ])
  // the reverse flip itself is not a fluid property
  assert.deepEqual(inside(out, ':where(.space-y-reverse > :not(:last-child))'), ['--tw-space-y-reverse: 1'])
})

test('still ignores other child selectors and anything more specific', async () => {
  const css = `:where(.kids > *) { margin-top: 1rem } .a > .b { margin-top: 1rem } @media (width >= 48rem) { :where(.md\\:kids > *) { margin-top: 2rem } }`
  assert.equal(await run(css), css)
})

// ── Containers ─────────────────────────────────────────────────────────────

test('interpolates container breakpoints over the container width', async () => {
  const css = `.mt-4 { margin-top: 1rem } @container (width >= 28rem) { .\\@md\\:mt-8 { margin-top: 2rem } } @container (width >= 36rem) { .\\@xl\\:mt-16 { margin-top: 4rem } }
    @container card (width >= 28rem) { .\\@md\\/card\\:mt-3 { margin-top: 0.75rem } }`
  const out = await run(css, { containerMinWidth: '16rem' })
  const functions = flat(out)
  assert.match(functions, /@function --fl-c\(--now, --from, --next, --at\) \{ result: if\(style\(--next\): calc\(.*100cqw/)
  assert.ok(functions.includes('@function --fl-mt(--start: 16rem) { result: --fl-c(var(--fl-mt), var(--start), var(--fl-mt-cq-next), var(--fl-mt-cq-at)); }'))
  // nothing speaks to the viewport here
  assert.doesNotMatch(out, /100vw/)
  assert.deepEqual(offers(out, '.\\@md\\:mt-8'), ['@container (width < 28rem) | --fl-mt-cq-next: 2rem; --fl-mt-cq-at: 28rem'])
  assert.deepEqual(inside(out, '.\\@md\\:mt-8'), ['margin-top: 2rem; --fl-mt: 2rem; margin-top: --fl-mt(28rem)'])
  // a named container is a condition on the size now
  assert.deepEqual(inside(out, '.\\@md\\/card\\:mt-3'), ['margin-top: 0.75rem; --fl-mt: 0.75rem; --fl-mt-cq-next: initial; margin-top: --fl-mt()'])
})

test('a property with both kinds of breakpoint has a function for each, and one that picks', async () => {
  const css = `.mt-4 { margin-top: 1rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } @media (width >= 64rem) { .lg\\:mt-9 { margin-top: 2.25rem } .lg\\:mt-auto { margin-top: auto } }
    @container (width >= 28rem) { .\\@md\\:mt-12 { margin-top: 3rem } } @container (width >= 36rem) { .\\@xl\\:mt-16 { margin-top: 4rem } }`
  const out = await run(css)
  // a base value follows the viewport if the element says anything there, else the container
  assert.ok(flat(out).includes(
    '@function --fl-mt(--start: 20rem) { result: if(style(--fl-mt-at): --fl(var(--fl-mt), var(--start), var(--fl-mt-next), var(--fl-mt-at)); ' +
      'else: --fl-c(var(--fl-mt), 20rem, var(--fl-mt-cq-next), var(--fl-mt-cq-at))); }',
  ))
  // a value set on one axis stays on it
  assert.match(inside(out, '.md\\:mt-8')[0], /margin-top: --fl-mt-vw\(48rem\)$/)
  assert.match(inside(out, '.\\@md\\:mt-12')[0], /margin-top: --fl-mt-cq\(28rem\)$/)
  // so a wall says that its element speaks to the viewport
  assert.deepEqual(offers(out, '.lg\\:mt-auto'), ['@media (width < 64rem) | --fl-mt-next: initial; --fl-mt-at: 64rem'])
})

test('a container query mixed with a breakpoint stays a condition', async () => {
  const css = `.mt-4 { margin-top: 1rem } @container (width >= 32rem) { @media (width >= 48rem) { .\\@lg\\:md\\:mt-2 { margin-top: 0.5rem } } }`
  const out = await run(css)
  assert.deepEqual(offers(out, '.\\@lg\\:md\\:mt-2'), ['@media (width < 48rem) @container (width >= 32rem) | --fl-mt-next: 0.5rem; --fl-mt-at: 48rem'])
  assert.doesNotMatch(out, /cqw|-cq/)
})

test('output without container breakpoints has no container machinery', async () => {
  const out = await run(`.mt-4 { margin-top: 1rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } }`)
  assert.doesNotMatch(out, /cq|@container|-vw\(/)
})

test('points the no-op warning at the first unread declaration', async () => {
  const css = `@media (width >= 48rem) { .md\\:mt-8 > p { margin-top: 2rem } }`
  const [warning] = (await postcss([autofluid()]).process(css, { from: undefined })).warnings()
  assert.equal(warning.plugin, 'postcss-autofluid')
  assert.equal(warning.node.prop, 'margin-top')
  assert.equal(warning.line, 1)
})

// ── Conditions inside breakpoints ──────────────────────────────────────────

// What `@tailwindcss/postcss` 4.3 emits for `h1 md:h0 md:h2 md:h3` with
//   @utility h0 { font-size: 64px; line-height: 72px; @variant md { font-size: 88px; line-height: 96px; } }
//   @utility h1 { font-size: 48px; line-height: 56px; @variant md { font-size: 64px; line-height: 72px; } }
//   @utility h2 { font-size: 40px; @variant lg { font-size: 56px; } }
//   @utility h3 { font-size: 30px; @variant max-lg { font-size: 20px; } }
// `md:` on a utility with its own `@variant md` nests one breakpoint in another.
const nestedVariants = {
  dev: `
@layer utilities {
  .h1 {
    font-size: 48px;
    line-height: 56px;
    @media (width >= 48rem) {
      font-size: 64px;
      line-height: 72px;
    }
  }
  @media (width >= 48rem) {
    .md\\:h0 {
      font-size: 64px;
      line-height: 72px;
    }
    @media (width >= 48rem) {
      .md\\:h0 {
        font-size: 88px;
        line-height: 96px;
      }
    }
    .md\\:h2 {
      font-size: 40px;
    }
    @media (width >= 64rem) {
      .md\\:h2 {
        font-size: 56px;
      }
    }
    .md\\:h3 {
      font-size: 30px;
    }
    @media (width < 64rem) {
      .md\\:h3 {
        font-size: 20px;
      }
    }
  }
}
`,
  // The optimizer also merges `.h1` and `.md\\:h0` into one list at md.
  optimized: `@layer utilities{.h1{font-size:48px;line-height:56px}@media (min-width:48rem){.h1,.md\\:h0{font-size:64px;line-height:72px}@media (min-width:48rem){.md\\:h0{font-size:88px;line-height:96px}}.md\\:h2{font-size:40px}@media (min-width:64rem){.md\\:h2{font-size:56px}}.md\\:h3{font-size:30px}@media not all and (min-width:64rem){.md\\:h3{font-size:20px}}}}`,
}

for (const [shape, css] of Object.entries(nestedVariants)) {
  test(`a breakpoint nested in the same breakpoint offers the inner value last (${shape} output)`, async () => {
    const out = await run(css)
    const own = offers(out, '.md\\:h0').concat(offers(out, '.h1, .md\\:h0'))
    // the inner value wins at md and up, as it does in plain Tailwind
    for (const [prop, inner] of [['fs', '88px'], ['lh', '96px']]) {
      const text = out.slice(out.lastIndexOf('@supports (top: '))
      const values = [...text.matchAll(new RegExp(`--fl-${prop}-next: ?(\\d+px)`, 'g'))].map((m) => m[1])
      assert.ok(values.includes(inner) && values.indexOf(inner) > values.indexOf(prop === 'fs' ? '64px' : '72px'), `${prop}: ${values}`)
    }
    // implied by the breakpoint, so not a condition on the offer
    for (const line of own) assert.match(line, /^@layer utilities @media \(width < 48rem\) \| /)
  })

  test(`a breakpoint nested in a lower one offers at the higher breakpoint (${shape} output)`, async () => {
    const out = await run(css)
    assert.deepEqual(offers(out, '.md\\:h2').sort(), [
      '@layer utilities @media (width < 48rem) | --fl-fs-next: 40px; --fl-fs-at: 48rem',
      '@layer utilities @media (width < 64rem) | --fl-fs-next: 56px; --fl-fs-at: 64rem',
    ])
  })

  test(`a max-width variant nested in a breakpoint stays a condition, after the outer value (${shape} output)`, async () => {
    const [outer, inner, ...rest] = offers(await run(css), '.md\\:h3')
    assert.deepEqual(rest, [])
    assert.equal(outer, '@layer utilities @media (width < 48rem) | --fl-fs-next: 30px; --fl-fs-at: 48rem')
    assert.match(inner, /^@layer utilities @media \(width < 48rem\) @media .*64rem\) \| --fl-fs-next: 20px; --fl-fs-at: 48rem$/)
  })
}

// What `@tailwindcss/postcss` 4.3.4 emits for `mt-6 md:mt-8 scoped:mt-2 md:scoped:mt-10` with
//   @custom-variant scoped { @scope (.card) { @slot; } }
// Since 4.3.4 an `@scope` variant wraps the utility; earlier releases nested
// the `@scope` inside the rule, and the optimizer emptied it.
const scopeVariant = {
  dev: `
@layer theme {
  :root, :host {
    --spacing: 0.25rem;
  }
}
@layer utilities {
  .mt-6 {
    margin-top: calc(var(--spacing) * 6);
  }
  @media (width >= 48rem) {
    .md\\:mt-8 {
      margin-top: calc(var(--spacing) * 8);
    }
  }
  @scope (.card) {
    .scoped\\:mt-2 {
      margin-top: calc(var(--spacing) * 2);
    }
  }
  @media (width >= 48rem) {
    @scope (.card) {
      .md\\:scoped\\:mt-10 {
        margin-top: calc(var(--spacing) * 10);
      }
    }
  }
}
`,
  optimized: `@layer theme{:root,:host{--spacing:.25rem}}@layer utilities{.mt-6{margin-top:calc(var(--spacing) * 6)}@media (min-width:48rem){.md\\:mt-8{margin-top:calc(var(--spacing) * 8)}}@scope(.card){.scoped\\:mt-2{margin-top:calc(var(--spacing) * 2)}}@media (min-width:48rem){@scope(.card){.md\\:scoped\\:mt-10{margin-top:calc(var(--spacing) * 10)}}}}`,
}

for (const [shape, css] of Object.entries(scopeVariant)) {
  test(`an @scope variant is a condition like any other (${shape} output)`, async () => {
    const out = await run(css)
    assert.equal(without(out).trim(), css.trim())
    // it comes after `md:mt-8` and wins over it at every width
    assert.deepEqual(now(out, '.scoped\\:mt-2'), ['--fl-mt: calc(var(--spacing) * 2)', '--fl-mt-next: initial'])
    // the next size keeps the scope and drops only the breakpoint
    const [offer, ...rest] = offers(out, '.md\\:scoped\\:mt-10')
    assert.deepEqual(rest, [])
    assert.match(offer, /^@layer utilities @media \(width < 48rem\) @scope \(\.card\) \| --fl-mt-next: calc\(var\(--spacing\) \* 10\); --fl-mt-at: 48rem$/)
  })
}

// ── The default scope, and what opts in ────────────────────────────────────

test('by default, percentages, viewport and container units are walls, not curves', async () => {
  // stack then columns: full width below md, half from md, as in Tailwind
  const css = `@layer utilities { .w-full { width: 100% } .w-12 { width: 3rem } .mt-\\[2vw\\] { margin-top: 2vw } .mt-4 { margin-top: 1rem }
    @media (width >= 48rem) { .md\\:w-1\\/2 { width: calc(1/2 * 100%) } .md\\:w-64 { width: 16rem } .md\\:mt-\\[50cqw\\] { margin-top: 50cqw } .md\\:mt-8 { margin-top: 2rem } } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.w-full'), ['width: 100%'])
  assert.deepEqual(inside(out, '.md\\:w-1\\/2'), ['width: calc(1/2 * 100%)'])
  assert.deepEqual(next(out, '.md\\:w-1\\/2'), ['--fl-w-next: initial'])
  assert.deepEqual(now(out, '.w-12'), ['--fl-w: 3rem'])
  assert.deepEqual(inside(out, '.mt-\\[2vw\\]'), ['margin-top: 2vw'])
  assert.deepEqual(next(out, '.md\\:mt-\\[50cqw\\]'), ['--fl-mt-next: initial'])
})

test('with font-weight opted in, interpolates numeric weights and keeps keywords fixed', async () => {
  const css = `@layer theme { :root, :host { --font-weight-normal: 400; --font-weight-bold: 700 } }
  @layer utilities {
    .font-normal { --tw-font-weight: var(--font-weight-normal); font-weight: var(--font-weight-normal) }
    .font-\\[350\\] { font-weight: 350 } .font-\\[bold\\] { font-weight: bold }
    @media (width >= 48rem) {
      .md\\:font-\\[bolder\\] { font-weight: bolder }
    }
    @media (width >= 64rem) {
      .lg\\:font-bold { --tw-font-weight: var(--font-weight-bold); font-weight: var(--font-weight-bold) }
      .lg\\:font-\\[650\\] { font-weight: 650 }
    }
  }`
  // off by default: weights step like Tailwind
  assert.equal(await run(css), css)
  const out = await run(css, { include: 'font-weight' })
  // the theme variable stays live in the token, as for every other value; Tailwind's own is left to Tailwind
  assert.deepEqual(inside(out, '.font-normal'), [
    '--tw-font-weight: var(--font-weight-normal); font-weight: var(--font-weight-normal); --fl-fw: var(--font-weight-normal); font-weight: --fl-fw()',
  ])
  assert.deepEqual(next(out, '.lg\\:font-bold'), ['--fl-fw-next: var(--font-weight-bold)'])
  assert.deepEqual(now(out, '.font-\\[350\\]'), ['--fl-fw: 350'])
  assert.deepEqual(next(out, '.lg\\:font-\\[650\\]'), ['--fl-fw-next: 650'])
  // a keyword is a value to keep, and a wall where it sits at a breakpoint
  assert.deepEqual(inside(out, '.font-\\[bold\\]'), ['font-weight: bold'])
  assert.deepEqual(next(out, '.md\\:font-\\[bolder\\]'), ['--fl-fw-next: initial'])
  // a weight is never a length: no 0px, no px anywhere in its tokens
  for (const token of published(out)) assert.doesNotMatch(token, /px/)
})

test('by default, transforms, opacity and border widths step like Tailwind', async () => {
  // an off-canvas drawer, a show-on-desktop element and a border that appears
  const css = `@layer utilities {
    .-translate-x-full { --tw-translate-x: -100%; translate: var(--tw-translate-x) var(--tw-translate-y) }
    .opacity-0 { opacity: 0% } .border-0 { border-width: 0px } .rotate-0 { rotate: 0deg }
    @media (width >= 64rem) {
      .lg\\:translate-x-0 { --tw-translate-x: 0px; translate: var(--tw-translate-x) var(--tw-translate-y) }
      .lg\\:opacity-100 { opacity: 100% } .lg\\:border { border-width: 1px } .lg\\:rotate-180 { rotate: 180deg }
    } }`
  assert.equal(await run(css), css)
  // opting in to transforms alone keeps the drawer's -100% as it is: it is a percentage
  const out = await run(css, { include: 'transforms' })
  assert.deepEqual(now(out, '.-translate-x-full'), [])
  assert.deepEqual(next(out, '.lg\\:rotate-180'), ['--fl-rotate-next: 180deg'])
  assert.doesNotMatch(out, /--fl-opacity|--fl-border/)
  // 'all' turns every group on
  const all = published(await run(css, { include: 'all' }))
  for (const token of ['--fl-translate-x: -100%', '--fl-opacity-next: 1', '--fl-border-next: 1px']) assert.ok(all.includes(token), token)
})

test('names the shared functions after their text, so stylesheets on one page do not collide', async () => {
  const build = async (css) => (await postcss([autofluid()]).process(css, { from: undefined })).css
  const names = (css) => [...css.matchAll(/@function (--[\w-]+)\(/g)].map((m) => m[1])
  const one = (first, second) => `@layer utilities { .${first} { ${first}: 1rem } @media (width >= 48rem) { .md\\:${first} { ${first}: ${second} } } }`
  const a = names(await build(one('margin-top', '2rem')))
  assert.match(a[0], /^--fl_[0-9a-z]{5}$/)
  assert.equal(a[1], `${a[0]}-mt`)
  // the same functions get the same names, whatever values and breakpoints the file holds
  assert.deepEqual(names(await build(one('margin-top', '3rem').replace('48rem', '64rem'))), a)
  // another property, another start: other functions
  const b = names(await build(one('padding-top', '2rem')))
  assert.notEqual(b[0], a[0])
  const c = (await postcss([autofluid({ minWidth: 400 })]).process(one('margin-top', '2rem'), { from: undefined })).css
  assert.ok(names(c).every((name) => !a.includes(name)))
  // every call goes to a function of its own stylesheet
  const css = await build(one('margin-top', '2rem'))
  for (const [, name] of css.matchAll(/: (--fl_[\w-]+)\(/g)) assert.ok(names(css).includes(name), name)
  // the feature check keeps its plain name
  assert.match(css, /@supports \(top: --fl\(\)\)/)
})

test('accepts the obvious forms of each option', async () => {
  const css = `@layer utilities { .mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } }`
  // a single layer name as a string
  assert.match(await run(css, { layers: 'utilities' }), /--fl-mt-next/)
  // a bare number of pixels
  assert.match(await run(css, { minWidth: 320 }), /--fl-mt\(--start: 320px\)/)
  assert.match(await run(css, { minWidth: '0' }), /--fl-mt\(--start: 0px\)/)
  // a single property name as a string
  assert.match(await run(css, { properties: 'margin-top' }), /--fl-mt-next/)
  assert.equal(await run(css, { exclude: 'margin-top' }), css)
  // postcss-load-config passes `true` or nothing for an option-less plugin
  assert.doesNotThrow(() => autofluid(true))
  assert.doesNotThrow(() => autofluid())
})

test('throws a clear error for an option it cannot use', () => {
  const throws = (opts, pattern) => assert.throws(() => autofluid(opts), (error) => {
    assert.match(error.message, /^postcss-autofluid: /)
    assert.match(error.message, pattern)
    return true
  })
  throws({ units: ['%'] }, /`units` was removed.*include: \['percentages'/)
  throws({ minwidth: '20rem' }, /unknown option `minwidth`\. Known options: prefix, minWidth/)
  throws({ minWidth: '20' }, /`minWidth` must be a length/)
  throws({ minWidth: '20vw' }, /`minWidth` must be a length/)
  throws({ containerMinWidth: -1 }, /`containerMinWidth` must be a length/)
  throws({ include: ['transform'] }, /unknown group 'transform' in `include`\. Groups: percentages, viewport-units, container-units, borders, transforms, opacity, font-weight, shorthands, all/)
  throws({ layers: 42 }, /`layers` must be a string or an array of strings/)
  throws({ properties: [''] }, /`properties` must be a string or an array of strings/)
  throws({ prefix: 'f l' }, /`prefix` must be letters, digits and dashes/)
  throws({ prefix: 'fl_x' }, /`prefix` must be/)
  throws('fl', /options must be an object/)
})

test('sr-only and not-sr-only are a switch: their lengths are fixed, under any variant or prefix', async () => {
  const hidden = 'position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px'
  const shown = 'position: static; width: auto; height: auto; padding: 0; margin: 0'
  const css = themed(`@layer utilities {
    .sr-only { ${hidden} }
    .w-24 { width: calc(var(--spacing) * 24) }
    .p-4 { padding: calc(var(--spacing) * 4) }
    @media (width >= 48rem) {
      .md\\:sr-only { ${hidden} }
      .md\\:not-sr-only { ${shown} }
      .tw\\:md\\:sr-only { ${hidden} }
      .dark\\:md\\:sr-only:where(.dark, .dark *) { ${hidden} }
    }
    @media (width >= 64rem) { .lg\\:p-8 { padding: calc(var(--spacing) * 8) } }
  }`)
  const out = await run(css)
  // `width: 1px` at md is not a value to bend towards: width has nothing responsive left
  assert.doesNotMatch(out, /--fl-[whm]\b/)
  // where a property is fluid, the switch is a wall at its breakpoint and its rule stays as written
  for (const [selector, body] of [['.md\\:sr-only', hidden], ['.md\\:not-sr-only', shown], ['.tw\\:md\\:sr-only', hidden], ['.dark\\:md\\:sr-only:where(.dark, .dark *)', hidden]]) {
    assert.deepEqual(next(out, selector), ['--fl-p-next: initial'], selector)
    assert.deepEqual(inside(out, selector), [body], selector)
  }
  assert.deepEqual(inside(out, '.sr-only'), [hidden])
  assert.deepEqual(now(out, '.p-4'), ['--fl-p: calc(var(--spacing) * 4)'])
})

test('sr-only merged into a list with a utility leaves the utility fluid', async () => {
  const css = `.p-1, .sr-only { padding: 1px } @media (width >= 48rem) { .md\\:p-8, .md\\:sr-only { padding: 2rem } } @media (width >= 64rem) { .lg\\:p-9 { padding: 3rem } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.p-1, .sr-only'), ['padding: 1px'])
  assert.deepEqual(inside(out, '.p-1'), ['padding: 1px; --fl-p: 1px; padding: --fl-p()'])
  assert.deepEqual(next(out, '.md\\:p-8'), ['--fl-p-next: 2rem'])
  assert.deepEqual(next(out, '.md\\:sr-only'), ['--fl-p-next: initial'])
})

test('a class that merely contains sr-only in its name is read as usual', async () => {
  const css = `.sr-only-ish { width: 1rem } @media (width >= 48rem) { .md\\:sr-only-ish { width: 2rem } }`
  assert.deepEqual(next(await run(css), '.md\\:sr-only-ish'), ['--fl-w-next: 2rem'])
})

test('a selector that comes back further down is written to in both places', async () => {
  // plain CSS gives `.a.b` 2rem: the second `.a` comes after `.b`
  const css = `@layer utilities { .a { padding: 1rem } .b { padding: 3rem } .a { padding: 2rem }
    @media (width >= 48rem) { .md\\:p-8 { padding: 4rem } } }`
  assert.deepEqual(inside(await run(css), '.a'), ['padding: 1rem; --fl-p: 1rem; padding: --fl-p()', 'padding: 2rem; --fl-p: 2rem; padding: --fl-p()'])
})

test('a longhand after a fluid shorthand keeps its place without any help', async () => {
  const css = `@layer utilities { .p-4 { padding: 1rem } .pt-2 { padding-top: 0.5rem } .card { padding: 1rem; padding-top: 0 }
    @media (width >= 48rem) { .md\\:p-8 { padding: 2rem } } }`
  const out = await run(css)
  assert.deepEqual(inside(out, '.pt-2'), ['padding-top: 0.5rem'])
  assert.ok(out.indexOf('.p-4') < out.indexOf('.pt-2'))
  // within one rule too, the call comes before what overrides it
  assert.deepEqual(inside(out, '.card'), ['padding: 1rem; --fl-p: 1rem; padding: --fl-p(); padding-top: 0'])
})

test('splits a shorthand written over several lines', async () => {
  const css = `@layer utilities { .card { padding: 1rem\n2rem } @media (width >= 48rem) { .md\\:py-8 { padding-block: 2rem } } }`
  assert.deepEqual(now(await run(css), '.card'), ['--fl-py: 1rem'])
})

test('treats Tailwind 3 rounded-full as fixed', async () => {
  const css = `.rounded-sm { border-radius: 0.125rem } .w-4 { width: 1rem }
    @media (min-width: 768px) { .md\\:rounded-full { border-radius: 9999px } .md\\:w-8 { width: 2rem } }`
  assert.doesNotMatch(await run(css), /--fl-rounded/)
})

test('leaves a stylesheet it has already been through as it is', async () => {
  const css = `@layer utilities { .mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } } }`
  const once = (await postcss([autofluid()]).process(css, { from: undefined })).css
  assert.equal((await postcss([autofluid()]).process(once, { from: undefined })).css, once)
  assert.equal((await postcss([autofluid(), autofluid()]).process(css, { from: undefined })).css, once)
  // minified in between
  const tight = once.replace(/\s+/g, '')
  assert.equal((await postcss([autofluid()]).process(tight, { from: undefined })).css, tight)
})
