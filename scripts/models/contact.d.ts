import type { FormValues } from './forms';

export interface CheckoutDetails {
  readonly contact: FormValues;
  readonly deliveryAddress: FormValues;
}