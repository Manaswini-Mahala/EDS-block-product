export type CurrencyCode = 'USD' | 'INR' | 'EUR' | 'GBP';

export interface Currency {
  readonly code: CurrencyCode;
  readonly fractionDigits: number;
}

export interface CurrencyDefinition extends Currency {
  readonly displayName: string;
  readonly symbol: string;
}

export interface ExchangeRate {
  readonly base: CurrencyCode;
  readonly target: CurrencyCode;
  readonly rate: number;
  readonly asOf: string;
  readonly provider: string;
  readonly fetchedAt: number;
  readonly expiresAt: number;
}

export interface Money {
  readonly currency: CurrencyCode;
  readonly minorUnits: number;
  readonly fractionDigits: number;
}

export interface PriceComparison {
  readonly current: Money;
  readonly original: Money;
  readonly savings: Money;
  readonly percentage: number;
}

export interface CartPricingInput {
  readonly status: string;
  readonly amounts: Readonly<Record<string, Money>>;
  readonly configurationAmounts?: Readonly<Record<string, Money>>;
}
export type OrderPricingInput = CartPricingInput & (
  | { readonly status: 'ready'; readonly quote: ExchangeRate }
  | { readonly status: 'idle' | 'loading' | 'error'; readonly quote: null }
);