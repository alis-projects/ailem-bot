export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

export function inventoryPositions(product) {
  if (!Array.isArray(product.variants) || product.variants.length === 0) {
    return [{ id: product.id, name: product.name, stock: Number(product.stock) || 0 }];
  }
  return product.variants.map((variant, index) => ({
    id: `${product.id}:${variant.variantId || index}`,
    name: [product.name, variant.color, variant.size].filter(Boolean).join(' / '),
    stock: Number(variant.stock) || 0
  }));
}

export function inventoryStatus(products, threshold) {
  const positions = products.flatMap(inventoryPositions);
  return {
    lowStock: positions.filter(({ stock }) => stock > 0 && stock <= threshold),
    outOfStock: positions.filter(({ stock }) => stock <= 0)
  };
}
