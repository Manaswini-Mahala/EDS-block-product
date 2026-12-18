import type { ProductSource } from '../../scripts/models/product';

export type ProductCardPresentation = 'full' | 'summary' | 'recommendation';
export type ProductCardLayout = 'grid' | 'list';

export interface ProductCardOptions {
  readonly document: Document;
  readonly source: ProductSource;
  readonly presentation: ProductCardPresentation;
  readonly priceText: string;
  readonly rootTag?: 'li' | 'article';
  readonly headingTag?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  readonly layout?: ProductCardLayout;
  readonly imageLoading?: 'eager' | 'lazy';
  readonly onCompare?: (id: string, checkbox: HTMLInputElement) => void;
  readonly onAdd?: (id: string, button: HTMLButtonElement, link: HTMLAnchorElement | null) => void;
}

export interface ProductCardUpdate {
  readonly priceText?: string;
  readonly layout?: ProductCardLayout;
  readonly addDisabled?: boolean;
  readonly added?: boolean;
  readonly comparisonChecked?: boolean;
  readonly comparisonDisabled?: boolean;
}

export interface ProductCardView {
  readonly element: HTMLElement;
  readonly link: HTMLAnchorElement | null;
  update(view: ProductCardUpdate): void;
  connect(): void;
  disconnect(): void;
}
