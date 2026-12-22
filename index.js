/**
 * postcss-autofluid
 *
 * Runs after Tailwind. A responsive size needs two facts to scale: the size an
 * element has now, and the next one it is heading for. So every rule that sets
 * a fluid property says what it is now, next to the value it already has, and
 * hands the property to a shared CSS function:
 *
 *   .mt-6 {
 *     margin-top: calc(var(--spacing) * 6);
 *     --fl-mt: calc(var(--spacing) * 6);
 *     margin-top: --fl_x1y2z-mt();
 *   }
 *
 * and every rule under a breakpoint offers its value as the next size, on
 * screens that have not reached it yet:
 *
 *   @media (width < 48rem) {
 *     .md\:mt-8 { --fl-mt-next: calc(var(--spacing) * 8); --fl-mt-at: 48rem }
 *   }
 *
 * The browser's cascade puts the two together on each element. Without a next
 * size the value is what it was, which is exactly plain Tailwind behaviour. No
 * markup changes, no new syntax.
 *
 * Nothing the author or Tailwind wrote is changed or removed. The additions
 * sit inside the original rule, right after the declaration they follow, so
 * they win precisely where it does. A browser without custom functions drops
 * the second `margin-top` when it parses it and keeps the first. That only
 * holds while the call has no `var()` in it: a declaration with one is never
 * dropped, it fails later and takes the first value with it. Hence `--fl-mt`
 * on a line of its own and not as an argument.
 *
 * Runtime: Chromium 139+ and Safari 27.3+ (`@function`, `if()`, typed calc arithmetic).
 * The functions and the next sizes are wrapped in `@supports`.
 *
 *   lib/options.js       defaults, opt-in groups, validation
 *   lib/values.js        what a value is: length, ratio, angle or fixed
 *   lib/context.js       where a declaration sits: rule, at-rules, breakpoint
 *   lib/names.js         short names for properties
 *   lib/variables.js     root variables that change at a breakpoint
 *   lib/interpolator.js  the shared @function
 */

const { NAME, normalize } = require('./lib/options.js')
const {
  ZERO, NUMBER_PROPS, RATIO_PROPS, WEIGHT_PROPS, PERCENT, ANGLE_PROPS, ANGLE_UNITS,
  components, longhands, showing, resolve, interpolable, numeric, ratio,
} = require('./lib/values.js')
const { UTILITY, SWITCH, MIN_WIDTH, BASE, contextOf } = require('./lib/context.js')
const { namer } = require('./lib/names.js')
const { variablesOf } = require('./lib/variables.js')
const { interpolator } = require('./lib/interpolator.js')

function autofluid(options) {
  const { prefix, minWidth, containerMinWidth, fluidable, units, shorthands, layers } = normalize(options)

  // Custom properties and functions carry a short name for their property
  // (`mt`, `fs`, `max-w`; see lib/names.js). A channel is a property, or
  // `<prop>-num` for its unitless family: `--fl-lh`, `--fl-lh-num`.
  const name = namer(fluidable)
  const slug = (channel) =>
    channel.endsWith('-num') && !fluidable.has(channel) ? `${name(channel.slice(0, -4))}-num` : name(channel)
  const own = (channel, suffix = '') => `--${prefix}-${slug(channel)}${suffix}`
  // The size now; the next one and the width it is reached at, on each axis;
  // the size at one breakpoint, for the few that need a token of their own.
  const tokens = {
    now: (channel) => own(channel),
    next: (channel, axis) => own(channel, axis === 'cq' ? '-cq-next' : '-next'),
    at: (channel, axis) => own(channel, axis === 'cq' ? '-cq-at' : '-at'),
    ahead: (channel, key) => own(channel, `-${key}`),
  }
  // A root variable's value at a breakpoint: `--h1` is copied to `--fl--h1-48rem`.
  // The doubled dash keeps the copies clear of every token name.
  const copy = (variable, key) => `--${prefix}-${variable.slice(1)}-${key}`
  // The function `@supports` asks for. Nothing defines it, so it is also the
  // mark of a stylesheet that already has its appendix.
  const probe = `--${prefix}()`

  return {
    postcssPlugin: NAME,

    OnceExit(root, { AtRule, Rule, Declaration, result }) {
      // A stylesheet goes through once. Listed twice, or run by two
      // pipelines, the plugin would read its own additions as utilities.
      let done = false
      root.walkAtRules('supports', (at) => { done ||= at.params.includes(probe) })
      if (done) return

      // Which layers to read. The default is `@layer utilities`, where
      // Tailwind v4 puts every generated utility and every `@utility` block.
      // 'auto' reads that layer when the stylesheet has one and everything
      // otherwise, which is what unlayered Tailwind v3 output needs. Null
      // reads every rule.
      let scope = layers
      if (layers === 'auto') {
        let layered = false
        root.walkAtRules('layer', (at) => {
          if (at.nodes && at.params.trim() === 'utilities') layered = true
        })
        scope = layered ? new Set(['utilities']) : null
      }

      const inScope = (node) => {
        if (!scope) return true
        for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
          if (p.type === 'atrule' && p.name === 'layer' && scope.has(p.params.trim())) return true
        }
        return false
      }

      const variables = variablesOf(root, copy)
      const theme = variables.themeAt(BASE)

      // A rule's own custom properties are known for its declarations:
      // `space-y-*` multiplies by `--tw-space-y-reverse`, which the same rule
      // sets to 0 (`space-y-reverse` flips it to 1 at runtime, still a number).
      // `at` is the root theme they are read on top of.
      const scopes = new WeakMap()
      const varsOf = (rule, at = theme) => {
        if (!scopes.has(rule)) {
          const local = []
          rule.each((n) => {
            if (n.type === 'decl' && n.prop.startsWith('--')) local.push([n.prop, n.value.trim()])
          })
          scopes.set(rule, { local, known: new Map() })
        }
        const { local, known } = scopes.get(rule)
        if (!local.length) return at
        if (!known.has(at)) known.set(at, new Map([...at, ...local]))
        return known.get(at)
      }

      // Which token family a value joins: the property's own for lengths,
      // `<prop>-num` for unitless numbers where those are valid, none (fixed)
      // for everything else.
      const channelOf = (prop, value, vars) => {
        if (RATIO_PROPS.has(prop)) return numeric(value, vars) || interpolable(value, vars, PERCENT) ? prop : null
        if (ANGLE_PROPS.has(prop)) return interpolable(value, vars, ANGLE_UNITS) ? prop : null
        if (WEIGHT_PROPS.has(prop)) return numeric(value, vars) ? prop : null
        if (interpolable(value, vars, units)) return prop
        return NUMBER_PROPS.has(prop) && numeric(value, vars) ? `${prop}-num` : null
      }

      // A value that reads a responsive root variable says something at every
      // breakpoint the variable changes at, as if the utility held a variant
      // for each: `font-size: var(--h1)` has a step for its own width and one
      // `ahead` at each breakpoint above, each with the value as it reads
      // there, through the variable's copies (`text`). Only when the value is of one kind throughout: a variable
      // that is a length here and a keyword there is a switch, and steps as
      // it always did. Container values stay live too, since a container's
      // width says nothing about the viewport's.
      const stepsOf = (decl, scope, width) => {
        const widths = decl.channel && width.axis !== 'cq' ? variables.widthsOf(decl.value, width) : []
        const steps = widths.map((step) => ({ step, vars: varsOf(scope, variables.themeAt(step)), text: variables.at(decl.value, step) }))
        return steps.every((s) => channelOf(decl.prop, decl.value, s.vars) === decl.channel) ? steps : []
      }

      // Every rule with a fluid property, in document order. Tailwind's
      // optimizer merges neighbours with identical bodies into a list
      // (`.h1, .md\:h0 { … }`), and some of its selectors may be ones to
      // leave alone, or `sr-only`, whose values are all fixed.
      const found = []
      const rules = new Map()
      root.walkDecls((node) => {
        if (node.important) return
        const { prop, value } = node
        const split = components(prop, value.trim())
        if (!fluidable.has(prop) && !split?.some(([name]) => fluidable.has(name))) return
        const context = contextOf(node)
        if (!context || !inScope(node)) return

        let entry = rules.get(node.parent)
        if (!entry) {
          const utilities = context.rule.selectors.filter((selector) => UTILITY.test(selector))
          entry = {
            ...context,
            fluid: utilities.filter((selector) => !SWITCH.test(selector)),
            switches: utilities.filter((selector) => SWITCH.test(selector)),
            decls: [],
          }
          rules.set(node.parent, entry)
          if (utilities.length) found.push(entry)
        }

        const vars = varsOf(node.parent)
        // A list the interpolator cannot take is left as written.
        const parts = !split || split.some(([name]) => !fluidable.has(name))
          ? [[prop, value, null]]
          : split.map(([name, part]) => [name, part, channelOf(name, part, vars)])
        for (const [name, part, channel] of parts) {
          const decl = { node, prop: name, value: part, vars, channel }
          entry.decls.push({ ...decl, steps: stepsOf(decl, node.parent, context.width) })
        }
      })

      // With `shorthands`, one also speaks for its longhands: `p-4 md:px-8` has a size for
      // the inline padding at both ends, and so has `pt-2 md:p-8` for the top.
      // So it is read as if it held them too, but only those the build sets
      // somewhere (`written`), and as a size now only where one of them changes
      // further up (`changes`); elsewhere its own line is theirs.
      const written = new Set()
      const changes = new Map()
      for (const { width, decls } of found) {
        for (const { prop, steps } of decls) {
          written.add(prop)
          for (const step of [width, ...steps.map((s) => s.step)]) {
            if (step === BASE) continue
            const id = `${prop} ${step.axis}`
            changes.set(id, Math.max(changes.get(id) ?? 0, step.px))
          }
        }
      }
      if (shorthands) for (const entry of found) {
        const { width } = entry
        entry.decls = entry.decls.flatMap((one) => [one, ...longhands(one.prop).filter((prop) => written.has(prop)).flatMap((prop) => {
          const now = (width === BASE ? ['vw', 'cq'] : [width.axis]).some((axis) => (changes.get(`${prop} ${axis}`) ?? 0) > width.px)
          if (!now && width === BASE) return []
          const channel = one.channel === one.prop ? prop : null
          return [{ ...one, prop, channel, steps: now ? one.steps : one.steps.slice(0, 1), offers: !now, whole: one }]
        })])
      }

      // A channel with no responsive value anywhere in the build has nothing
      // to interpolate towards, and is left alone. `ahead` collects, by
      // channel, the breakpoints where a root variable changes one of its
      // values; `top` the widest breakpoint it speaks at on each axis.
      const channels = new Map()
      const top = new Map()
      const ahead = new Map()
      const reaches = (channel, { axis, px }) => {
        const id = `${channel} ${axis}`
        top.set(id, Math.max(top.get(id) ?? 0, px))
      }
      for (const { width, fluid, decls } of found) {
        if (!fluid.length) continue
        for (const { prop, channel, steps } of decls) {
          if (!channel) continue
          if (width !== BASE) {
            channels.set(channel, prop)
            reaches(channel, width)
          }
          for (const { step } of steps.slice(1)) {
            channels.set(channel, prop)
            reaches(channel, step)
            ahead.set(channel, (ahead.get(channel) ?? new Map()).set(step.key, step))
          }
        }
      }
      const channelsOf = new Map()
      for (const [channel, prop] of channels) channelsOf.set(prop, [...(channelsOf.get(prop) ?? []), channel])

      if (!channels.size) {
        // Nothing matched. If the stylesheet plainly carries responsive values
        // for fluid properties, its shape is one this walk does not read — say
        // so, rather than emitting nothing and looking like a browser-support
        // gap that @supports quietly handled.
        const unread = (scoped) => {
          let count = 0
          let first = null
          root.walkAtRules('media', (atRule) => {
            if (!MIN_WIDTH.test(atRule.params)) return
            atRule.walkDecls((node) => {
              if (!fluidable.has(node.prop) || (scoped && !inScope(node))) return
              const split = components(node.prop, node.value.trim())
              if (split?.some(([name, part]) => fluidable.has(name) && channelOf(name, part, varsOf(node.parent)))) {
                count++
                first ??= node
              }
            })
          })
          return { count, first }
        }
        const { count: responsive, first } = unread(true)
        // None of the named layers is in the stylesheet, yet it has responsive
        // values: almost always unlayered Tailwind v3 output under the default.
        let listed = false
        if (scope) root.walkAtRules('layer', (at) => { if (at.nodes && scope.has(at.params.trim())) listed = true })
        const outside = scope && !listed && !responsive ? unread(false) : { count: 0 }
        if (outside.count) {
          result.warn(
            `Found ${outside.count} responsive declaration(s) for fluid properties, but none inside ` +
              `@layer ${[...scope].join(', ')}, the only layer(s) this plugin reads, and the stylesheet ` +
              'has no such layer. Tailwind v3 output is unlayered: pass `layers: null` to read every rule.',
            { node: outside.first },
          )
        } else if (responsive) {
          result.warn(
            `Found ${responsive} responsive declaration(s) for fluid properties but could not read ` +
              'any of them, so nothing was made fluid. This usually means the stylesheet is shaped ' +
              'in a way this plugin does not understand yet.',
            { node: first },
          )
        }
        return
      }

      const decl = (prop, value, source) => new Declaration({ prop, value, source })
      const speaks = (channel, axis) => top.has(`${channel} ${axis}`)

      // How a value is published. A bare zero is a <number> inside `calc()`,
      // so it needs a unit, and one behind a variable is as bare as a written
      // one (`--spacing-none: 0`), where the variable is that everywhere: one
      // that is set again somewhere may be a length there, and stays live.
      const publish = ({ prop, value, channel }, vars, text) => {
        if (RATIO_PROPS.has(prop)) return ratio(value, vars, text)
        const zero = channel === prop && !WEIGHT_PROPS.has(prop) && (text || variables.constant(value)) && ZERO.test(resolve(value, vars) ?? '')
        return zero ? (ANGLE_PROPS.has(prop) ? '0deg' : '0px') : text ?? value
      }

      // ── The size now, inside the rule that sets it ────────────────────────
      // A rule needs the function only when there is something further up to
      // head for. The rest already say all there is to say.
      const used = new Set()
      const called = new Set()
      const published = new Set()
      const copied = new Set()
      const additions = []
      const takes = ({ width, fluid }, { channel, offers }) =>
        !offers && fluid.length > 0 && channels.has(channel) && (width === BASE || (top.get(`${channel} ${width.axis}`) ?? 0) > width.px)

      // Breakpoints normally come after everything narrower. Some do not:
      // `.container` sets its widths for every breakpoint before `max-w-4xl`,
      // `min-[900px]:` comes before `sm:`, and `dark:` after them all. The
      // later rule wins at those breakpoints too, so their value is no next
      // size for it, and it has to clear it. `made` lists every offer there
      // will be, with the first rule it loses to (`until`, by position), and
      // `outranks` what each rule has to clear.
      const made = new Map()
      const outranks = new Map()
      const offerOf = (node, channel) => made.get(node)?.get(channel)
      const byChannel = new Map()
      let position = 0
      for (const entry of found) {
        const { width, decls } = entry
        for (const one of decls) {
          if (!takes(entry, one)) continue
          position++
          for (const axis of width === BASE ? ['vw', 'cq'] : [width.axis]) {
            for (const offer of byChannel.get(`${one.channel} ${axis}`) ?? []) {
              if (offer.width.px <= width.px) continue
              offer.until = Math.min(offer.until, position)
              outranks.set(one, [...(outranks.get(one) ?? []), offer])
            }
          }
        }
        if (width === BASE) continue
        for (const { node, prop } of decls) {
          for (const channel of channelsOf.get(prop) ?? []) {
            const id = `${channel} ${width.axis}`
            const offer = { width, until: Infinity, alone: false }
            made.set(node, (made.get(node) ?? new Map()).set(channel, offer))
            byChannel.set(id, [...(byChannel.get(id) ?? []), offer])
          }
        }
      }
      // An offer that loses to a rule is written before it, and one that does
      // not after it. Where the first is the nearer of the two, that order
      // has the wrong one win on an element with both, so it gets a token for
      // its own breakpoint, and the function finds the nearest.
      const early = new Map()
      for (const [id, offers] of byChannel) {
        for (const offer of offers) {
          offer.alone = offers.some(({ width, until }) => width.px > offer.width.px && until > offer.until)
          if (offer.alone) early.set(id, (early.get(id) ?? new Map()).set(offer.width.key, offer.width))
        }
      }
      const own = (channel, axis) => new Map([...(axis === 'vw' ? ahead.get(channel) ?? [] : []), ...(early.get(`${channel} ${axis}`) ?? [])])

      for (const { width, fluid, decls, rule } of found) {
        // A shorthand that its longhands say all of needs no call of its own.
        const parts = new Map()
        for (const entry of decls) {
          if (!takes({ width, fluid }, entry)) continue
          const whole = entry.whole ?? entry
          parts.set(whole, [...(parts.get(whole) ?? []), entry.prop])
        }
        for (const [whole, props] of parts) parts.set(whole, showing(props))
        for (const entry of decls) {
          const { node, prop, value, vars, channel, steps } = entry
          if (!takes({ width, fluid }, entry)) continue
          const shows = parts.get(entry.whole ?? entry).has(prop)
          if (entry.whole && !shows) continue
          const viewport = width.axis !== 'cq'
          const { source } = node

          // A variable that is a bare zero, or a percentage, at one of its
          // breakpoints is written differently there than elsewhere.
          const texts = steps.map((s) => ({ step: s.step, text: publish(entry, s.vars, s.text) }))
          const live = texts.map(({ step, text }, i) => ({ step, text: text === steps[i].text ? value : text }))
          const now = live.length ? live[0].text : publish(entry, vars)
          // What a shorthand says for a longhand is what it says for itself.
          const whole = entry.whole && takes({ width, fluid }, entry.whole) ? entry.whole.channel : null
          const nodes = [decl(tokens.now(channel), whole ? `var(${tokens.now(whole)})` : now, source)]
          published.add(tokens.now(channel))

          // What this rule's own variables hold further up. Every other rule
          // that takes the property clears these, or an earlier one's would
          // outlive it: `p-xs sm:p-0` must stay 0 at md, though
          // `--spacing-xs` changes there.
          if (viewport) {
            for (const key of ahead.get(channel)?.keys() ?? []) {
              const own = texts.slice(1).find((t) => t.step.key === key)
              nodes.push(decl(tokens.ahead(channel, key), !own ? 'initial' : whole ? `var(${tokens.ahead(whole, key)})` : own.text, source))
              published.add(tokens.ahead(channel, key))
              if (own) copied.add(value)
            }
          }
          const beaten = (outranks.get(entry) ?? []).map((o) => (o.alone ? tokens.ahead(channel, o.width.key) : tokens.next(channel, o.width.axis)))
          for (const token of new Set(beaten)) {
            if (!nodes.some(({ prop }) => prop === token)) nodes.push(decl(token, 'initial', source))
          }

          const both = speaks(channel, 'vw') && speaks(channel, 'cq')
          const suffix = both && width !== BASE ? `-${width.axis}` : ''
          nodes.push(shows && { prop, channel, suffix, from: width.raw ?? '', source })
          used.add(channel)
          if (shows) called.add(channel)
          const swaps = whole ? [] : live.slice(1).filter(({ text }, i) => text !== live[i].text)
          additions.push({ rule, fluid, node, nodes, swaps, channel, source })
        }
      }
      if (!used.size) return

      // ── The next size, below the breakpoint that sets it ──────────────────
      // Widest breakpoint first, so the nearest one comes last and wins. A
      // fixed value at a breakpoint (`md:w-full`, `md:mt-auto`) is a wall: it
      // offers no next size and clears the ones further up, so the value below
      // it holds still. So does a value of the other kind (a ratio where
      // lengths interpolate, or the reverse).
      const offers = []
      for (const { width, conditions, fluid, switches, decls, rule } of found) {
        if (width === BASE) continue
        const { axis } = width
        const offer = (selectors, entry) => {
          if (!selectors.length) return
          for (const channel of channelsOf.get(entry.prop) ?? []) {
            if (!used.has(channel)) continue
            const { source } = entry.node
            const { alone, until } = offerOf(entry.node, channel)
            const whole = entry.whole?.channel && used.has(entry.whole.channel) ? entry.whole.channel : null
            const wholeAlone = whole && offerOf(entry.node, whole).alone
            const value = () => {
              if (whole && wholeAlone) return `var(${tokens.ahead(whole, width.key)})`
              if (whole && !alone) return `var(${tokens.next(whole, axis)})`
              const [step] = entry.steps
              if (step) copied.add(entry.value)
              return publish(entry, step?.vars ?? entry.vars, step?.text)
            }
            const nodes = []
            if (alone) {
              // A wall is a next size like the one now: the line is flat.
              nodes.push(decl(tokens.ahead(channel, width.key), channel === entry.channel ? value() : `var(${tokens.now(channel)})`, source))
            } else {
              const further = [...own(channel, axis).values()].filter((step) => step.px >= width.px)
              if (channel === entry.channel) {
                nodes.push(decl(tokens.next(channel, axis), value(), source))
                nodes.push(decl(tokens.at(channel, axis), whole && !wholeAlone ? `var(${tokens.at(whole, axis)})` : width.raw, source))
              } else {
                // With both axes in play, a wall still says that the viewport
                // is the one to follow.
                const both = axis === 'vw' && speaks(channel, 'cq')
                if (!both && !((top.get(`${channel} ${axis}`) ?? 0) >= width.px)) continue
                nodes.push(decl(tokens.next(channel, axis), 'initial', source))
                if (both) nodes.push(decl(tokens.at(channel, axis), width.raw, source))
              }
              for (const step of further) nodes.push(decl(tokens.ahead(channel, step.key), 'initial', source))
            }
            for (const { prop } of nodes) published.add(prop)
            offers.push({ width, conditions, selector: selectors.join(', '), nodes, source, rule, until })
          }
        }
        for (const entry of decls) {
          offer(fluid, entry)
          offer(switches, { ...entry, channel: null, steps: [] })
        }
      }
      offers.sort((a, b) => (a.width.axis === b.width.axis ? b.width.px - a.width.px : a.width.axis === 'vw' ? -1 : 1))

      // ── The functions ─────────────────────────────────────────────────────
      const { fn, nodes: functions } = interpolator({
        channels: [...called].map((channel) => ({
          name: slug(channel),
          now: tokens.now(channel),
          ...Object.fromEntries(['vw', 'cq'].filter((axis) => speaks(channel, axis)).map((axis) => [axis, {
            next: tokens.next(channel, axis),
            at: tokens.at(channel, axis),
            ahead: [...own(channel, axis).values()]
              .sort((a, b) => a.px - b.px)
              .map(({ key, raw }) => ({ raw, token: tokens.ahead(channel, key) })),
          }])),
        })),
        minWidth, containerMinWidth, prefix, AtRule, decl,
      })

      // Tokens must not inherit, or a parent's next size would leak into
      // every child that is fluid itself.
      const registrations = [...published].map(
        (name) =>
          new AtRule({
            name: 'property',
            params: name,
            nodes: [decl('syntax', '"*"'), decl('inherits', 'false')],
          }),
      )

      const supports = new AtRule({ name: 'supports', params: `(top: ${probe})`, nodes: [...functions, ...registrations] })

      // The next sizes keep every condition of their rule but the breakpoint,
      // and trade that for its opposite. Rules in a row under the same
      // at-rules share one group, and those with the same selector one rule.
      const isLayer = (atRule) => atRule.name === 'layer'
      const write = (container, { width, conditions, selector, nodes, source }, layers) => {
        const below = { name: width.axis === 'cq' ? 'container' : 'media', params: `(width < ${width.raw})` }
        let parent = container
        for (const { name, params } of [...layers, below, ...conditions.filter((c) => !isLayer(c))]) {
          const { last } = parent
          if (last?.type !== 'atrule' || last.name !== name || last.params !== params) parent.append(new AtRule({ name, params, nodes: [], source }))
          parent = parent.last
        }
        if (parent.last?.type === 'rule' && parent.last.selector === selector) parent.last.append(nodes)
        else parent.append(new Rule({ selector, nodes, source }))
      }
      // Those that lose to the same rule stay together, widest first like the
      // others, after the last rule that makes one of them.
      const kept = new Map()
      for (const offer of offers) {
        if (offer.until === Infinity) write(supports, offer, offer.conditions.filter(isLayer))
        else kept.set(offer.until, [...(kept.get(offer.until) ?? []), offer])
      }
      const order = new Map(found.map(({ rule }, i) => [rule, i]))
      for (const group of kept.values()) {
        const block = new AtRule({ name: 'supports', nodes: [] })
        for (const offer of group) write(block, offer, [])
        let anchor = group.reduce((a, b) => (order.get(b.rule) > order.get(a.rule) ? b : a)).rule
        while (anchor.parent.type !== 'root' && !isLayer(anchor.parent)) anchor = anchor.parent
        anchor.after(block.nodes)
      }

      // ── Writing the additions into the original rules ─────────────────────
      // A list that holds selectors to leave alone gets a copy, right after
      // it, with the others.
      const copies = new Map()
      const locate = ({ rule, fluid, node }) => {
        if (rule.selectors.length === fluid.length) return { rule, node }
        if (!copies.has(rule)) {
          const twin = rule.clone({ selector: fluid.join(', ') })
          const nodes = new Map()
          const originals = []
          rule.walkDecls((d) => { originals.push(d) })
          let i = 0
          twin.walkDecls((d) => { nodes.set(originals[i++], d) })
          copies.set(rule, { twin, nodes })
        }
        const { twin, nodes } = copies.get(rule)
        return { rule: twin, node: nodes.get(node) }
      }
      const placed = additions.map((addition) => ({ ...addition, ...locate(addition) }))
      for (const [rule, { twin }] of copies) rule.after(twin)
      const last = new Map()
      for (const { rule, node, nodes, swaps, channel, source } of placed) {
        const made = nodes.pop()
        if (made) {
          const { prop, suffix, from } = made
          const call = decl(prop, `${fn}-${slug(channel)}${suffix}(${from})`, source)
          // A custom property takes any value, so nothing drops this one for a
          // browser that cannot read it (`--tw-translate-x`).
          nodes.push(prop.startsWith('--') ? new AtRule({ name: 'supports', params: `(top: ${probe})`, nodes: [call], source }) : call)
        }
        // The parts of a split shorthand all follow their one declaration.
        const after = last.get(node) ?? node
        after.after(nodes)
        last.set(node, nodes.at(-1))
        for (const { step, text } of swaps) {
          const swap = new AtRule({
            name: 'media', params: `(width >= ${step.raw})`, source,
            nodes: [new Rule({ selector: rule.selector, source, nodes: [decl(tokens.now(channel), text, source)] })],
          })
          ;(last.get(rule) ?? rule).after(swap)
          last.set(rule, swap)
        }
      }

      // ── The copies of responsive root variables, where their originals sit ─
      // Same selectors, same wrappers, same order, minus the breakpoint: the
      // cascade then settles each copy the way it settles the variable at
      // that width (see lib/variables.js). Nothing reads a copy but the
      // tokens, so where these sit in the appendix does not matter, only
      // among themselves, and only those the published tokens read exist.
      for (const { node, chain, copies } of variables.copies(copied)) {
        let parent = supports
        for (const { type, selector, name, params, source } of chain) {
          const last = parent.last
          const same = last?.type === type && (type === 'rule' ? last.selector === selector : last.name === name && last.params === params)
          if (!same) parent.append(type === 'rule' ? new Rule({ selector, source, nodes: [] }) : new AtRule({ name, params, source, nodes: [] }))
          parent = parent.last
        }
        for (const [prop, value] of copies) {
          // Two declarations that differed only by breakpoint now share a
          // rule, where the later one wins outright.
          if (!node.important) parent.each((earlier) => { if (earlier.prop === prop && !earlier.important) earlier.remove() })
          parent.append(new Declaration({ prop, value: value ?? 'initial', important: node.important, source: node.source }))
        }
      }

      // Everything generated points at a real location, for source maps and
      // for bundlers that flag sourceless nodes (Vite does).
      const origin = found[0].rule.source
      supports.source = origin
      supports.walk((node) => { node.source ??= origin })

      root.append(supports)
    },
  }
}

autofluid.postcss = true

module.exports = autofluid
