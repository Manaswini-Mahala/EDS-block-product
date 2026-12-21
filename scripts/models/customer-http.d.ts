export type CustomerHttpMethod = 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT';
export interface CustomerHttpConfiguration {
  readonly backendOrigin: string;
  readonly allowedOrigins: readonly string[];
  readonly timeoutMs: number;
  readonly maximumBytes: number;
}
export interface CustomerHttpOptions {
  readonly signal?: AbortSignal;
  readonly canDispatch?: () => boolean;
  readonly onDispatch?: () => boolean;
  readonly canUseResponse?: (customerId: string | null) => boolean;
  readonly ifMatch?: string;
  readonly maximumRequestBytes?: number;
  readonly maximumResponseBytes?: number;
  readonly requiresOwnerOnError?: (status: number, data: unknown) => boolean;
}
export interface CustomerHttpResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly data: unknown;
  readonly retryAfter: number;
  readonly dispatchedMutation: boolean;
  readonly etag?: string | null;
  readonly ownerCustomerId?: string | null;
}
export interface CustomerHttpService {
  request(path: string, method: CustomerHttpMethod, body: unknown,
    options?: CustomerHttpOptions, submissionId?: string): Promise<CustomerHttpResponse>;
  dispose(): void;
}
