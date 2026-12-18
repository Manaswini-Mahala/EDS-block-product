export type SwatchPresentation =
  | { readonly kind: 'text' }
  | { readonly kind: 'color'; readonly value: string }
  | { readonly kind: 'image'; readonly src: string };

export interface SwatchOption {
  readonly id: string;
  readonly label: string;
  readonly presentation?: SwatchPresentation;
}

export interface SwatchGroup {
  readonly id: string;
  readonly label: string;
  readonly options: readonly SwatchOption[];
}

export interface SwatchOptionState {
  readonly disabled?: boolean;
  readonly unavailable?: boolean;
}

export interface SwatchUpdate {
  readonly selectedOptionId?: string | null;
  readonly optionStates?: Readonly<Record<string, SwatchOptionState>>;
}

export interface SwatchOptions extends SwatchUpdate {
  readonly document: Document;
  readonly describedBy?: string;
  readonly onSelect: (groupId: string, optionId: string) => void;
}

export interface SwatchView {
  readonly element: HTMLFieldSetElement;
  update(view: SwatchUpdate): void;
  connect(): void;
  disconnect(): void;
}
