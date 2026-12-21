import type { FormValues, FormErrors, FieldMount } from '../../scripts/models/forms';
export type AuthenticationMode = 'login' | 'register' | 'forgot-password' | 'reset-password';
export interface AuthenticationDisplay {
  readonly values: FormValues;
  readonly errors: FormErrors;
  readonly pending: boolean;
  readonly checking?: boolean;
  readonly disabled: boolean;
  readonly authenticated: boolean;
  readonly acknowledged: boolean;
  readonly message: string;
  readonly error: string;
  readonly retry: boolean;
  readonly successMessage: string;
  readonly resetAvailable: boolean;
}
export interface AuthenticationViewOptions {
  readonly mode: AuthenticationMode;
  readonly heading: string;
  readonly alternateUrl: string;
  readonly forgotUrl: string;
  readonly artwork?: HTMLPictureElement | HTMLImageElement;
  readonly onChange: (id: string, value: string | boolean) => void;
  readonly onBlur: (id: string) => void;
  readonly onSubmit: () => void;
  readonly onRetry: () => void;
  readonly onContinue: () => void;
  readonly onLogout: () => void;
}
export interface AuthenticationView {
  readonly content: HTMLElement;
  update(display: AuthenticationDisplay): void;
  focusField: FieldMount['focusField'];
  focusError(): void;
  focusSuccess(): void;
  clearSensitive(): void;
  destroy(): void;
}
