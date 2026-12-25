const { createApp, ref, onMounted } = Vue;

createApp({
  setup() {
    if (!Auth.requireAuth()) return {};

    const orders = ref([]);
    const loading = ref(true);
    const page = ref(1);
    const totalPages = ref(1);

    const statusMap = {
      pending: { label: '待付款', cls: 'bg-apricot/20 text-apricot' },
      paid: { label: '已付款', cls: 'bg-sage/20 text-sage' },
      failed: { label: '付款失敗', cls: 'bg-red-100 text-red-600' },
    };

    async function loadOrders(targetPage) {
      loading.value = true;
      try {
        const res = await apiFetch('/api/orders?page=' + targetPage);
        orders.value = res.data.orders;
        page.value = res.data.pagination.page;
        totalPages.value = res.data.pagination.totalPages;
      } catch (e) {
        orders.value = [];
      } finally {
        loading.value = false;
      }
    }

    onMounted(function () {
      loadOrders(1);
    });

    return { orders, loading, page, totalPages, loadOrders, statusMap, formatDate };
  }
}).mount('#app');
