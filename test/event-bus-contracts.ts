import createEventBus from '../scripts/events/event-bus.js';
import { APPLICATION_EVENTS, applicationEvents } from '../scripts/events/application-events.js';
import type { ApplicationEvents } from '../scripts/events/application-events.types';
import type { EventValidators } from '../scripts/events/event-bus.types';

type IndependentEvents = { 'notice.received': { lines: string[] } };
const validators: EventValidators<IndependentEvents> = {
  'notice.received': (value): value is { readonly lines: readonly string[] } => (
    typeof value === 'object' && value !== null && 'lines' in value
    && Array.isArray(value.lines) && value.lines.every((line) => typeof line === 'string')
  ),
};
const independent = createEventBus({ validators });
const stop = independent.subscribe('notice.received', (payload, context) => {
  const immutableLines: readonly string[] = payload.lines;
  const id: number = context.eventId;
  void [immutableLines, id];
});
independent.publish('notice.received', { lines: ['Independent of commerce'] });
stop();

const filterRequest: ApplicationEvents['discovery.filter.requested'] = {
  scopeId: 'section-1:default', action: 'open', triggerId: 'filter-1',
};
applicationEvents.publish(APPLICATION_EVENTS.FILTER_REQUESTED, filterRequest);
const stopCart = applicationEvents.subscribe(APPLICATION_EVENTS.CART_CHANGED, (payload) => {
  const source: 'local' | 'dummyjson' = payload.source;
  void source;
});
stopCart();
applicationEvents.publish(APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED, { revision: 1 });
applicationEvents.publish(APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED, { revision: 2 });
// @ts-expect-error Account events never contain personal information.
applicationEvents.publish(APPLICATION_EVENTS.ACCOUNT_PROFILE_CHANGED, { revision: 1, fullName: 'not-broadcast' });
// @ts-expect-error Account events contain revision metadata only.
applicationEvents.publish(APPLICATION_EVENTS.ACCOUNT_ADDRESSES_CHANGED, { revision: 1, customerId: 'not-broadcast' });
