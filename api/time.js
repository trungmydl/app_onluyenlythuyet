// API trả về giờ mạng chuẩn của máy chủ Vercel (chống học sinh chỉnh giờ điện thoại)
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const now = Date.now();
  return res.status(200).json({
    success: true,
    serverTimeMs: now,
    iso: new Date(now).toISOString()
  });
};
