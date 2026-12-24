const { CouponError, applyCoupon } = require('../src/utils/coupon');
const { SHIPPING_METHODS, calculateShipping } = require('../src/utils/shipping');

describe('Coupon module', () => {
  describe('FLOWER100', () => {
    it('小計滿 800 元折抵 100 元', () => {
      expect(applyCoupon('FLOWER100', 800)).toMatchObject({
        couponCode: 'FLOWER100',
        discount: 100,
        discountedSubtotal: 700
      });
    });

    it('小計 799 元未達門檻', () => {
      expect(() => applyCoupon('FLOWER100', 799)).toThrow(CouponError);
    });
  });

  describe('SPRING10', () => {
    it.each([
      [1, 0],
      [5, 1],
      [1000, 100],
      [1234, 123],
      [1235, 124],
      [3000, 300],
      [3500, 300]
    ])('小計 %i 元折抵 %i 元（四捨五入、上限 300）', (subtotal, expected) => {
      expect(applyCoupon('SPRING10', subtotal).discount).toBe(expected);
    });

    it('無門檻，小計 0 元也不會出錯', () => {
      expect(applyCoupon('SPRING10', 0)).toMatchObject({ discount: 0, discountedSubtotal: 0 });
    });
  });

  describe('無效的優惠碼', () => {
    it('SUMMER50 已失效', () => {
      expect(() => applyCoupon('SUMMER50', 1000)).toThrow('優惠碼已失效');
    });

    it.each(['NOT-A-COUPON', '', '   ', 'constructor', '__proto__', 'toString'])(
      '拒絕不存在的優惠碼 %j',
      code => {
        expect(() => applyCoupon(code, 1000)).toThrow(CouponError);
      }
    );

    it.each([123, null, undefined, ['FLOWER100'], { code: 'FLOWER100' }])(
      '拒絕非字串的優惠碼 %j',
      code => {
        expect(() => applyCoupon(code, 1000)).toThrow(CouponError);
      }
    );
  });

  describe('格式正規化', () => {
    it('不分大小寫並忽略前後空白，記錄為大寫', () => {
      expect(applyCoupon('  flower100 ', 800).couponCode).toBe('FLOWER100');
      expect(applyCoupon('Spring10', 1000).couponCode).toBe('SPRING10');
    });
  });

  describe('輸入驗證', () => {
    it.each([-1, NaN, Infinity, '800'])('拒絕不合法的小計 %j', subtotal => {
      expect(() => applyCoupon('SPRING10', subtotal)).toThrow(TypeError);
    });
  });

  describe('搭配運費', () => {
    const { HOME_DELIVERY } = SHIPPING_METHODS;

    it('免運門檻以折扣後小計判斷：1,550 元折後 1,450 元需收運費', () => {
      const { discountedSubtotal } = applyCoupon('FLOWER100', 1550);
      expect(calculateShipping({ subtotal: discountedSubtotal, method: HOME_DELIVERY }).shippingFee).toBe(120);
    });

    it('免運門檻以折扣後小計判斷：1,600 元折後剛好 1,500 元免基本運費', () => {
      const { discountedSubtotal } = applyCoupon('FLOWER100', 1600);
      expect(calculateShipping({ subtotal: discountedSubtotal, method: HOME_DELIVERY }).shippingFee).toBe(0);
    });
  });
});
