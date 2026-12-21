export type EventName<Events extends object> = Extract<keyof Events, string>;

export type Immutable<Value> = Value extends readonly (infer Item)[]
  ? readonly Immutable<Item>[]
  : Value extends object
    ? { readonly [Key in keyof Value]: Immutable<Value[Key]> }
    : Value;

export type EventValidators<Events extends object> = {
  readonly [Name in EventName<Events>]: (payload: unknown) => payload is Immutable<Events[Name]>;
};

export interface DeliveryContext<Events extends object> {
  readonly eventName: EventName<Events>;
  readonly eventId: number;
  readonly rootEventId: number;
  /** Retains this event's ancestry, including after an await. */
  readonly publish: <Name extends EventName<Events>>(name: Name, payload: Events[Name]) => void;
}

export type EventListener<Events extends object, Name extends EventName<Events>> = (
  payload: Immutable<Events[Name]>,
  context: DeliveryContext<Events>,
) => void | Promise<void>;

export interface SubscriberFailure<Events extends object> {
  readonly eventName: EventName<Events>;
  readonly eventId: number;
  readonly error: unknown;
}

export interface EventBusLimits {
  /** Accepted publications across a root and all its synchronous/asynchronous descendants. */
  readonly maxEventsPerChain?: number;
  /** Accepted publications across one synchronous drain, even when causal roots differ. */
  readonly maxEventsPerDispatch?: number;
  /** Pending publications, excluding the event currently being delivered. */
  readonly maxQueuedEvents?: number;
  /** Payload root is depth zero. */
  readonly maxPayloadDepth?: number;
  readonly maxPayloadNodes?: number;
}

export interface EventBusOptions<Events extends object> {
  readonly validators: EventValidators<Events>;
  readonly onError?: (failure: SubscriberFailure<Events>) => void | Promise<void>;
  readonly limits?: EventBusLimits;
}

export interface EventBus<Events extends object> {
  publish<Name extends EventName<Events>>(name: Name, payload: Events[Name]): void;
  subscribe<Name extends EventName<Events>>(
    name: Name,
    listener: EventListener<Events, Name>,
    options?: { readonly signal?: AbortSignal },
  ): () => void;
  unsubscribe<Name extends EventName<Events>>(
    name: Name,
    listener: EventListener<Events, Name>,
  ): void;
}

export interface Registration<Events extends object, Name extends EventName<Events>> {
  readonly listener: EventListener<Events, Name>;
  readonly unsubscribe: () => void;
}
