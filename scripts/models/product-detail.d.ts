import type { Product, ProductVariantAxis, ProductVariantOptionStatus } from './product';
import type { ProductDiscoveryState, ProductSource, ProductPricingSnapshot } from './product-discovery';
import type { ServiceFailure } from './services';

export type ProductRouteSelection =
  | { readonly status: 'selected'; readonly productId: string; readonly source: ProductSource;
      readonly skuId?: string }
  | { readonly status: 'missing'; readonly productId: null }
  | { readonly status: 'invalid'; readonly productId: null };

type SelectedRoute = Extract<ProductRouteSelection, { status: 'selected' }>;

export interface ProductDetailVariantState {
  readonly catalogueProduct: Product;
  readonly variantGroups: readonly ProductVariantAxis[];
  readonly variantSelections: Readonly<Record<string, string>>;
  readonly variantOptions: Readonly<Record<string, readonly ProductVariantOptionStatus[]>>;
  readonly variantStatus: 'none' | 'resolved' | 'incomplete' | 'nonexistent' | 'sold-out';
  readonly selectedSkuId: string | null;
  readonly selectionSummary: string;
  readonly defaultVariantSelected: boolean;
  readonly canPurchase: boolean;
}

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
    readonly status: 'loading' | 'not-found' | 'invalid-configuration';
    readonly route: SelectedRoute;
    readonly product: null;
    readonly error: null;
  }
  | (ProductDetailVariantState & {
    readonly status: 'ready';
    readonly route: SelectedRoute;
    readonly product: Product;
    readonly error: null;
  })
  | (ProductDetailVariantState & {
    readonly status: 'configuration-required';
    readonly route: SelectedRoute;
    readonly product: null;
    readonly error: null;
  })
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