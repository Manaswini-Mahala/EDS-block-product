import type { Product } from './product';
import type { ProductDiscoveryState, ProductSource } from './product-discovery';
import type { ProductPricingSnapshot } from './currency';
import type { ServiceFailure } from './services';

export type ProductRouteSelection =
  | { readonly status: 'selected'; readonly productId: string; readonly source: ProductSource }
  | { readonly status: 'missing'; readonly productId: null }
  | { readonly status: 'invalid'; readonly productId: null };

type SelectedRoute = Extract<ProductRouteSelection, { status: 'selected' }>;

export type ProductDetailSnapshot = {
  readonly appState: ProductDiscoveryState;
  readonly pricing: ProductPricingSnapshot;
  readonly variantRevision: number;
} & (
  | {
    readonly status: 'missing-id';
    readonly route: Extract<ProductRouteSelection, { status: 'missing' }>;
    readonly product: null;
    readonly error: null;
  }
  | {
    readonly status: 'invalid-id';
    readonly route: Extract<ProductRouteSelection, { status: 'invalid' }>;
    readonly product: null;
    readonly error: null;
  }
  | {
    readonly status: 'loading' | 'not-found';
    readonly route: SelectedRoute;
    readonly product: null;
    readonly error: null;
  }
  | {
    readonly status: 'ready';
    readonly route: SelectedRoute;
    readonly product: Product;
    readonly variantSelections: Readonly<Record<string, string>>;
    readonly defaultVariantSelected: boolean;
    readonly error: null;
  }
  | {
    readonly status: 'loading-error';
    readonly route: SelectedRoute;
    readonly product: null;
    readonly error: ServiceFailure;
  }
);

export interface ProductDetailContext {
  getSnapshot(): ProductDetailSnapshot;
  subscribe(listener: (snapshot: ProductDetailSnapshot) => void): () => void;
  retry(): Promise<ProductDetailSnapshot>;
  selectVariant(groupId: string, optionId: string): ProductDetailSnapshot;
}