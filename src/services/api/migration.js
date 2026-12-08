import { supabase } from '../../lib/supabase';

// ============================================
// MIGRATION HELPERS
// ============================================

export const migrationAPI = {
  // Migrate products from localStorage to Supabase
  async migrateProducts(products) {
    // Transform products to match database schema
    const productsToInsert = products.map(product => ({
      name: product.name,
      description: product.description,
      price: product.price,
      original_price: product.originalPrice || null,
      category_name: product.category,
      image: product.image,
      images: product.images || [product.image],
      stock: product.stock,
      badge: product.badge || null,
      material: product.material || null,
      colors: product.colors || [],
      sizes: product.sizes || [],
      tags: product.tags || [],
      rating: product.rating || 0,
      review_count: product.reviewCount || 0
    }));

    const { data, error } = await supabase
      .from('products')
      .insert(productsToInsert)
      .select();

    if (error) throw error;
    return data;
  }
};
