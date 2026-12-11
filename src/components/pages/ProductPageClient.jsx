'use client';

import { useAppNavigate } from '../../hooks/useAppNavigate';
import ProductPage from './ProductPage';

export default function ProductPageClient({ product }) {
  const onNavigate = useAppNavigate();
  return <ProductPage product={product} onNavigate={onNavigate} />;
}
