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
 * properties they read (`now`, `next`, `at`, and `cqNext`, `cqAt` for the
 * container axis), which axes they have a next size on (`vw`, `cq`), and
 * `ahead`, the breakpoints where a responsive root variable changes one of
 * their values, ascending, each with the property that holds the value there.
 */
function interpolator({ channels, minWidth, containerMinWidth, prefix, AtRule, decl }) {
  const define = (name, params, nodes) => ({ name, params, nodes })
  const functions = []
  const axes = new Set()

  const call = (axis, args) => {
    axes.add(axis)
    return `${axis === 'cq' ? '&-c' : '&'}(${args.join(', ')})`
  }

  for (const { name, now, next, at, cqNext, cqAt, vw, cq, ahead } of channels) {
    const current = `var(${now})`
    const container = (from) => call('cq', [current, from, `var(${cqNext})`, `var(${cqAt})`])
    const add = (suffix, floor, nodes) => functions.push(define(`&-${name}${suffix}`, `--start: ${floor}`, nodes))

    if (!vw) {
      add('', containerMinWidth, [decl('result', container('var(--start)'))])
      continue
    }

    // Values published ahead sit on the rule that owns them, so the function
    // has to tell the ones passed from the ones to come: one band for each.
    const locals = []
    let viewport
    if (ahead.length) {
      ahead.concat(null).forEach((_, i) => {
        const passed = ahead.slice(0, i).reverse()
        const coming = ahead.slice(i)
        const band = [
          decl('--next', chain([...coming.map((step) => step.token), next])),
          decl('--at', lookup(coming.map((step) => [step.token, step.raw]), `var(${at})`)),
          decl('--from', lookup(passed.map((step) => [step.token, step.raw]), 'var(--start)')),
        ]
        if (i === 0) locals.push(...band)
        else locals.push(new AtRule({ name: 'media', params: `(width >= ${ahead[i - 1].raw})`, nodes: band }))
      })
      viewport = call('vw', [current, 'var(--from)', 'var(--next)', 'var(--at)'])
    } else {
      viewport = call('vw', [current, 'var(--start)', `var(${next})`, `var(${at})`])
    }

    if (!cq) {
      add('', minWidth, [...locals, decl('result', viewport)])
      continue
    }

    // Both axes. A rule under a breakpoint follows the viewport and one under
    // a container query the container. A base value follows the viewport if
    // the element says anything there, else the container.
    const any = [at, ...ahead.map((step) => step.token)].map((token) => `style(${token})`).join(' or ')
    add('', minWidth, [...locals, decl('result', `if(${any}: ${viewport}; else: ${container(containerMinWidth)})`)])
    add('-vw', minWidth, [...locals.map((node) => node.clone()), decl('result', viewport)])
    add('-cq', containerMinWidth, [decl('result', container('var(--start)'))])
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
