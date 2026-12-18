import type { CurrencyCode } from './currency';

export type ProductSource = keyof typeof import('../config/product-sources.js').productSources;

export interface ProductReview {
  readonly rating: number;
  readonly comment: string;
  readonly author?: string;
  readonly date?: string;
  readonly demonstration?: boolean;
}

export interface ProductQuestion {
  readonly question: string;
  readonly answer?: string;
  readonly demonstration?: boolean;
}

export interface ProductSupportLink {
  readonly label: string;
  readonly url: string;
}

export interface ProductSpecificationHighlight {
  readonly key: string;
  readonly icon: 'cpu' | 'memory' | 'hard-drive' | 'monitor' | 'laptop'
    | 'battery' | 'shield-check' | 'information';
  readonly label: string;
  readonly value: string;
}

export interface ProductPdpFields {
  readonly subtitle?: string;
  readonly badge?: string;
  readonly highlights?: readonly string[];
  readonly images?: readonly string[];
  readonly media360?: { readonly frames: readonly string[] };
  readonly reviewCount?: number;
  readonly originalPrice?: number;
  readonly discountPercentage?: number;
  readonly specificationHighlightKeys?: readonly string[];
  readonly specificationHighlights?: readonly ProductSpecificationHighlight[];
  readonly delivery?: { readonly text: string };
  readonly warranty?: string;
  readonly returnPolicy?: string;
  readonly reviews?: readonly ProductReview[];
  readonly qAndA?: readonly ProductQuestion[];
  readonly support?: {
    readonly text?: string;
    readonly links?: readonly ProductSupportLink[];
  };
  readonly relatedProductIds?: readonly string[];
  readonly pdpContentProvenance?: {
    readonly kind: 'demonstration' | 'provider';
    readonly source?: string;
  };
}

export interface ProductVariantOverrides {
  readonly price?: number;
  readonly originalPrice?: number | null;
  readonly discountPercentage?: number | null;
  readonly subtitle?: string | null;
  readonly description?: string | null;
  readonly highlights?: readonly string[];
  readonly specifications?: Readonly<Record<string, string>>;
  readonly stock?: number;
  readonly availability?: boolean;
}

export interface ProductVariantOption {
  readonly id: string;
  readonly label: string;
  readonly sku: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly overrides: ProductVariantOverrides;
}

export interface ProductVariantGroup {
  readonly id: string;
  readonly label: string;
  readonly defaultVariantId: string;
  readonly provenance: 'demonstration';
  readonly options: readonly ProductVariantOption[];
}

export type ProductVariantPresentation =
  | { readonly kind: 'text' }
  | { readonly kind: 'color'; readonly value: string }
  | { readonly kind: 'image'; readonly src: string };

export interface ProductVariantChoice {
  readonly id: string;
  readonly label: string;
  readonly presentation?: ProductVariantPresentation;
  readonly attributes?: Readonly<Record<string, string>>;
}

export interface ProductVariantAxis {
  readonly id: string;
  readonly label: string;
  readonly options: readonly ProductVariantChoice[];
  readonly provenance?: 'demonstration' | 'provider';
}

export interface ProductVariantMedia {
  readonly image?: string;
  readonly images?: readonly string[];
  readonly media360?: { readonly frames: readonly string[] };
}

export interface ProductSkuOverrides extends ProductVariantOverrides {
  readonly media?: ProductVariantMedia;
}

export interface ProductSku {
  readonly id: string;
  readonly sku: string;
  readonly selections: Readonly<Record<string, string>>;
  readonly overrides: ProductSkuOverrides;
}

export interface ProductVariantDefinition {
  readonly groups: readonly ProductVariantAxis[];
  readonly skus: readonly ProductSku[];
  readonly defaultSkuId: string;
  readonly inventory: 'shared' | 'sku';
}

export type ProductVariantBase = Pick<Product,
  'price' | 'originalPrice' | 'discountPercentage' | 'subtitle' | 'description'
  | 'highlights' | 'specifications' | 'stock' | 'availability' | 'sku'
  | 'image' | 'images' | 'media360' | 'specificationHighlights'>;

/** Captured once before default resolution; effective products retain this same base. */
export interface NormalizedProductVariants extends ProductVariantDefinition {
  readonly base: ProductVariantBase;
  readonly legacy: boolean;
}

export interface ProductVariantOptionStatus {
  readonly id: string;
  readonly compatible: boolean;
  readonly available: boolean;
}

type NullablePdpFields = {
  readonly [Key in keyof ProductPdpFields]?: ProductPdpFields[Key] | null;
};

export type ProductEnrichment = Omit<ProductPdpFields, 'discountPercentage'> & {
  readonly specifications?: Readonly<Record<string, string>>;
  readonly variantGroups?: readonly ProductVariantGroup[];
  readonly variants?: ProductVariantDefinition;
};

export type ProductEnrichmentConfiguration = Readonly<Record<
  'local' | 'dummyjson', Readonly<Record<string, ProductEnrichment>>
>>;

export interface CatalogueProduct extends NullablePdpFields {
  readonly id: string;
  readonly name: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly description?: string | null;
  readonly image?: string | null;
  readonly price?: number | null;
  readonly rating?: number | null;
  readonly availability?: boolean | null;
  readonly stock?: number;
  readonly specifications?: Readonly<Record<string, string>> | null;
  readonly variantGroups?: readonly ProductVariantGroup[];
  readonly variants?: ProductVariantDefinition;
}

export interface Product extends ProductPdpFields {
  readonly id: string;
  readonly name: string;
  readonly sourceCurrency: CurrencyCode;
  readonly brand?: string;
  readonly category?: string;
  readonly description?: string;
  readonly image?: string;
  readonly sku?: string;
  readonly price?: number;
  readonly rating?: number;
  readonly stock?: number;
  readonly availability?: boolean;
  readonly specifications?: Readonly<Record<string, string>>;
  readonly variantGroups?: readonly ProductVariantGroup[];
  readonly variants?: NormalizedProductVariants;
}

export interface DummyJSONProduct {
  readonly id: number;
  readonly title: string;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly description?: string | null;
  readonly thumbnail?: string | null;
  readonly images?: readonly string[] | null;
  readonly price?: number | null;
  readonly rating?: number | null;
  readonly stock?: number | null;
  readonly discountPercentage?: number | null;
  readonly sku?: string | null;
  readonly warrantyInformation?: string | null;
  readonly shippingInformation?: string | null;
  readonly returnPolicy?: string | null;
  readonly minimumOrderQuantity?: number | null;
  readonly reviewCount?: number | null;
  readonly originalPrice?: number | null;
  readonly specificationHighlights?: readonly ProductSpecificationHighlight[] | null;
  readonly reviews?: readonly {
    readonly rating?: number | null;
    readonly comment?: string | null;
    readonly reviewerName?: string | null;
    readonly date?: string | null;
  }[] | null;
}

export interface DummyJSONResponse {
  readonly products: readonly DummyJSONProduct[];
  readonly total: number;
  readonly skip: number;
  readonly limit: number;
}