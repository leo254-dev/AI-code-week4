// Coupon rules live here, like the Shipping module. A coupon only discounts the
// product subtotal; shipping is calculated afterwards from the discounted subtotal.

class CouponError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CouponError';
  }
}

const COUPON_RULES = Object.freeze({
  FLOWER100: Object.freeze({
    minSubtotal: 800,
    calculate: () => 100
  }),
  SPRING10: Object.freeze({
    minSubtotal: 0,
    maxDiscount: 300,
    // 10% off, rounded half up to a whole dollar using integer math
    calculate: subtotal => Math.floor((subtotal + 5) / 10)
  }),
  SUMMER50: Object.freeze({
    expired: true,
    calculate: () => 50
  })
});

function normalizeCouponCode(code) {
  return code.trim().toUpperCase();
}

/**
 * Validate a coupon against the product subtotal and return the discount.
 * Throws CouponError for unknown, expired or below-threshold coupons.
 */
function applyCoupon(code, subtotal) {
  if (typeof code !== 'string') {
    throw new CouponError('優惠碼格式不正確');
  }
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    throw new TypeError('subtotal 必須為非負有限數');
  }

  const couponCode = normalizeCouponCode(code);
  const rule = Object.prototype.hasOwnProperty.call(COUPON_RULES, couponCode)
    ? COUPON_RULES[couponCode]
    : null;

  if (!rule) {
    throw new CouponError('優惠碼無效');
  }
  if (rule.expired) {
    throw new CouponError('優惠碼已失效');
  }
  if (subtotal < rule.minSubtotal) {
    throw new CouponError(`商品小計需滿 ${rule.minSubtotal} 元才能使用此優惠碼`);
  }

  const raw = rule.calculate(subtotal);
  const capped = rule.maxDiscount === undefined ? raw : Math.min(raw, rule.maxDiscount);
  // A coupon can never push the subtotal below zero
  const discount = Math.min(capped, subtotal);

  return Object.freeze({
    couponCode,
    discount,
    discountedSubtotal: subtotal - discount
  });
}

module.exports = {
  CouponError,
  COUPON_RULES,
  normalizeCouponCode,
  applyCoupon
};
