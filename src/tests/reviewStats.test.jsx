// Rating / review count from approved reviews (Sharhlar audit item 10):
// product card, «Ommabop» and recommendations use the same numbers and follow moderation.
import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import ProductCard from '../components/product/ProductCard';
import { approvedReviewStats, withReviewStats, applyModeration, formatRating } from '../utils/reviewStats';
import { getBestSellerProducts, getSameCategoryProducts } from '../utils/recommendations';

const rv = (id, rating, approved = true) => ({ id, rating, approved, comment: 'x', userName: 'U' });
const A = { id: 'a', name: 'A', category: 'C', price: 1, stock: 1, rating: 0, reviewCount: 0, reviews: [] };
const B = { id: 'b', name: 'B', category: 'C', price: 1, stock: 1, rating: 0, reviewCount: 0, reviews: [rv('b1', 4), rv('b2', 5)] };
const Z = { id: 'z', name: 'Z', category: 'C', price: 1, stock: 1, rating: 0, reviewCount: 0, reviews: [rv('z1', 3)] };

describe('approvedReviewStats', () => {
  test('only approved reviews with a valid rating count', () => {
    expect(approvedReviewStats([rv(1, 5), rv(2, 4), rv(3, 1, false), { id: 4, rating: 9, approved: true }, { id: 5, approved: true }]))
      .toEqual({ rating: 4.5, count: 2 });
    expect(approvedReviewStats([])).toEqual({ rating: 0, count: 0 });
    expect(approvedReviewStats(undefined)).toEqual({ rating: 0, count: 0 });
  });
  test('stored products.rating / review_count are not used', () => {
    expect(withReviewStats({ id: 'x', rating: 4.9, reviewCount: 120, reviews: [] })).toMatchObject({ rating: 0, reviewCount: 0 });
    expect(withReviewStats({ id: 'x', rating: 0, reviewCount: 0, reviews: [rv(1, 2), rv(2, 3)] })).toMatchObject({ rating: 2.5, reviewCount: 2 });
  });
  test('formatRating', () => { expect(formatRating(4.25)).toBe('4.3'); expect(formatRating(0)).toBe('0.0'); });
});

describe('moderation in the admin panel', () => {
  const products = [withReviewStats(A), withReviewStats(B)];
  test('review waiting for moderation does not count', () => {
    const p = withReviewStats({ ...A, reviews: [rv('a1', 5, false)] });
    expect(p).toMatchObject({ rating: 0, reviewCount: 0 });
  });
  test('approve → counted at once', () => {
    const after = applyModeration(products, { id: 'a1', productId: 'a', rating: 5, comment: 'c', userName: 'U', approved: false }, 'approve');
    expect(after.find(p => p.id === 'a')).toMatchObject({ rating: 5, reviewCount: 1 });
    expect(after.find(p => p.id === 'b')).toBe(products[1]);
  });
  test('approve twice does not count twice', () => {
    let after = applyModeration(products, { id: 'a1', productId: 'a', rating: 5 }, 'approve');
    after = applyModeration(after, { id: 'a1', productId: 'a', rating: 5 }, 'approve');
    expect(after.find(p => p.id === 'a').reviewCount).toBe(1);
  });
  test('deleting the last approved review → 0 / 0', () => {
    let after = applyModeration(products, { id: 'a1', productId: 'a', rating: 5 }, 'approve');
    after = applyModeration(after, { id: 'a1', productId: 'a' }, 'delete');
    expect(after.find(p => p.id === 'a')).toMatchObject({ rating: 0, reviewCount: 0, reviews: [] });
  });
});

describe('«Ommabop» and recommendations follow the same numbers', () => {
  const list = [A, Z, B].map(withReviewStats);
  test('recommendations rank by approved-review rating / count', () => {
    expect(getBestSellerProducts(list, null, 3).map(p => p.id)).toEqual(['b', 'z', 'a']);
    expect(getSameCategoryProducts({ id: 'q', category: 'C' }, list, 3).map(p => p.id)).toEqual(['b', 'z', 'a']);
  });
});

// «Ommabop» sort in useProducts
import { act } from '@testing-library/react';
import { CatalogContext } from '../context/CatalogContext';
import { useProducts } from '../hooks/useProducts';

test('«Ommabop»: more approved reviews first, then higher average', async () => {
  const C = withReviewStats({ ...A, id: 'c', reviews: [rv('c1', 5)] }); // 1 review, 5.0
  let hook = null;
  const Probe = () => { hook = useProducts(); return null; };
  const value = { products: [withReviewStats(A), withReviewStats(Z), C, withReviewStats(B)], categories: [], loading: false };
  render(<CatalogContext.Provider value={value}><Probe /></CatalogContext.Provider>);
  await act(async () => { hook.setSortBy('popular'); });
  expect(hook.products.map(p => p.id)).toEqual(['b', 'c', 'z', 'a']);
});

test('featured products come from the current public catalog, with badges first', () => {
  const products = [
    { id: 'newest', stock: 1 },
    { id: 'hidden', stock: 1, visible: false, badge: 'BEST SELLER' },
    { id: 'sold-out', stock: 0, badge: 'BEST SELLER' },
    { id: 'featured', stock: 1, badge: 'BEST SELLER' },
  ];
  let featured;
  function Probe() { featured = useProducts().featuredProducts; return null; }
  const catalog = rows => <CatalogContext.Provider value={{ products: rows, categories: [], loading: false }}><Probe /></CatalogContext.Provider>;
  const view = render(catalog(products));
  expect(featured.map(product => product.id)).toEqual(['featured']);
  view.rerender(catalog(products.slice(0, -1)));
  expect(featured.map(product => product.id)).toEqual(['newest']);
});

test('product card shows the approved-review numbers, not the stored ones', () => {
  globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const { container } = render(<ProductCard product={{ ...withReviewStats(B), rating: 1, reviewCount: 99, image: '', variants: [], stock: 5 }} onView={() => {}} isFavorite={false} onToggleFavorite={() => {}} />);
  expect(container.textContent).toContain('4.5');
  expect(container.textContent).toContain('(2)');
  expect(container.textContent).not.toContain('99');
});

test('product card uses the public catalog aggregate without loading individual reviews', () => {
  globalThis.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const product = { id: 'public', name: 'Product', price: 1000, rating: 4.5, reviewCount: 2, stock: 5 };
  const { container } = render(<ProductCard product={product} onView={() => {}} isFavorite={false} onToggleFavorite={() => {}} />);
  expect(container.textContent).toContain('4.5');
  expect(container.textContent).toContain('(2)');
});
