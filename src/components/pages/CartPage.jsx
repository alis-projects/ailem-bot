import { useContext, useMemo, useCallback, useEffect, useState } from 'react';
import { Trash2, Plus, Minus, ShoppingBag } from 'lucide-react';
import { t } from "../../utils/translation-fallback";
import { useCart } from '../../hooks/useCart';
import { useProducts } from '../../hooks/useProducts';
import { formatPrice, getUnavailableCartItems } from '../../utils/helpers';
import ProductCard from '../product/ProductCard';
import { UserContext } from '../../context/UserContext';
import { CartContext } from '../../context/CartContext';
import { getTierGroupInfo } from '../../utils/volumePricing';
import { liveCartLine } from '../../utils/cartPricing';
import { AdminContext } from '../../context/AdminContext';
import { checkoutItems } from '../../services/api';
import { useCartQuote, CALCULATING_LABEL } from '../../hooks/useCartQuote';

// Server line statuses that keep the buyer from checking out (the server
// message says what to do: lower the quantity or remove the line)
const lineBlocks = (line) => Boolean(line) && line.status !== 'ok';

const CartPage = ({ onNavigate }) => {
  const { cartItems, updateQuantity, removeFromCart } = useCart();
  const { products } = useContext(AdminContext);
  const { toggleFavorite, isFavorite } = useContext(UserContext);
  const { addToCart } = useContext(CartContext);
  const { featuredProducts } = useProducts();

  const handleQuickAddToCart = useCallback((product) => {
    const hasVariants = (product.variants && product.variants.length > 0) ||
                       (product.colors && product.colors.length > 0) ||
                       (product.sizes && product.sizes.length > 0);
    if (hasVariants) {
      onNavigate('product', { productId: product.id });
    } else {
      addToCart(product, 1, null, null);
    }
  }, [onNavigate, addToCart]);

  // Every amount comes from the server (POST /api/cart/quote, read-only),
  // priced by the same rules as order creation. Goods only: account 'guest'
  // (no bonus, no delivery), so the answer does not depend on the session.
  // First request at once, a burst of +/- waits for quiet, only the answer to
  // the latest request counts; while it is pending the amounts show
  // «Hisoblanmoqda…» and checkout is disabled.
  const quoteRequest = cartItems.length === 0 ? null : { account: 'guest', items: checkoutItems(cartItems) };
  const { pending, quote, error: quoteError, retry: retryQuote } = useCartQuote(quoteRequest);
  // server line i = cartItems[i] (the request keeps the cart order)
  const serverLines = useMemo(() => {
    const map = new Map();
    if (quote?.lines) cartItems.forEach((item, i) => { if (quote.lines[i]) map.set(item.cartItemId, quote.lines[i]); });
    return map;
  }, [quote, cartItems]);

  // Is a line on sale? The SERVER decides once it has answered: its status is
  // kept per cart line (also while the next request is pending, so a line
  // does not jump between lists on every +/-). Before the first answer — or
  // for a line the server has not seen yet — the browser catalog is the guess
  // (it may be stale: a product shown again, or hidden meanwhile).
  const [serverStatus, setServerStatus] = useState(() => new Map());
  useEffect(() => {
    if (!quote?.lines) return;
    setServerStatus(new Map(cartItems.map((item, i) => [item.cartItemId, quote.lines[i]?.status])));
  }, [quote]); // eslint-disable-line react-hooks/exhaustive-deps -- cartItems of this answer
  const catalogUnavailable = useMemo(
    () => new Set(getUnavailableCartItems(cartItems, products).map(i => i.cartItemId)),
    [cartItems, products]
  );
  const isUnavailable = (item) => {
    const status = serverLines.get(item.cartItemId)?.status ?? serverStatus.get(item.cartItemId);
    return status !== undefined ? status === 'unavailable' : catalogUnavailable.has(item.cartItemId);
  };

  // Lines on sale, with picture, current variant name and stock limit from
  // the live catalog when it has the product (amounts come from the server).
  const visibleCartItems = cartItems.filter(item => !isUnavailable(item)).map(item => {
    const liveProduct = products.find(p => p.id === item.id);
    if (!liveProduct) return item;
    const line = liveCartLine(item, liveProduct);
    const liveVariant = line.liveVariant;
    return {
      ...line,
      liveStock: liveVariant ? (Number(liveVariant.stock) || 0) : (Number(liveProduct.stock) || 0),
      // show the variant's current name (it may have been renamed)
      selectedColor: liveVariant?.color || item.selectedColor,
      selectedSize: liveVariant?.size || item.selectedSize
    };
  });

  // Lines whose product was hidden or removed after being added: shown with
  // a remove button; checkout stays blocked until they are gone.
  const unavailableItems = cartItems.filter(isUnavailable);
  const lineProblems = quote?.lines ? quote.lines.filter(lineBlocks) : [];
  // checkout follows the server answer to the latest request only
  const canCheckout = !pending && !quoteError && Boolean(quote) && lineProblems.length === 0;
  const amount = (value) => (pending ? CALCULATING_LABEL : (quote && Number.isFinite(value)) ? formatPrice(value) : '—');
  const unavailableBlock = unavailableItems.length > 0 && (
    <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm">
      <p className="font-semibold mb-1">Sotuvda yo'q mahsulotlar</p>
      <p className="mb-3">Bu mahsulotlar endi sotilmaydi. Buyurtma berish uchun ularni savatdan olib tashlang.</p>
      <ul className="space-y-2">
        {unavailableItems.map(item => (
          <li key={item.cartItemId} className="flex justify-between items-center gap-3">
            <span>
              {item.name}
              {item.selectedColor && item.selectedSize ? ` (${item.selectedColor}, ${item.selectedSize})` : ''}
            </span>
            <button type="button" onClick={() => removeFromCart(item.cartItemId)} className="font-semibold underline whitespace-nowrap">
              Olib tashlash
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  // A failed quote is shown with a retry for ANY non-empty cart — also when
  // the browser catalog hides every line (it may be stale; the retry can
  // bring them back)
  const quoteErrorBlock = !pending && quoteError && (
    <div role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm">
      Summani hisoblab bo'lmadi: {quoteError.message}
      <button type="button" onClick={retryQuote} className="block mt-2 font-semibold underline">
        Qayta urinish
      </button>
    </div>
  );
  // the server has not confirmed the browser catalog's guess yet
  const unconfirmed = cartItems.length > 0 && (pending || Boolean(quoteError) || !quote);

  if (visibleCartItems.length === 0) {
    return (
      <div className="pb-20 lg:pb-8">
        {unavailableBlock && <div className="px-4 pt-4">{unavailableBlock}</div>}
        {quoteErrorBlock && <div className="px-4 pt-4">{quoteErrorBlock}</div>}
        {unconfirmed && !quoteErrorBlock && (
          <p className="px-4 pt-4 text-sm text-gray-500" data-cart-checking>{CALCULATING_LABEL}</p>
        )}
        {!unconfirmed && (
        <div className="flex flex-col items-center justify-center py-16 px-4">
          <ShoppingBag className="w-24 h-24 text-gray-300 mb-4" />
          <h2 className="text-2xl font-bold text-gray-700 mb-2">{t('cart.empty')}</h2>
          <p className="text-gray-500 mb-6 text-center">
            {t('cart.continueShopping')}
          </p>
          <button
            onClick={() => onNavigate('shop')}
            className="bg-accent text-white px-6 py-3 rounded-lg font-semibold hover:bg-red-700 transition-colors"
          >
            {t('home.shopNow')}
          </button>
        </div>
        )}

        {/* Best Sellers */}
        {featuredProducts.length > 0 && (
          <div className="px-4 pb-6">
            <h3 className="text-xl font-bold mb-4">{t('home.bestSellers')}</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {featuredProducts.slice(0, 4).map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onView={(id) => onNavigate('product', { productId: id })}
                  isFavorite={isFavorite(product.id)}
                  onToggleFavorite={toggleFavorite}
                  onQuickAddToCart={handleQuickAddToCart}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  const subtotal = quote?.subtotal;
  const checkoutLabel = pending ? CALCULATING_LABEL : t('cart.checkout');

  return (
    <div className="pb-40 lg:pb-8">
      <div className="px-4 py-4 lg:flex lg:gap-8 lg:items-start">
        {/* Cart Items */}
        <div className="space-y-4 mb-6 lg:flex-1 lg:mb-0">
          {unavailableBlock}
          {quoteErrorBlock}
          {visibleCartItems.map((item) => {
            const sl = serverLines.get(item.cartItemId);
            // retail unit price before bulk tiers, from the server line
            const retail = sl && sl.price !== undefined ? (sl.variantPrice ?? sl.basePrice) : null;
            // what the line was added at (the cart's own snapshot)
            const addedAt = Number(item.cartPrice ?? item.price);
            return (
            <div key={item.cartItemId} className="bg-white rounded-lg shadow-md p-4">
              {/* Clickable Product Area */}
              <div
                className="flex gap-4 cursor-pointer hover:bg-gray-50 rounded-lg p-2 -m-2 transition-colors"
                onClick={() => onNavigate('product', { productId: item.id })}
              >
                <div
                  className="w-20 aspect-[4/5] rounded-lg bg-cover bg-center bg-no-repeat flex-shrink-0"
                  style={{
                    backgroundImage: `url(${item.image})`,
                    WebkitTouchCallout: 'none',
                    WebkitUserSelect: 'none',
                    userSelect: 'none'
                  }}
                  role="img"
                  aria-label={item.name}
                  onContextMenu={(e) => e.preventDefault()}
                />
                <div className="flex-1">
                  <h3 className="font-semibold text-gray-800 mb-1">{item.name}</h3>
                  {item.selectedColor && (
                    <p className="text-sm text-gray-600">{t('product.colors')}: {item.selectedColor}</p>
                  )}
                  {item.selectedSize && (
                    <p className="text-sm text-gray-600">{t('product.sizes')}: {item.selectedSize}</p>
                  )}
                  <div className="mt-2">
                    <p className="text-lg font-bold text-primary" data-testid="line-unit-price">
                      {amount(retail)}
                    </p>
                    {!pending && Number.isFinite(retail) && Number.isFinite(addedAt) && addedAt !== retail && (
                      <p className="text-xs text-gray-500" role="note">
                        Narx o'zgardi: savatga {formatPrice(addedAt)} da qo'shilgan
                      </p>
                    )}
                    {item.volume_pricing && item.volume_pricing.length > 0 && (
                      <p className="text-xs text-green-600 font-medium">
                        💰 Hajm bo'yicha chegirma mavjud
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between mt-4">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => updateQuantity(item.cartItemId, item.quantity - 1)}
                    className="w-11 h-11 rounded-lg border-2 border-gray-300 flex items-center justify-center hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
                    disabled={item.quantity <= 1}
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="text-lg font-semibold w-8 text-center">
                    {item.quantity}
                  </span>
                  <button
                    onClick={() => updateQuantity(item.cartItemId, item.quantity + 1)}
                    className="w-11 h-11 rounded-lg border-2 border-gray-300 flex items-center justify-center hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
                    disabled={item.quantity >= (item.liveStock ?? (item.stock || 0))}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  onClick={() => removeFromCart(item.cartItemId)}
                  className="text-error hover:bg-red-50 p-2 rounded-lg transition-colors"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>

              {!pending && lineBlocks(sl) && (
                <div role="alert" className="mt-2 text-sm text-red-700 bg-red-50 rounded p-2" data-line-problem>
                  {sl.message || (sl.status === 'out_of_stock'
                    ? `Omborda faqat ${sl.available} dona qoldi. Miqdorni kamaytiring`
                    : "Mahsulot endi mavjud emas. Uni savatdan olib tashlang")}
                </div>
              )}

              {/* Stock limit indicator */}
              {(() => {
                // Live stock of this line's variant (by id), else the product's
                const currentStock = item.liveStock ?? (item.stock || 0);

                if (item.quantity >= currentStock) {
                  return (
                    <div className="mt-2 text-xs text-warning flex items-center gap-1">
                      <span>⚠️ Omborda {currentStock} dona mavjud</span>
                    </div>
                  );
                }
                return null;
              })()}

              <div className="mt-3 pt-3 border-t border-gray-200">
                {(() => {
                  // amounts: the server line (tier price by the combined
                  // quantity of all lines); the «add N more» hint is only a hint
                  const effectivePrice = sl && Number.isFinite(sl.price) ? sl.price : null;
                  const itemTotal = effectivePrice === null ? null
                    : Number.isFinite(sl.lineTotal) ? sl.lineTotal : effectivePrice * sl.quantity;
                  const hasDiscount = !pending && effectivePrice !== null && Number.isFinite(retail) && effectivePrice < retail;
                  const tierInfo = getTierGroupInfo(item, visibleCartItems);

                  return (
                    <>
                      {/* Show tier progress if item has volume pricing */}
                      {tierInfo && !tierInfo.qualifies && (
                        <div className="mb-2 bg-blue-50 border border-blue-200 rounded p-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-blue-700">
                              {tierInfo.threshold}+ chegirma uchun:
                            </span>
                            <span className="font-bold text-blue-800">
                              {tierInfo.combinedQty}/{tierInfo.threshold} dona
                            </span>
                          </div>
                          <div className="text-xs text-blue-600 mt-1">
                            Yana {tierInfo.remaining} dona qo'shing
                            {tierInfo.itemsInGroup > 1 && ` (${tierInfo.itemsInGroup} xil mahsulot birlashtirilgan)`}
                          </div>
                        </div>
                      )}
                      {hasDiscount && (
                        <div className="mb-2 bg-green-50 border border-green-200 rounded p-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-green-700">
                              Har biri ({item.quantity} dona):
                            </span>
                            <span className="font-bold text-green-800">
                              {formatPrice(effectivePrice)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs mt-1">
                            <span className="text-green-700">
                              Tejadingiz:
                            </span>
                            <span className="font-bold text-green-800">
                              {formatPrice((retail - effectivePrice) * sl.quantity)}
                            </span>
                          </div>
                          {tierInfo && tierInfo.itemsInGroup > 1 && (
                            <div className="text-xs text-green-600 mt-1">
                              {tierInfo.itemsInGroup} xil mahsulot birlashtirilgan ({tierInfo.combinedQty} dona jami)
                            </div>
                          )}
                        </div>
                      )}
                      <div className="flex justify-between items-center">
                        <span className="text-gray-600">{t('cart.subtotal')}:</span>
                        <div className="text-right">
                          <span className="text-lg font-bold" data-testid="line-total">
                            {amount(itemTotal)}
                          </span>
                          {hasDiscount && (
                            <div className="text-xs text-gray-500 line-through">
                              {formatPrice(retail * sl.quantity)}
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
            );
          })}
        </div>

        {/* Desktop Summary Sidebar */}
        <div className="hidden lg:block lg:w-80 lg:sticky lg:top-20 lg:flex-shrink-0">
          <div className="bg-white rounded-lg shadow-md p-6">
            <h3 className="text-lg font-semibold mb-4">{t('checkout.orderSummary')}</h3>
            <div className="flex justify-between items-center mb-6">
              <span className="text-gray-600">{t('cart.subtotal')}:</span>
              <span className="text-2xl font-bold text-primary" data-testid="cart-subtotal">
                {amount(subtotal)}
              </span>
            </div>
            <button
              onClick={() => onNavigate('checkout')}
              disabled={!canCheckout}
              className="w-full bg-accent text-white py-4 rounded-lg font-semibold hover:bg-red-700 transition-colors disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {checkoutLabel}
            </button>
          </div>
        </div>
      </div>

      {/* Fixed Bottom Section — mobile/tablet only */}
      <div className="fixed bottom-16 left-0 right-0 bg-white border-t border-gray-200 shadow-lg lg:hidden">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex justify-between items-center mb-4">
            <span className="text-lg font-semibold">{t('cart.subtotal')}:</span>
            <span className="text-2xl font-bold text-primary" data-testid="cart-subtotal">
              {amount(subtotal)}
            </span>
          </div>
          <button
            onClick={() => onNavigate('checkout')}
            disabled={!canCheckout}
            className="w-full bg-accent text-white py-4 rounded-lg font-semibold hover:bg-red-700 transition-colors disabled:bg-gray-300 disabled:cursor-not-allowed"
          >
            {checkoutLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CartPage;
