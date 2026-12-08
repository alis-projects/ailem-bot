// Browser payment link for Payme checkout.

import { loadFromLocalStorage } from '../utils/helpers';

// Get Payme credentials from environment or localStorage
const getPaymeConfig = () => {
  return {
    merchantId: process.env.NEXT_PUBLIC_PAYME_MERCHANT_ID || loadFromLocalStorage('paymeMerchantId'),
    testMode: process.env.NEXT_PUBLIC_PAYME_TEST_MODE !== 'false', // Default to test mode
    returnUrl: process.env.NEXT_PUBLIC_APP_URL || window.location.origin,
  };
};

/**
 * Method 1: Generate Payme Payment Link
 * This is the simplest method - creates a payment link that redirects to Payme
 *
 * @param {Object} params - Payment parameters
 * @param {string} params.orderId - Unique order ID
 * @param {number} params.amount - Amount in UZS (in tiyin: 1 UZS = 100 tiyin)
 * @param {string} params.description - Payment description
 * @param {Object} params.account - Account details
 * @param {string} params.returnUrl - Optional return URL after payment (supports :transaction and :account.* placeholders)
 * @returns {string} Payment URL
 */
export const generatePaymeLink = ({ orderId, amount, description, account = {}, returnUrl = null }) => {
  const config = getPaymeConfig();

  if (!config.merchantId) {
    throw new Error('Payme Merchant ID not configured');
  }

  // Amount must be in tiyin (1 UZS = 100 tiyin)
  const amountInTiyin = Math.round(amount * 100);

  // Build payment parameters string (semicolon-separated)
  let paramsString = `m=${config.merchantId}`;
  paramsString += `;ac.order_id=${orderId}`;
  paramsString += `;a=${amountInTiyin}`;

  // Add return URL if provided (c = callback parameter)
  if (returnUrl) {
    paramsString += `;c=${encodeURIComponent(returnUrl)}`;
    // Add 2 second delay before redirect to show Payme success screen
    paramsString += `;ct=2000`;
  }

  // Add custom account parameters
  Object.entries(account).forEach(([key, value]) => {
    if (key !== 'order_id') { // order_id already added
      paramsString += `;ac.${key}=${value}`;
    }
  });

  // Base64 encode the entire params string
  const paramsBase64 = btoa(paramsString);

  // Return full payment URL with base64 params
  const baseUrl = config.testMode
    ? 'https://checkout.test.paycom.uz'
    : 'https://checkout.paycom.uz';

  return `${baseUrl}/${paramsBase64}`;
};

/**
 * Format amount for display
 * Converts tiyin to UZS
 */
export const formatPaymeAmount = (amountInTiyin) => {
  return (amountInTiyin / 100).toLocaleString('uz-UZ', {
    style: 'currency',
    currency: 'UZS',
  });
};
