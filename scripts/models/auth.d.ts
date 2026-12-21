import type { CustomerHttpOptions } from './customer-http';

export type AuthStatus = 'unknown' | 'anonymous' | 'authenticated' | 'unavailable';
export type AuthOperation = 'restore' | 'register' | 'login' | 'rotate' | 'logout' | 'forgot' | 'reset';
export type AuthPhase = 'idle' | 'pending' | 'succeeded' | 'failed';
export type AuthReason = 'initial' | 'restored' | 'login' | 'rotation' | 'logout' | 'expired' | 'unavailable' | 'reset';

export interface AuthSessionResponse {
  readonly authenticated: true;
  readonly customer: {
    readonly customerId: string;
    readonly fullName: string;
    readonly email: string;
    readonly createdAt: number;
  };
  readonly session: {
    readonly rememberMe: boolean;
    readonly createdAt: number;
    readonly lastSeenAt: number;
    readonly idleExpiresAt: number;
    readonly absoluteExpiresAt: number;
  };
}

export interface AuthFailure {
  readonly code: string;
  readonly httpStatus: number;
  readonly uncertain: boolean;
  readonly retryAfter: number;
}

export interface AuthSnapshot {
  readonly status: AuthStatus;
  readonly customer: AuthSessionResponse['customer'] | null;
  readonly session: AuthSessionResponse['session'] | null;
  readonly revision: number;
  readonly reason: AuthReason;
  readonly operation: {
    readonly kind: AuthOperation | null;
    readonly phase: AuthPhase;
    readonly failure: AuthFailure | null;
  };
}

export interface AuthStateChanged {
  readonly revision: number;
  readonly status: AuthStatus;
  readonly reason: AuthReason;
}

export interface AuthOperationChanged {
  readonly revision: number;
  readonly operation: AuthOperation;
  readonly phase: Exclude<AuthPhase, 'idle'>;
}

export interface AuthCredentials {
  readonly email: string;
  readonly password: string;
  readonly rememberMe?: boolean;
}

export interface AuthRegistration {
  readonly fullName: string;
  readonly email: string;
  readonly password: string;
  readonly confirmPassword: string;
}

export interface AuthReset {
  readonly token: string;
  readonly newPassword: string;
  readonly confirmPassword: string;
}

export interface AuthRequestOptions extends CustomerHttpOptions {}

export interface AuthConfiguration {
  readonly backendOrigin: string;
  readonly allowedOrigins: readonly string[];
  readonly prefix: string;
  readonly timeoutMs: number;
  readonly maximumBytes: number;
  readonly restorationIntervalMs: number;
}

export interface AuthService {
  register(input: AuthRegistration, options?: AuthRequestOptions): Promise<{ readonly accepted: true }>;
  login(input: AuthCredentials, options?: AuthRequestOptions): Promise<AuthSessionResponse>;
  restoreSession(options?: AuthRequestOptions): Promise<AuthSessionResponse>;
  rotateSession(options?: AuthRequestOptions): Promise<AuthSessionResponse>;
  logout(options?: AuthRequestOptions): Promise<void>;
  requestPasswordReset(input: { readonly email: string }, options?: AuthRequestOptions): Promise<{ readonly accepted: true }>;
  resetPassword(input: AuthReset, options?: AuthRequestOptions): Promise<{ readonly reset: true }>;
  dispose(): void;
}

export interface AuthState {
  getSnapshot(): AuthSnapshot;
  getIdentityEpoch(): number;
  subscribe(listener: (snapshot: AuthSnapshot) => void): () => void;
  setIdentity(status: AuthStatus, reason: AuthReason, value?: AuthSessionResponse): AuthSnapshot;
  setOperation(kind: AuthOperation, phase: Exclude<AuthPhase, 'idle'>, failure?: AuthFailure): AuthSnapshot;
}
