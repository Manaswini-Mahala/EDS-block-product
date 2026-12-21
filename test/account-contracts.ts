import createAccountService from '../scripts/services/account-service.js';
import createAccountState from '../scripts/state/account-state.js';
import { createAccountController } from '../scripts/controllers/account-controller.js';
import type { AccountController, AccountService, AccountState, ProfilePatch, AddressInput } from '../scripts/models/account';

const service: AccountService = createAccountService();
const state: AccountState = createAccountState();
const controller: AccountController = createAccountController({ state, service });
// @ts-expect-error Email remains read-only.
const email: ProfilePatch = { email: 'not-authority' };
declare const input: AddressInput;
// @ts-expect-error Customer ownership is never part of address input.
const owner: AddressInput = { ...input, customerId: 'not-authority' };
// @ts-expect-error State holds no competing customer name.
state.getSnapshot().profile.data?.fullName;
// @ts-expect-error Nested snapshots are immutable.
controller.getSnapshot().addressesView?.push(input);
void [controller, email, owner];
