import createLifecycle from '../scripts/controllers/commerce-lifecycle.js';
import createController from '../scripts/controllers/commerce-controller.js';
import createRecovery from '../scripts/services/commerce-recovery-service.js';
import createCoordination from '../scripts/services/commerce-coordination-service.js';
import type {
  CommerceController, CommerceRecoveryTicket, CommerceOperation, CommerceWriterLease,
} from '../scripts/models/commerce';

const controller: CommerceController = createController();
const flow = createLifecycle({ enabled: false, controller });
const startup: Promise<void> = flow.start();
const merge: Promise<CommerceOperation> = controller.mergeGuestCart('caller-owned-id');
const recovered: Promise<CommerceOperation | null> = controller.recoverPendingOperation();
const coordination = createCoordination();
const lease: Promise<CommerceWriterLease> = coordination.acquireGuest('local');
const registry = createRecovery({ coordination });
const ticket: CommerceRecoveryTicket = {
  customerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  source: 'local', operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  originalRevision: null, command: { kind: 'merge', input: { items: [] } },
  createdAt: 0, phase: 'prepared', confirmedOutcome: null,
  guest: { cartFingerprint: 'a'.repeat(64), cleanup: null },
};
registry.prepare(ticket, () => true);
// @ts-expect-error Recovery metadata cannot contain account snapshots.
const privateTicket: CommerceRecoveryTicket = { ...ticket, cart: [] };
// @ts-expect-error Persisted process-local authentication epochs are not a ticket contract.
const epochTicket: CommerceRecoveryTicket = { ...ticket, authEpoch: 1 };
// @ts-expect-error Source names remain restricted at the coordinator boundary.
coordination.acquireGuest('foreign');
// @ts-expect-error Automatic replay is not a lifecycle option.
createLifecycle({ replayMutations: true });
void [startup, merge, recovered, lease, privateTicket, epochTicket];
