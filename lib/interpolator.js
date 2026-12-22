/**
 * The shared `@function` that does the math, and the thin one per property
 * that feeds it. An element carries two facts about a property: the size it
 * has now, and the next one it is heading for. The function draws the
 * straight line between them:
 *
 *   @function --fl(--now, --from, --next, --at)
 *
 * `--from` is the width `--now` belongs to and `--at` the width `--next`
 * does. With no next size there is no line, and the value is what it is now.
 */

/** Nest `var()` fallbacks: [a, b, c] → var(a, var(b, var(c))) */
const chain = (names) => names.reduceRight((inner, name) => `var(${name}${inner && `, ${inner}`})`, '')

/** First-match lookup: if(style(--a): 1; style(--b): 2; else: tail) */
const lookup = (pairs, tail) =>
  pairs.length ? `if(${pairs.map(([name, value]) => `style(${name}): ${value}`).join('; ')}; else: ${tail})` : tail

/** The body of the shared function, on the viewport's width (`vw`) or a container's (`cqw`). */
const line = (unit) =>
  'if(style(--next): ' +
  `calc(var(--now) + (var(--next) - var(--now)) * clamp(0, (100${unit} - var(--from)) / (var(--at) - var(--from)), 1)); ` +
  'else: var(--now))'

const PARAMS = '--now, --from, --next, --at'

/**
 * The functions of one stylesheet, and the names to call them by.
 *
 * `channels` lists the token families in use: their `name`, the custom
 * property that holds the size `now`, and for each axis they have a next size
 * on (`vw`, `cq`) the properties that hold it (`next`, `at`) and `ahead`, the
 * breakpoints with a token of their own, ascending.
 */
function interpolator({ channels, minWidth, containerMinWidth, prefix, AtRule, decl }) {
  const define = (name, params, nodes) => ({ name, params, nodes })
  const functions = []
  const axes = new Set()

  const call = (axis, args) => {
    axes.add(axis)
    return `${axis === 'cq' ? '&-c' : '&'}(${args.join(', ')})`
  }

  // What a function needs to know of one axis: where the size now starts, the
  // next one and its width. Sizes with a token of their own (`ahead`) can lie
  // on either side of the current width, so there is one band for each.
  const bands = ({ axis, next, at, ahead }) => {
    if (!ahead.length) return { locals: [], args: ['var(--start)', `var(${next})`, `var(${at})`] }
    const own = axis === 'cq' ? '--c' : '--'
    const locals = ahead.concat(null).flatMap((_, i) => {
      const passed = ahead.slice(0, i).reverse()
      const coming = ahead.slice(i)
      const band = [
        decl(`${own}next`, chain([...coming.map((step) => step.token), next])),
        decl(`${own}at`, lookup(coming.map((step) => [step.token, step.raw]), `var(${at})`)),
        decl(`${own}from`, lookup(passed.map((step) => [step.token, step.raw]), 'var(--start)')),
      ]
      if (i === 0) return band
      return [new AtRule({ name: axis === 'cq' ? 'container' : 'media', params: `(width >= ${ahead[i - 1].raw})`, nodes: band })]
    })
    return { locals, args: ['from', 'next', 'at'].map((part) => `var(${own}${part})`) }
  }

  for (const { name, now, vw, cq } of channels) {
    const add = (suffix, floor, nodes) => functions.push(define(`&-${name}${suffix}`, `--start: ${floor}`, nodes))
    const one = (suffix, axis, side, floor) => {
      const { locals, args } = bands({ axis, ...side })
      add(suffix, floor, [...locals, decl('result', call(axis, [`var(${now})`, ...args]))])
    }
    if (!(vw && cq)) {
      one('', vw ? 'vw' : 'cq', vw || cq, vw ? minWidth : containerMinWidth)
      continue
    }

    // Both axes. A rule under a breakpoint follows the viewport and one under
    // a container query the container. A base value follows the viewport if
    // the element says anything there, else the container.
    const wide = bands({ axis: 'vw', ...vw })
    const inner = bands({ axis: 'cq', ...cq })
    const any = [vw.at, ...vw.ahead.map((step) => step.token)].map((token) => `style(${token})`).join(' or ')
    const floor = (args) => args.map((arg) => (arg === 'var(--start)' ? containerMinWidth : arg))
    for (const node of inner.locals) {
      const from = node.type === 'atrule' ? node.last : node
      if (from.prop === '--cfrom') from.value = from.value.replace('var(--start)', containerMinWidth)
    }
    add('', minWidth, [
      ...wide.locals, ...inner.locals,
      decl('result', `if(${any}: ${call('vw', [`var(${now})`, ...wide.args])}; else: ${call('cq', [`var(${now})`, ...floor(inner.args)])})`),
    ])
    one('-vw', 'vw', vw, minWidth)
    one('-cq', 'cq', cq, containerMinWidth)
  }

  if (axes.has('cq')) functions.unshift(define('&-c', PARAMS, [decl('result', line('cqw'))]))
  if (axes.has('vw')) functions.unshift(define('&', PARAMS, [decl('result', line('vw'))]))

  // Functions are global to the page, so all of them are named after
  // everything they say: the hash replaces the `&` in every name.
  const nodes = functions.map(({ name, params, nodes }) => new AtRule({ name: 'function', params: `${name}(${params})`, nodes }))
  const fn = `--${prefix}_${signature(nodes.join(''))}`
  for (const node of nodes) {
    node.params = node.params.replace('&', fn)
    node.each((child) => { if (child.prop === 'result') child.value = child.value.replace(/&/g, fn) })
  }
  return { fn, nodes }
}

/**
 * A short, stable name for the text of a stylesheet's functions. Custom
 * functions are global to the page, and each stylesheet builds its own from
 * the options and properties it happens to use, so two stylesheets on one
 * page would otherwise define `--fl()` twice and the last one would answer
 * for both. Same text, same name; different, different.
 */
function signature(text) {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36).padStart(7, '0').slice(-5)
}

module.exports = { interpolator, signature }
