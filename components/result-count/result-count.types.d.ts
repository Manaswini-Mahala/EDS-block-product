export interface ResultCountPresentation {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly total: number;
  readonly range?: { readonly start: number; readonly end: number };
}
export interface ResultCountOptions {
  readonly document: Document;
  readonly loadingText?: string;
  readonly errorText?: string;
}
