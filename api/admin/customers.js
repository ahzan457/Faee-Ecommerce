module.exports = (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") return res.status(200).end();
  return res.status(200).json({
    ok: true,
    offlineFallback: true,
    route: "customers",
    orders: [],
    customers: [],
    products: [],
    catalog: [],
    summary: { revenue: 0, ordersCount: 0, customersCount: 0, productsCount: 0 }
  });
};