const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = supabaseUrl && serviceKey
  ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  : null;

module.exports = async (req, res) => {
  const url = (req.url || '').split('?')[0];

  if (url === '/api/health' || url === '/health') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({
      ok: true,
      service: 'faee-backend',
      paymentsConfigured: false
    }));
  }

  if (req.method === 'GET' && url === '/api/orders') {
    if (!supabase) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Missing Supabase service credentials' }));
    }

    const { data, error } = await supabase
      .from('orders')
      .select('id, customer_name, customer_email, currency, created_at')
      .order('created_at', { ascending: false })
      .limit(20);

    res.statusCode = error ? 500 : 200;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(error ? { error: error.message } : { orders: data }));
  }

  if (url.startsWith('/api/payments') || url.startsWith('/api/stripe') || url === '/api/webhooks/stripe') {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'Stripe integration pending domain and keys' }));
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  return res.end(JSON.stringify({ error: 'Not found', path: url }));
};
