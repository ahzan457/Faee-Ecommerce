module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const products = [
    { id: "PRD-1", title: "FAEE Signature Abaya", category: "Abayas", price: 467.95, currency: "AED", stock: 12, active: true },
    { id: "PRD-2", title: "Occasion Silk Set", category: "Occasion Wear", price: 650, currency: "AED", stock: 8, active: true },
    { id: "PRD-3", title: "Medina Chiffon Scarf", category: "Hijabs & Scarves", price: 120, currency: "AED", stock: 25, active: true }
  ];
  return res.status(200).json({
    ok: true,
    seeded: true,
    live: true,
    offlineFallback: false,
    products,
    items: products,
    catalog: products,
    updatedAt: new Date().toISOString()
  });
};
