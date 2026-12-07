/**
 * Minimal Cordis-shaped stand-in for offline verification of the plugin's
 * apply(): waterfall listeners, inject children, effects, service lookup,
 * agents, commands, skills, and the profile config editor.
 */

class Disposable {
  constructor() { this.fns = [] }
  add(fn) { if (typeof fn === 'function') this.fns.push(fn) }
  run() {
    for (const fn of this.fns.reverse()) {
      try { fn() } catch { /* already unwound */ }
    }
    this.fns = []
  }
}

export function createContext(options = {}) {
  const disposables = new Disposable()
  const listeners = new Map()
  const children = new Map()
  const services = new Map(Object.entries(options.services ?? {}))

  const ctx = {
    fiber: { entry: options.entry },
    logger: {
      info: (...a) => options.log?.('info', a),
      warn: (...a) => options.log?.('warn', a),
      debug: (...a) => options.log?.('debug', a),
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      const off = () => {
        const list = listeners.get(event) ?? []
        const at = list.indexOf(handler)
        if (at >= 0) list.splice(at, 1)
      }
      disposables.add(off)
      return off
    },
    inject(deps, callback) {
      const child = createContext({ ...options, services: Object.fromEntries(services) })
      children.set(deps.join(','), child)
      callback(child)
      return child
    },
    effect(factory) {
      const dispose = factory()
      disposables.add(dispose)
      return () => {
        try { dispose() } catch { /* already unwound */ }
      }
    },
    get(name) { return services.get(name) },
    async emit(event, payload) {
      for (const handler of [...(listeners.get(event) ?? [])]) await handler(payload)
    },
    async waterfall(event, args, next) {
      const handlers = [...(listeners.get(event) ?? [])]
      let index = -1
      const dispatch = async (i) => {
        if (i <= index) throw new Error('next() called twice')
        index = i
        const handler = handlers[i]
        if (handler === undefined) return next()
        return handler(...args, () => dispatch(i + 1))
      }
      return dispatch(0)
    },
    child(deps) { return children.get(deps.join(',')) },
    disposeAll() { disposables.run() },
  }

  return new Proxy(ctx, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) {
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      }
      if (services.has(prop)) return services.get(prop)
      return undefined
    },
  })
}

export function createAgents() {
  const list = []
  return {
    list: () => [...list],
    create(services) {
      const agentCtx = createContext({ services })
      const agent = { id: `agent-${list.length}`, ctx: agentCtx }
      list.push(agent)
      return agent
    },
    remove(agent) {
      const at = list.indexOf(agent)
      if (at >= 0) list.splice(at, 1)
    },
  }
}

export function createCommands() {
  const registry = new Map()
  return {
    registry,
    register(definition) {
      if (registry.has(definition.name)) throw new Error(`duplicate command ${definition.name}`)
      registry.set(definition.name, definition)
      return () => registry.delete(definition.name)
    },
    async run(name, rawInput, agent) {
      const definition = registry.get(name)
      if (definition === undefined) throw new Error(`unknown command ${name}`)
      return definition.handler({
        commandId: 'cmd',
        agent,
        rawInput,
        attachments: [],
        signal: new AbortController().signal,
      })
    },
  }
}

export function createSkills() {
  const registered = new Map()
  return {
    registered,
    register(skill) {
      if (registered.has(skill.name)) return () => {}
      registered.set(skill.name, skill)
      return () => registered.delete(skill.name)
    },
  }
}

/**
 * Stand-in for the profile config editor: validates the candidate against the
 * plugin schema, commits volatile fields into the live references, and records
 * the persisted raw config.
 */
export function createConfigEditor(entry, { schema } = {}) {
  const writes = []
  const WRITE = Symbol.for('cosmokit.volatile.write')
  return {
    writes,
    async edit(target, change) {
      if (target !== entry) throw new Error('unknown entry')
      const next = change(target.config ?? {})
      if (schema !== undefined) {
        const parsed = schema(next)
        for (const [key, value] of Object.entries(parsed)) {
          const live = target.liveConfig?.[key]
          if (live !== undefined && typeof live[WRITE] === 'function') {
            live[WRITE](value.get?.() ?? value)
          }
        }
      }
      writes.push(next)
      target.config = next
    },
  }
}
