'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { reviewsAPI } from '../services/api/reviews';
import { storefrontAPI } from '../services/storefront';
import { UserContext } from './UserContext';

export const CatalogContext = createContext();

export function StorefrontCatalogProvider({ children }) {
  const { user } = useContext(UserContext) || {};
  const userId = user?.isGuest ? null : user?.id;
  const [catalog, setCatalog] = useState({ products: [], categories: [], loading: true, error: null });
  const [ownReviews, setOwnReviews] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    storefrontAPI.getCatalog(controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setCatalog({ ...data, loading: false, error: null });
      })
      .catch(error => {
        if (!controller.signal.aborted) setCatalog(previous => ({ ...previous, loading: false, error: error.message }));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!userId) {
      setOwnReviews(null);
      return;
    }
    let cancelled = false;
    setOwnReviews({ userId, reviews: [] });
    reviewsAPI.getMine(userId).then(reviews => {
      if (!cancelled) {
        setOwnReviews(previous => {
          const current = previous?.userId === userId ? previous.reviews : [];
          const ids = new Set(current.map(review => review.id));
          return { userId, reviews: [...current, ...reviews.filter(review => !ids.has(review.id))] };
        });
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);

  const addReview = async (productId, review) => {
    const created = await reviewsAPI.submit({
      customerId: userId,
      productId,
      orderId: review.orderId || null,
      rating: review.rating,
      comment: review.comment,
      photoIds: review.photoIds || []
    });
    setOwnReviews(previous => previous && previous.userId === userId
      ? { userId, reviews: [created, ...previous.reviews.filter(item => item.id !== created.id)] }
      : previous);
    return created;
  };

  return (
    <CatalogContext.Provider value={{
      ...catalog,
      reviews: ownReviews && ownReviews.userId === userId ? ownReviews.reviews : [],
      addReview
    }}>
      {children}
    </CatalogContext.Provider>
  );
}
