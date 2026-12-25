const { app, request, getAdminToken, registerUser } = require('./setup');

const ORDER_PAYLOAD = {
  recipientName: '測試收件人',
  recipientEmail: 'list@example.com',
  recipientAddress: '台北市測試路 1 號',
  shippingMethod: 'home_delivery',
  isRemoteArea: false,
  isExpress: false
};

describe('GET /api/orders（篩選與分頁）', () => {
  let productId;

  beforeAll(async () => {
    const adminToken = await getAdminToken();
    const res = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `訂單列表測試商品 ${Date.now()}`, price: 100, stock: 500 });
    productId = res.body.data.id;
  });

  async function createOrders(token, count) {
    const ids = [];
    for (let i = 0; i < count; i++) {
      await request(app)
        .post('/api/cart')
        .set('Authorization', `Bearer ${token}`)
        .send({ productId, quantity: 1 });
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send(ORDER_PAYLOAD);
      expect(res.status).toBe(201);
      ids.push(res.body.data.id);
    }
    return ids;
  }

  function list(token, query = '') {
    return request(app).get(`/api/orders${query}`).set('Authorization', `Bearer ${token}`);
  }

  it('沒有訂單時回傳空陣列與 totalPages 0', async () => {
    const { token } = await registerUser();

    const res = await list(token);

    expect(res.status).toBe(200);
    expect(res.body.data.orders).toEqual([]);
    expect(res.body.data.pagination).toEqual({ page: 1, limit: 10, total: 0, totalPages: 0 });
  });

  it('同一秒建立的訂單仍依建立順序由新到舊', async () => {
    const { token } = await registerUser();
    const ids = await createOrders(token, 4);

    const res = await list(token);

    expect(res.body.data.orders.map(order => order.id)).toEqual([...ids].reverse());
  });

  it('頁碼超出範圍時回傳空陣列，total 仍正確', async () => {
    const { token } = await registerUser();
    await createOrders(token, 2);

    const res = await list(token, '?page=5');

    expect(res.status).toBe(200);
    expect(res.body.data.orders).toEqual([]);
    expect(res.body.data.pagination).toEqual({ page: 5, limit: 10, total: 2, totalPages: 1 });
  });

  it('limit=50 維持 50，超過 50 以 50 計', async () => {
    const { token } = await registerUser();
    await createOrders(token, 1);

    for (const limit of [50, 51, 100000]) {
      const res = await list(token, `?limit=${limit}`);
      expect(res.status).toBe(200);
      expect(res.body.data.pagination.limit).toBe(50);
    }
  });

  it('篩選後再分頁：total 與 totalPages 以篩選結果計算', async () => {
    const { token } = await registerUser();
    await createOrders(token, 3);

    const res = await list(token, '?status=pending&limit=2&page=2');

    expect(res.status).toBe(200);
    expect(res.body.data.orders).toHaveLength(1);
    expect(res.body.data.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });

    const failed = await list(token, '?status=failed');
    expect(failed.body.data.orders).toEqual([]);
    expect(failed.body.data.pagination.total).toBe(0);
  });

  it('列表項目包含優惠碼與折扣欄位', async () => {
    const { token } = await registerUser();
    await createOrders(token, 1);

    const res = await list(token);

    expect(res.body.data.orders[0]).toHaveProperty('discount', 0);
    expect(res.body.data.orders[0]).toHaveProperty('coupon_code', null);
  });

  it.each([
    ['status 為空字串', '?status='],
    ['status 重複帶入', '?status=paid&status=pending'],
    ['status 大小寫不符', '?status=PAID'],
    ['page 為 0', '?page=0'],
    ['page 為小數', '?page=1.5'],
    ['page 為非數字', '?page=abc'],
    ['page 超出安全整數', '?page=99999999999999999999'],
    ['page 重複帶入', '?page=1&page=2'],
    ['limit 為 0', '?limit=0'],
    ['limit 為負數', '?limit=-1'],
    ['limit 夾雜文字', '?limit=5abc'],
    ['limit 為空字串', '?limit=']
  ])('%s 時回傳 400 VALIDATION_ERROR', async (_label, query) => {
    const { token } = await registerUser();

    const res = await list(token, query);

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error', 'VALIDATION_ERROR');
  });

  it('未登入回傳 401', async () => {
    const res = await request(app).get('/api/orders?page=1');

    expect(res.status).toBe(401);
  });
});
