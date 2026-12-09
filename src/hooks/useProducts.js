import { useContext, useState, useMemo, useEffect } from 'react';
import { CatalogContext } from '../context/CatalogContext';
import { loadFromLocalStorage, saveToLocalStorage } from '../utils/helpers';
import { isProductAvailable } from '../utils/variants';
import { t } from '../utils/translation-fallback';

export const useProducts = () => {
  const { products, categories, loading, error } = useContext(CatalogContext);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState(() => {
    return loadFromLocalStorage('selectedCategory', t('shop.all'));
  });
  const [selectedPriceRange, setSelectedPriceRange] = useState(t('shop.all'));
  const [selectedMaterial, setSelectedMaterial] = useState(t('shop.all'));
  const [selectedColor, setSelectedColor] = useState(t('shop.all'));
  const [selectedSize, setSelectedSize] = useState(t('shop.all'));
  const [sortBy, setSortBy] = useState('newest');

  // Save category to localStorage whenever it changes
  useEffect(() => {
    saveToLocalStorage('selectedCategory', selectedCategory);
  }, [selectedCategory]);

  // A persisted or URL-provided selection may name a category that was
  // renamed, deleted or hidden since. Once categories have loaded, fall back
  // to "All" instead of filtering the shop down to nothing.
  useEffect(() => {
    // Skip while loading or after a failed load (categories would be empty)
    if (loading || error || !Array.isArray(categories)) return;
    if (selectedCategory === t('shop.all')) return;
    const valid = categories.some(c => c.name === selectedCategory && c.visible !== false);
    if (!valid) setSelectedCategory(t('shop.all'));
  }, [loading, error, categories, selectedCategory]);

  const filteredProducts = useMemo(() => {
    let filtered = [...products];


    // Filter out hidden products (only show visible products to customers)
    filtered = filtered.filter(product => product.visible !== false);

    // Filter by category
    if (selectedCategory !== t('shop.all')) {
      filtered = filtered.filter(product => product.category === selectedCategory);
    }

    // Filter by price range
    if (selectedPriceRange !== t('shop.all')) {
      filtered = filtered.filter(product => {
        const price = product.price;
        switch (selectedPriceRange) {
          case 'under-50000':
            return price < 50000;
          case '50000-100000':
            return price >= 50000 && price < 100000;
          case '100000-200000':
            return price >= 100000 && price < 200000;
          case '200000-300000':
            return price >= 200000 && price < 300000;
          case 'over-300000':
            return price >= 300000;
          default:
            return true;
        }
      });
    }

    // Filter by material
    if (selectedMaterial !== t('shop.all')) {
      filtered = filtered.filter(product =>
        product.material && product.material.toLowerCase() === selectedMaterial.toLowerCase()
      );
    }

    // Filter by color
    if (selectedColor !== t('shop.all')) {
      filtered = filtered.filter(product =>
        product.colors && product.colors.includes(selectedColor)
      );
    }

    // Filter by size
    if (selectedSize !== t('shop.all')) {
      filtered = filtered.filter(product =>
        product.sizes && product.sizes.includes(selectedSize)
      );
    }

    // Filter by search query — name, category, tags, description
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(product =>
        (product.name && product.name.toLowerCase().includes(query)) ||
        (product.category && product.category.toLowerCase().includes(query)) ||
        (product.description && product.description.toLowerCase().includes(query)) ||
        (product.tags && product.tags.some(tag => tag.toLowerCase().includes(query)))
      );
    }

    // Sort products
    switch (sortBy) {
      case 'cheapest':
        filtered.sort((a, b) => a.price - b.price);
        break;
      case 'expensive':
        filtered.sort((a, b) => b.price - a.price);
        break;
      case 'popular':
        // «Ommabop»: approved reviews first, then their average rating
        filtered.sort((a, b) => ((b.reviewCount || 0) - (a.reviewCount || 0)) || ((b.rating || 0) - (a.rating || 0)));
        break;
      case 'newest':
      default:
        // Newest first (assuming higher IDs are newer)
        filtered.sort((a, b) => b.id - a.id);
        break;
    }

    // Always move out-of-stock products to the end while preserving sort order
    filtered.sort((a, b) => {
      const aIn = isProductAvailable(a);
      const bIn = isProductAvailable(b);

      // If both in stock or both out of stock, maintain current order
      if (aIn === bIn) {
        return 0;
      }

      // Move out-of-stock to end
      return aIn ? -1 : 1;
    });

    return filtered;
  }, [products, searchQuery, selectedCategory, selectedPriceRange, selectedMaterial, selectedColor, selectedSize, sortBy]);

  const getProductById = (id) => {
    // Handle both numeric IDs (legacy) and UUID strings (Supabase)
    return products.find(product => product.id === id || product.id === parseInt(id));
  };

  // Use the existing storefront ranking for everyone: in-stock items with
  // the merchandising badge, otherwise the newest in-stock catalog items.
  const featuredProducts = useMemo(() => {
    const available = products.filter(product => product.visible !== false && isProductAvailable(product));
    const badged = available.filter(product => product.badge === 'BEST SELLER');
    return (badged.length ? badged : available).slice(0, 6);
  }, [products]);

  const getFeaturedProducts = () => featuredProducts;

  return {
    products: filteredProducts,
    allProducts: products,
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
    selectedPriceRange,
    setSelectedPriceRange,
    selectedMaterial,
    setSelectedMaterial,
    selectedColor,
    setSelectedColor,
    selectedSize,
    setSelectedSize,
    sortBy,
    setSortBy,
    getProductById,
    getFeaturedProducts,
    featuredProducts
  };
};
