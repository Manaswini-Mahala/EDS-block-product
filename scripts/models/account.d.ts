import type { AuthSessionResponse } from './auth';
import type { CustomerHttpOptions } from './customer-http';
import type { Fulfillment } from './customer-payment';

export type AccountProfile = AuthSessionResponse['customer'] & {
  readonly mobile: string | null;
  readonly dateOfBirth: string | null;
};
export type ProfileExtensions = Pick<AccountProfile, 'mobile' | 'dateOfBirth'>;
export interface ProfilePatch {
  readonly fullName?: string;
  readonly mobile?: string | null;
  readonly dateOfBirth?: string | null;
}
export interface AddressInput {
  readonly label: string;
  readonly deliveryAddress: Fulfillment['deliveryAddress'];
}
export interface AddressPatch {
  readonly label?: string;
  readonly deliveryAddress?: Fulfillment['deliveryAddress'];
}
export interface SavedAddress extends AddressInput {
  readonly addressId: string;
  readonly isDefault: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface AccountFailure {
  readonly code: string;
  readonly httpStatus: number;
  readonly uncertain: boolean;
  readonly retryAfter: number;
}
export interface AccountRequestOptions extends CustomerHttpOptions {
  /** Response comparison only; never transmitted as customer authority. */
  readonly customerId: string;
}
export interface AccountService {
  profile(options: AccountRequestOptions): Promise<AccountProfile>;
  updateProfile(input: ProfilePatch, options: AccountRequestOptions): Promise<AccountProfile>;
  addresses(options: AccountRequestOptions): Promise<readonly SavedAddress[]>;
  createAddress(input: AddressInput, options: AccountRequestOptions): Promise<SavedAddress>;
  updateAddress(addressId: string, input: AddressPatch, options: AccountRequestOptions): Promise<SavedAddress>;
  deleteAddress(addressId: string, options: AccountRequestOptions): Promise<void>;
  setDefault(addressId: string, options: AccountRequestOptions): Promise<SavedAddress>;
  dispose(): void;
}
export type AccountDomain = 'profile' | 'addresses';
export interface AccountOwner {
  readonly customerId: string;
  readonly authEpoch: number;
  readonly generation: number;
}
export interface AccountResource<T> {
  readonly data: T | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly stale: boolean;
  readonly failure: AccountFailure | null;
}
export interface MutationResult {
  readonly outcome: 'committed' | 'rejected' | 'uncertain';
  readonly refresh: 'not-needed' | 'pending' | 'succeeded' | 'failed' | 'retired';
  readonly failure: AccountFailure | null;
}
export interface AccountSnapshot {
  readonly revision: number;
  readonly owner: AccountOwner | null;
  readonly profile: AccountResource<ProfileExtensions>;
  readonly addresses: AccountResource<readonly SavedAddress[]>;
  readonly mutations: {
    readonly profile: MutationResult | null;
    readonly addresses: MutationResult | null;
  };
  readonly pending: { readonly profile: boolean; readonly addresses: boolean };
}
export interface AccountState {
  getSnapshot(): AccountSnapshot;
  subscribe(listener: (snapshot: AccountSnapshot) => void): () => void;
  setOwner(owner: AccountOwner | null): void;
  setLoading(domain: AccountDomain): void;
  setFailure(domain: AccountDomain, failure: AccountFailure): void;
  setProfile(profile: ProfileExtensions): void;
  setAddresses(addresses: readonly SavedAddress[]): void;
  setMutation(domain: AccountDomain, result: MutationResult | null, pending: boolean): void;
}
export interface AccountView extends AccountSnapshot {
  readonly profileView: AccountProfile | null;
  readonly addressesView: readonly SavedAddress[] | null;
}
export interface AccountController {
  getSnapshot(): AccountView;
  subscribe(listener: (snapshot: AccountView) => void): () => void;
  loadProfile(): Promise<AccountProfile>;
  loadAddresses(): Promise<readonly SavedAddress[]>;
  updateProfile(input: ProfilePatch): Promise<MutationResult>;
  createAddress(input: AddressInput): Promise<MutationResult>;
  updateAddress(addressId: string, input: AddressPatch): Promise<MutationResult>;
  deleteAddress(addressId: string): Promise<MutationResult>;
  setDefault(addressId: string): Promise<MutationResult>;
  suspend(): void;
  resume(): void;
  dispose(): void;
}
