if (!process.env.TELEGRAM_BOT_TOKEN) process.env.TELEGRAM_BOT_TOKEN = '123456:radar-test-token';
if (!process.env.MONGODB_URI) process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ott_radar';
if (!process.env.MONGODB_DATABASE) process.env.MONGODB_DATABASE = 'ott_radar';
if (!process.env.TMDB_API_KEY && !process.env.TMDB_READ_ACCESS_TOKEN) process.env.TMDB_API_KEY = 'test-tmdb-v3-key';
if (!process.env.ADMIN_TELEGRAM_IDS) process.env.ADMIN_TELEGRAM_IDS = '9103776756';
