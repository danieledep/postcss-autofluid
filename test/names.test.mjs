import { test } from 'node:test'
import assert from 'node:assert/strict'
import postcss from 'postcss'
import autofluid from '../index.js'
import names from '../lib/names.js'
import options from '../lib/options.js'

const { SHORT, namer } = names
const { DEFAULT_PROPERTIES, GROUPS } = options

const flat = (css) => css.replace(/\s+/g, ' ').replace(/;? \}/g, '; }')
const unhash = (css) => css.replace(/--([a-z][a-z0-9-]*?)_[0-9a-z]{5}\b/g, '--$1')
const run = async (css, opts) =>
  flat(unhash((await postcss([autofluid({ layers: null, ...opts })]).process(css, { from: undefined })).css))

const every = [...DEFAULT_PROPERTIES, ...Object.values(GROUPS).flatMap((group) => group.properties ?? [])]

test('every fluid property has a name of its own', () => {
  const name = namer(new Set(every))
  const seen = new Map()
  for (const prop of every) {
    const short = name(prop)
    assert.match(short, /^[a-z][a-z0-9-]*$/, prop)
    assert.ok(!seen.has(short) || seen.get(short) === prop, `${prop} and ${seen.get(short)} are both ${short}`)
    seen.set(short, prop)
  }
  // the unitless family of a property is `<name>-num`, which no property may be called
  for (const short of seen.keys()) assert.ok(!short.endsWith('-num'), short)
})

test('the table only names properties the plugin knows, and shortens each of them', () => {
  for (const [prop, short] of Object.entries(SHORT)) {
    assert.ok(every.includes(prop), `${prop} is not a default or opt-in property`)
    assert.ok(short.length < prop.replace(/^-+/, '').length, `${short} is not shorter than ${prop}`)
  }
})

test('names follow Tailwind, with CSS initials for type', () => {
  const name = namer(new Set(every))
  const expected = {
    'margin-top': 'mt', 'margin-inline': 'mx', 'margin-block-start': 'mbs', 'padding-inline-end': 'pe', padding: 'p',
    'scroll-margin-top': 'scroll-mt', 'scroll-padding-inline': 'scroll-px',
    inset: 'inset', top: 'top', 'inset-inline': 'inset-x', 'inset-block-end': 'inset-be',
    gap: 'gap', 'row-gap': 'gap-y', 'column-gap': 'gap-x',
    'font-size': 'fs', 'line-height': 'lh', 'letter-spacing': 'ls',
    width: 'w', 'min-width': 'min-w', 'max-width': 'max-w', height: 'h', 'min-height': 'min-h', 'max-height': 'max-h', 'flex-basis': 'basis',
    'border-radius': 'rounded', 'border-top-left-radius': 'rounded-tl', 'border-end-end-radius': 'rounded-ee',
    'border-width': 'border', 'border-inline-width': 'border-x', 'outline-width': 'outline', 'outline-offset': 'outline-offset',
    '--tw-translate-x': 'translate-x', '--tw-scale-y': 'scale-y', '--tw-rotate': 'tw-rotate', rotate: 'rotate', scale: 'scale', opacity: 'opacity',
  }
  for (const [prop, short] of Object.entries(expected)) assert.equal(name(prop), short, prop)
})

test('tokens, functions and registrations all carry the short name', async () => {
  const out = await run(`.mt-6 { margin-top: 1.5rem } .text-sm { font-size: 0.875rem; line-height: 1.4 } .leading-6 { line-height: 1.5rem }
    @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } .md\\:text-xl { font-size: 1.25rem; line-height: 1.6 } .md\\:leading-8 { line-height: 2rem } }`)
  assert.ok(out.includes('.mt-6 { margin-top: 1.5rem; --fl-mt: 1.5rem; margin-top: --fl-mt(); }'))
  assert.ok(out.includes('@function --fl-mt(--start: 20rem) { result: --fl(var(--fl-mt), var(--start), var(--fl-mt-next), var(--fl-mt-at)); }'))
  for (const token of ['mt', 'mt-next', 'mt-at']) assert.ok(out.includes(`@property --fl-${token} { syntax: "*"; inherits: false; }`), token)
  // a length and a number on one property: two families, `lh` and `lh-num`
  assert.ok(out.includes('.text-sm { font-size: 0.875rem; --fl-fs: 0.875rem; font-size: --fl-fs(); line-height: 1.4; --fl-lh-num: 1.4; line-height: --fl-lh-num(); }'))
  assert.ok(out.includes('.leading-6 { line-height: 1.5rem; --fl-lh: 1.5rem; line-height: --fl-lh(); }'))
  // the property itself is never renamed
  assert.doesNotMatch(out, /--fl-(margin-top|font-size|line-height)/)
})

test('a property outside the table keeps its own name', async () => {
  const out = await run(
    `.indent-4 { text-indent: 1rem } .mt-6 { margin-top: 1.5rem } @media (width >= 48rem) { .md\\:indent-8 { text-indent: 2rem } .md\\:mt-8 { margin-top: 2rem } }`,
    { properties: ['text-indent', 'margin-top'] },
  )
  assert.ok(out.includes('.indent-4 { text-indent: 1rem; --fl-text-indent: 1rem; text-indent: --fl-text-indent(); }'))
  assert.ok(out.includes('.mt-6 { margin-top: 1.5rem; --fl-mt: 1.5rem; margin-top: --fl-mt(); }'))
})

test('a short name gives way to a property that is really called that', async () => {
  // `--w` is `w` without its dashes, which is what `width` would be called
  const name = namer(new Set(['width', '--w', 'border', 'border-width']))
  assert.deepEqual(['width', '--w', 'border', 'border-width'].map(name), ['width', 'w', 'border', 'border-width'])

  const out = await run(
    `.w-4 { width: 1rem } .box { --w: 1rem } @media (width >= 48rem) { .md\\:w-8 { width: 2rem } .md\\:box { --w: 3rem } }`,
    { properties: ['width', '--w'] },
  )
  assert.ok(out.includes('.w-4 { width: 1rem; --fl-width: 1rem; width: --fl-width(); }'))
  assert.match(out, /\.box \{ --w: 1rem ?; --fl-w: 1rem; @supports \(top: --fl\(\)\) \{ --w: --fl-w\(\)/)
  assert.ok(out.includes('.md\\:w-8 { --fl-width-next: 2rem; --fl-width-at: 48rem; }'))
  assert.ok(out.includes('.md\\:box { --fl-w-next: 3rem; --fl-w-at: 48rem; }'))
})

test('a function reads only registered tokens, and only for properties some rule hands over', async () => {
  // padding is responsive but has no size below lg that could head for it; width has a wall at md
  const css = `.mt-6 { margin-top: 1.5rem } .w-4 { width: 1rem }
    @media (width >= 48rem) { .md\\:mt-8 { margin-top: 2rem } .md\\:w-auto { width: auto } }
    @media (width >= 64rem) { .lg\\:p-8 { padding: 2rem } .lg\\:w-96 { width: 24rem } }`
  const out = await run(css)
  assert.deepEqual([...out.matchAll(/@function --fl-([\w-]+)/g)].map((m) => m[1]), ['mt', 'w'])
  assert.doesNotMatch(out, /--fl-p/)
  const read = new Set([...out.matchAll(/var\((--fl-[\w-]+)/g)].map((m) => m[1]))
  const registered = new Set([...out.matchAll(/@property (--fl-[\w-]+)/g)].map((m) => m[1]))
  assert.deepEqual([...read].sort(), [...registered].sort())
})
