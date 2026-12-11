// Adapt the public API once, before handing data to existing web components.
export function storefrontProduct(product) {
  return {
    ...product,
    category_name: product.category,
    original_price: product.originalPrice,
    created_at: product.createdAt,
    variants: product.variants.map(variant => ({ ...variant, variant_id: variant.variantId })),
    ...(product.images && { images: product.images.length ? product.images : [product.image].filter(Boolean) }),
    ...(product.aPlusContent !== undefined && { a_plus_content: product.aPlusContent }),
    ...(product.reviews && {
      reviews: product.reviews.map(review => ({
        ...review,
        approved: true,
        date: review.createdAt?.split('T')[0]
      }))
    })
  };
}

const storefrontCategories = categories =>
  categories.map(category => ({ ...category, sort_order: category.sortOrder }));

export function storefrontCatalog({ products, categories }) {
  return { products: products.map(storefrontProduct), categories: storefrontCategories(categories) };
}

export function storefrontPoints(points) {
  return points.map(point => ({ ...point, active: true }));
}
