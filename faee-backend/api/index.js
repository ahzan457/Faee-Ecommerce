const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

module.exports = async (req, res) => {
  const url = (req.url || '').split('?')[0];

  if (url === '/api/health' || url === '/health') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: true, service: 'faee-backend' }));
  }

  if (req.method === 'GET' && url === '/api/orders') {
    const { data, error } = await supabase
      .from('orders')
      .select('id, customer_name, customer_email, currency, created_at')
      .order('created_at', { ascending: false })
      .limit(20);

    res.statusCode = error ? 500 : 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(error ? { error: error.message } : { orders: data }));
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'Not found', path: url }));
};
