import createReturnService from '../scripts/services/return-service.js';
import createReturnState from '../scripts/state/return-state.js';
import { createReturnController } from '../scripts/controllers/return-controller.js';
import { selectReturnNavigation } from '../scripts/selectors/return-selectors.js';
import type { ReturnService, ReturnState, ReturnController, ReturnInput, ReturnSnapshot } from '../scripts/models/returns';

const service: ReturnService = createReturnService();
const state: ReturnState = createReturnState();
declare const options: Parameters<typeof createReturnController>[0];
const controller: ReturnController = createReturnController(options);
declare const input: ReturnInput;
declare const snapshot: ReturnSnapshot;
// @ts-expect-error Return drafts cannot contain actual file contents.
const upload: ReturnInput = { ...input, attachments: [{ name: 'file', kind: 'image', simulated: true, contents: 'private' }] };
// @ts-expect-error Return snapshots are immutable.
snapshot.draft.items.push(input.items[0]);
// @ts-expect-error No customer-controlled status transition exists.
controller.transition('completed');
void [service, state, controller, upload, selectReturnNavigation(snapshot)];
