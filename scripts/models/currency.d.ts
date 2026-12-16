import type { ServiceFailure } from './services';

export type CurrencyCode = 'USD' | 'INR' | 'EUR' | 'GBP';
export type CurrencyPreferenceSource = 'visitor' | 'default' | 'fallback';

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

export interface FormattedPriceComparison {
  readonly current: string;
  readonly original: string;
  readonly savings: string;
  readonly percentage: string;
}

interface PricingIdentity {
  readonly targetCurrency: CurrencyCode | null;
  readonly revision: number;
}

export type PricingSnapshot = PricingIdentity & (
  | { readonly status: 'idle' | 'loading'; readonly quote: null; readonly error: null }
  | { readonly status: 'ready'; readonly targetCurrency: CurrencyCode; readonly quote: ExchangeRate; readonly error: null }
  | { readonly status: 'error'; readonly quote: null; readonly error: ServiceFailure }
);

export type ProductPricingSnapshot = PricingSnapshot & {
  readonly amounts: Readonly<Record<string, Money>>;
  readonly comparisons: Readonly<Record<string, PriceComparison>>;
};