module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  return res.status(200).json({ ok: true, live: true, offlineFallback: false, status: "online" });
};
