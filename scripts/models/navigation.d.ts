import type { AuthState } from './auth';
import type { CommerceStep } from './checkout';
import type { ProductSource } from './product';

export interface PageAccessPolicy {
  readonly kind: 'public' | 'protected' | 'invalid';
  readonly source: ProductSource | null;
  readonly step: CommerceStep | null;
}
export interface AccessDecision {
  readonly kind: 'public' | 'checking' | 'allowed' | 'signin-required' | 'unavailable' | 'invalid';
  readonly reason: 'authentication' | 'privacy' | 'configuration';
  readonly epoch: number;
}
export interface CheckoutAccess {
  prepare(customerId: string): boolean;
  suspend(): void;
  clear(): boolean;
}
export interface NavigationOptions {
  readonly state?: AuthState;
  readonly controller?: ReturnType<typeof import('../controllers/auth-controller').default>;
  readonly checkout?: CheckoutAccess;
  readonly now?: () => number;
  readonly navigate?: (destination: string, replace: boolean) => void;
}
