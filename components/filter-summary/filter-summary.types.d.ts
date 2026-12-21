export interface FilterSummaryItem {
  readonly key: string;
  readonly label: string;
  readonly onRemove: () => void;
}
export interface FilterSummaryPresentation {
  readonly items: readonly FilterSummaryItem[];
  readonly disabled: boolean;
  readonly clearDisabled?: boolean;
  readonly tabIndex: number;
}
export interface FilterSummaryOptions {
  readonly document: Document;
  readonly onClear: () => void;
}
