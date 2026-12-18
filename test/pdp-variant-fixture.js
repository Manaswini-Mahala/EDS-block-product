/** Synthetic, disconnected combinations for native and browser PDP integration tests only. */
export default function pdpVariantFixture(id = 'P001', origin = undefined) {
  const asset = (path) => (origin ? new URL(path, origin).href : path);
  return {
    id,
    name: 'Synthetic configurable product',
    brand: 'Fixture',
    price: 10,
    originalPrice: 20,
    discountPercentage: 50,
    stock: 9,
    availability: true,
    description: 'Base product overview',
    image: asset('/icons/search.svg'),
    specifications: { material: 'Synthetic material' },
    variants: {
      groups: [
        {
          id: 'color',
          label: 'Color',
          options: [
            { id: 'red', label: 'Red', presentation: { kind: 'color', value: '#f00' } },
            { id: 'blue', label: 'Blue', presentation: { kind: 'image', src: asset('/icons/cart.svg') } },
            { id: 'black', label: 'Black', presentation: { kind: 'text' } },
          ],
        },
        {
          id: 'size',
          label: 'Size',
          options: [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large' }],
        },
      ],
      skus: [
        {
          id: 'red-small',
          sku: 'FIXTURE-R-S',
          selections: { color: 'red', size: 'small' },
          overrides: {
            stock: 3,
            description: 'Red configuration overview',
            highlights: ['Red feature'],
            specifications: { color: 'Red', size: 'Small', exclusive: 'Red only' },
          },
        },
        {
          id: 'blue-large',
          sku: 'FIXTURE-B-L',
          selections: { color: 'blue', size: 'large' },
          overrides: {
            price: 15,
            originalPrice: 30,
            stock: 2,
            description: 'Blue configuration overview',
            highlights: ['Blue feature'],
            specifications: { color: 'Blue', size: 'Large' },
            media: { images: [asset('/icons/cart.svg')] },
          },
        },
        {
          id: 'black-small',
          sku: 'FIXTURE-K-S',
          selections: { color: 'black', size: 'small' },
          overrides: { stock: 0 },
        },
      ],
      defaultSkuId: 'red-small',
      inventory: 'sku',
    },
  };
}
