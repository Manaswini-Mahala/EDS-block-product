import type { AccessDecision } from '../../scripts/models/navigation';

export interface AccessStatusOptions {
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}
export interface AccessStatusView {
  update(decision: AccessDecision): void;
  destroy(): void;
}
