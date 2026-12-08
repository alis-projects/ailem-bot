/**
 * Click.uz Payment Gateway Integration
 *
 * Click is a popular payment gateway in Uzbekistan
 * Supports payments via Uzcard, Humo, and Visa/Mastercard
 *
 * Official Documentation: https://docs.click.uz/
 */

import { loadFromLocalStorage } from '../utils/helpers';

// Get Click credentials from environment or localStorage
const getClickConfig = () => {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://www.ailem.uz';
  
  return {
    merchantId: process.env.NEXT_PUBLIC_CLICK_MERCHANT_ID || loadFromLocalStorage('clickMerchantId'),
    serviceId: process.env.NEXT_PUBLIC_CLICK_SERVICE_ID || loadFromLocalStorage('clickServiceId'),
    testMode: process.env.NEXT_PUBLIC_CLICK_TEST_MODE !== 'false', // Default to test mode
    returnUrl: appUrl,
  };
};

/**
 * Generate Click Payment Link
 * Creates a payment link that redirects to Click.uz checkout
 *
 * @param {Object} params - Payment parameters
 * @param {string} params.orderId - Unique order ID (merchant_trans_id)
 * @param {number} params.amount - Amount in UZS
 * @param {string} params.description - Payment description (optional)
 * @param {string} params.returnUrl - Custom return URL (optional)
 * @returns {string} Payment URL
 */
export const generateClickLink = ({ orderId, amount, description = '', returnUrl }) => {
  const config = getClickConfig();

  if (!config.merchantId || !config.serviceId) {
    throw new Error('Click Merchant ID or Service ID not configured');
  }

  // Click expects amount in UZS (not tiyin like Payme)
  const amountInUZS = Math.round(amount);

  // Use custom return URL or default to profile page
  const finalReturnUrl = returnUrl || `${config.returnUrl}/#/profile`;

  // Build payment URL parameters
  const params = new URLSearchParams({
    service_id: config.serviceId,
    merchant_id: config.merchantId,
    amount: amountInUZS,
    transaction_param: orderId, // Your order ID
    merchant_trans_id: orderId, // Same as transaction_param - used in webhook
    return_url: finalReturnUrl,
  });

  // Return full payment URL
  const baseUrl = config.testMode
    ? 'https://my.click.uz/services/pay'
    : 'https://my.click.uz/services/pay';

  return `${baseUrl}?${params.toString()}`;
};

/**
 * Format amount for display
 * Click uses UZS directly (not tiyin)
 */
export const formatClickAmount = (amountInUZS) => {
  return amountInUZS.toLocaleString('uz-UZ', {
    style: 'currency',
    currency: 'UZS',
  });
};

/**
 * Click Error Codes
 * Reference for webhook responses
 */
export const CLICK_ERROR_CODES = {
  SUCCESS: 0,
  SIGN_CHECK_FAILED: -1,
  INVALID_AMOUNT: -2,
  ACTION_NOT_FOUND: -3,
  ALREADY_PAID: -4,
  USER_NOT_FOUND: -5,
  TRANSACTION_NOT_FOUND: -6,
  BAD_REQUEST: -8,
  TRANSACTION_CANCELLED: -9,
};
