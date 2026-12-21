import type { ProductSource } from '../../scripts/models/product';

export type ProductCardPresentation = 'full' | 'summary' | 'recommendation' | 'wishlist';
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
  readonly onRemove?: (id: string, button: HTMLButtonElement) => void;
  readonly onWishlist?: (id: string, button: HTMLButtonElement) => void;
  readonly addLabel?: string;
  readonly removeLabel?: string;
}

export interface ProductCardUpdate {
  readonly priceText?: string;
  readonly layout?: ProductCardLayout;
  readonly addDisabled?: boolean;
  readonly addBusy?: boolean;
  readonly added?: boolean;
  readonly comparisonChecked?: boolean;
  readonly comparisonDisabled?: boolean;
  readonly removeDisabled?: boolean;
  readonly removeBusy?: boolean;
  readonly wishlistSelected?: boolean;
  readonly wishlistDisabled?: boolean;
  readonly wishlistBusy?: boolean;
}

export interface ProductCardView {
  readonly element: HTMLElement;
  readonly link: HTMLAnchorElement | null;
  update(view: ProductCardUpdate): void;
  connect(): void;
  disconnect(): void;
}
