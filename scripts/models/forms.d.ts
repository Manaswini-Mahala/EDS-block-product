export type FieldType = 'text' | 'email' | 'tel' | 'password' | 'date' | 'select' | 'checkbox' | 'radio';
export type FieldValue = string | boolean;
export type FormValues = Readonly<Record<string, FieldValue>>;
export type FormErrors = Readonly<Record<string, string>>;
export interface FormOption {
  readonly value: string;
  readonly label: string;
}
export type OptionSets = Readonly<Record<string, readonly FormOption[]>>;
export interface FormField {
  readonly id: string;
  readonly label: string;
  readonly type: FieldType;
  readonly required: boolean;
  readonly order: number;
  readonly span: number;
  readonly placeholder?: string;
  readonly defaultValue?: FieldValue;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly validator?: 'email' | 'digits';
  readonly validatorParams?: Readonly<Record<string, number>>;
  readonly requiredMessage?: string;
  readonly invalidMessage?: string;
  readonly help?: string;
  readonly optionsRef?: string;
  readonly autocomplete?: string;
  readonly visibleWhen?: Readonly<{ field: string; equals: FieldValue }>;
}
export interface FormSchema {
  readonly version: 1;
  readonly fields: readonly FormField[];
  readonly optionSets: OptionSets;
}
export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: FormErrors;
  readonly values: FormValues;
}
export interface FieldRuntime {
  readonly readOnly?: boolean;
  readonly options?: readonly FormOption[];
  readonly disabled?: boolean;
  readonly help?: string;
}
export type FormRuntime = Readonly<Record<string, FieldRuntime>>;
export interface FieldUpdate {
  readonly values?: FormValues;
  readonly errors?: FormErrors;
  readonly optionProviders?: OptionSets;
  readonly runtime?: FormRuntime;
}
export interface MountOptions extends FieldUpdate {
  readonly onChange: (id: string, value: FieldValue) => void;
  readonly errorSummary?: boolean;
  readonly passwordToggleLabels?: Readonly<{ show: string; hide: string }>;
}
export interface FieldMount {
  update(options: FieldUpdate): void;
  focusField(id: string): boolean;
  destroy(): void;
}
