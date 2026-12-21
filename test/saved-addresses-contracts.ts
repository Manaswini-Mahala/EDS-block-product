import type { AddressInput, AddressPatch, SavedAddress } from '../scripts/models/account';
import type { FormSchema, FormValues } from '../scripts/models/forms';
import decorate, { readSavedAddressSettings } from '../blocks/saved-addresses/saved-addresses.js';
import {
  savedAddressInput, changedSavedAddressPatch, createSavedAddressSchema, validateSavedAddressForm,
} from '../scripts/forms/saved-addresses.js';

export function savedAddressContracts(
  block: HTMLElement, values: FormValues, baseline: SavedAddress, schema: FormSchema,
) {
  const input: AddressInput = savedAddressInput(values);
  const patch: AddressPatch | null = changedSavedAddressPatch(values, baseline);
  const editorSchema: FormSchema = createSavedAddressSchema(schema, 'Address label');
  const checked: { readonly valid: boolean; readonly errors: Readonly<Record<string, string>> }
    = validateSavedAddressForm(values, schema);
  const instance: { content: HTMLElement; destroy: () => void } | undefined = decorate(block);
  const settings: { labels: Record<string, string>; fields: string }
    = readSavedAddressSettings(block);
  return { input, patch, editorSchema, checked, instance, settings };
}
