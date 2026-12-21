/** @typedef {import('./event-bus.types').EventBusLimits} EventBusLimits */

const defaultLimits = Object.freeze({
  maxEventsPerChain: 100,
  maxEventsPerDispatch: 100,
  maxQueuedEvents: 100,
  maxPayloadDepth: 16,
  maxPayloadNodes: 1000,
});

/** @param {unknown} name @returns {name is string} */
function validName(name) {
  return typeof name === 'string' && name.length <= 128
    && /^[A-Za-z][A-Za-z0-9_.:-]*$/.test(name);
}

/** @param {EventBusLimits} limits */
function resolveLimits(limits) {
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)
    || Reflect.ownKeys(limits).some((key) => typeof key !== 'string'
      || !Object.hasOwn(defaultLimits, key)
      || Object.getOwnPropertyDescriptor(limits, key)?.enumerable !== true
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(limits, key) ?? {}, 'value'))) {
    throw new TypeError('Invalid Event Bus limits.');
  }
  const resolved = { ...defaultLimits, ...limits };
  if (Object.values(resolved).some((value) => !Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError('Event Bus limits must be positive safe integers.');
  }
  return Object.freeze(resolved);
}

/** @param {unknown} payload @param {Required<EventBusLimits>} limits */
function snapshotPayload(payload, limits) {
  let nodes = 0;
  /** @type {Set<object>} */
  const ancestors = new Set();
  /** @param {unknown} value @param {number} depth @returns {unknown} */
  function copy(value, depth) {
    nodes += 1;
    if (nodes > limits.maxPayloadNodes || depth > limits.maxPayloadDepth) {
      throw new RangeError('Event payload processing limit exceeded.');
    }
    if (value === null || value === undefined
      || typeof value === 'string' || typeof value === 'boolean'
      || (typeof value === 'number' && Number.isFinite(value))) return value;
    if (typeof value !== 'object') throw new TypeError('Event payload must contain plain data.');
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if ((!array && prototype !== Object.prototype && prototype !== null) || ancestors.has(value)) {
      throw new TypeError('Event payload must contain acyclic plain data.');
    }
    const keys = Reflect.ownKeys(value);
    if (array && keys.length !== value.length + 1) {
      throw new TypeError('Event payload arrays must be dense and contain no extra properties.');
    }
    if (keys.length > limits.maxPayloadNodes - nodes + Number(array)) {
      throw new RangeError('Event payload processing limit exceeded.');
    }
    ancestors.add(value);
    const result = array ? [] : {};
    keys.forEach((key) => {
      if (array && key === 'length') return;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== 'string' || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
        || (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))) {
        throw new TypeError('Event payload properties must be enumerable data properties.');
      }
      /** @type {unknown} */
      const child = descriptor.value;
      Object.defineProperty(result, key, {
        value: copy(child, depth + 1), enumerable: true, configurable: true, writable: true,
      });
    });
    ancestors.delete(value);
    return Object.freeze(result);
  }
  return copy(payload, 0);
}

/** @param {{ eventName: string, eventId: number }} failure */
function reportToConsole(failure) {
  // Payloads and arbitrary thrown values are deliberately excluded from default logging.
  console.error('Event Bus subscriber/reporting failure.', failure.eventName, failure.eventId);
}

/**
 * @template {object} Events
 * @param {import('./event-bus.types').EventBusOptions<Events>} options
 * @returns {import('./event-bus.types').EventBus<Events>}
 */
export default function createEventBus({
  validators, onError = reportToConsole, limits = {},
}) {
  if (!validators || typeof validators !== 'object' || Array.isArray(validators)
    || !Reflect.ownKeys(validators).length
    || Reflect.ownKeys(validators).some((name) => !validName(name)
      || Object.getOwnPropertyDescriptor(validators, name)?.enumerable !== true
      || typeof Object.getOwnPropertyDescriptor(validators, name)?.value !== 'function')) {
    throw new TypeError('Event Bus requires named payload validators.');
  }
  if (typeof onError !== 'function') throw new TypeError('Event Bus requires an error reporter.');
  const contracts = Object.freeze({ ...validators });
  const processingLimits = resolveLimits(limits);
  /** @typedef {import('./event-bus.types').EventName<Events>} Name */
  /** @typedef {{ accepted: number, rootEventId: number }} Chain */
  /** @typedef {{ eventName: Name, eventId: number,
   * ancestry: readonly Name[], chain: Chain }} Publication */
  /** @type {{ [Key in Name]?: Map<import('./event-bus.types').EventListener<Events, Key>,
   * import('./event-bus.types').Registration<Events, Key>> }} */
  const channels = {};
  /** @type {Array<() => void>} */
  const queue = [];
  /** @type {Publication | null} */
  let current = null;
  let draining = false;
  let dispatchAccepted = 0;
  let sequence = 0;

  /** @template {Name} Key @param {Key} name */
  function requireEvent(name) {
    if (!validName(name) || !Object.hasOwn(contracts, name)) {
      throw new TypeError('Unknown or invalid Event Bus event name.');
    }
    return contracts[name];
  }

  /** @template {Name} Key @param {Key} name
   * @returns {Map<import('./event-bus.types').EventListener<Events, Key>,
   * import('./event-bus.types').Registration<Events, Key>>} */
  function channelFor(name) {
    const existing = Object.hasOwn(channels, name) ? channels[name] : undefined;
    if (existing) return existing;
    /** @type {Map<import('./event-bus.types').EventListener<Events, Key>,
     * import('./event-bus.types').Registration<Events, Key>>} */
    const channel = new Map();
    channels[name] = channel;
    return channel;
  }

  /** @param {Publication} publication */
  function reporterFailed(publication) {
    try { reportToConsole(publication); } catch {
      // A broken diagnostic sink must not stop delivery or create another reporting loop.
    }
  }

  /** @param {unknown} error @param {Publication} publication */
  function report(error, publication) {
    try {
      Promise.resolve(onError(Object.freeze({
        eventName: publication.eventName, eventId: publication.eventId, error,
      }))).catch(() => reporterFailed(publication));
    } catch {
      reporterFailed(publication);
    }
  }

  function drain() {
    if (draining) return;
    draining = true;
    try {
      while (queue.length) queue.shift()?.();
    } finally {
      draining = false;
      dispatchAccepted = 0;
    }
  }

  /** @template {Name} Key @param {Key} name @param {Events[Key]} payload
   * @param {Publication | null} parent */
  function publishFrom(name, payload, parent) {
    const validate = requireEvent(name);
    if (parent?.ancestry.includes(name)) throw new RangeError('Event Bus causal cycle rejected.');
    const chain = parent?.chain ?? { accepted: 0, rootEventId: sequence + 1 };
    if (chain.accepted >= processingLimits.maxEventsPerChain) {
      throw new RangeError('Event Bus causal processing limit exceeded.');
    }
    if (queue.length >= processingLimits.maxQueuedEvents) {
      throw new RangeError('Event Bus queue limit exceeded.');
    }
    if (draining && dispatchAccepted >= processingLimits.maxEventsPerDispatch) {
      throw new RangeError('Event Bus dispatch processing limit exceeded.');
    }
    const immutable = snapshotPayload(payload, processingLimits);
    if (validate(immutable) !== true) throw new TypeError('Invalid Event Bus payload.');
    sequence += 1;
    chain.accepted += 1;
    dispatchAccepted += 1;
    const publication = {
      eventName: name,
      eventId: sequence,
      ancestry: Object.freeze([...(parent?.ancestry ?? []), name]),
      chain,
    };
    /** @type {import('./event-bus.types').EventBus<Events>['publish']} */
    const publishCausally = (childName, childPayload) => (
      publishFrom(childName, childPayload, publication)
    );
    const context = Object.freeze({
      eventName: name,
      eventId: publication.eventId,
      rootEventId: chain.rootEventId,
      publish: publishCausally,
    });
    queue.push(() => {
      const previous = current;
      current = publication;
      try {
        const channel = channelFor(name);
        [...channel.values()].forEach((registration) => {
          const { listener } = registration;
          if (channel.get(listener) !== registration) return;
          try {
            Promise.resolve(listener(immutable, context))
              .catch((error) => report(error, publication));
          } catch (error) {
            report(error, publication);
          }
        });
      } finally {
        current = previous;
      }
    });
    drain();
  }

  /** @template {Name} Key @param {Key} name
   * @param {import('./event-bus.types').EventListener<Events, Key>} listener
   * @param {{ readonly signal?: AbortSignal }} [options] */
  function subscribe(name, listener, { signal } = {}) {
    requireEvent(name);
    if (typeof listener !== 'function') throw new TypeError('Event listener must be a function.');
    if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
      || typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function')) {
      throw new TypeError('Invalid subscription AbortSignal.');
    }
    if (signal?.aborted) return () => {};
    const channel = channelFor(name);
    if (channel.has(listener)) throw new TypeError('Duplicate Event Bus subscription.');
    let active = true;
    const registration = {
      listener,
      unsubscribe() {
        if (!active) return;
        active = false;
        if (channel.get(listener) === registration) channel.delete(listener);
        signal?.removeEventListener('abort', registration.unsubscribe);
      },
    };
    channel.set(listener, registration);
    signal?.addEventListener('abort', registration.unsubscribe, { once: true });
    return registration.unsubscribe;
  }

  /** @type {import('./event-bus.types').EventBus<Events>} */
  const bus = {
    publish: (name, payload) => publishFrom(name, payload, current),
    subscribe,
    unsubscribe(name, listener) {
      requireEvent(name);
      if (typeof listener !== 'function') throw new TypeError('Event listener must be a function.');
      channelFor(name).get(listener)?.unsubscribe();
    },
  };
  return Object.freeze(bus);
}
