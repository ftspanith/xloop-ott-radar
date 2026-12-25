# Xloop OTT RADAR

Telegram-first India + worldwide OTT catalogue tracker and on-demand streaming checker, completely isolated in `MONGODB_DATABASE=ott_radar`.

## Features

- **Instant OTT Check (`/check TITLE`, `/ott TITLE`, or plain movie name in DM):** Live India (`IN`) and global platform availability (`Stream`, `Free`, `Ads`, `Rent`, `Buy`), ratings, genres, IMDb/TMDB IDs, JustWatch/Watchmode links, and direct `+ Add to Watchlist` buttons.
- **Automated Catalogue Radar (`runCatalogSync`):** Scans TMDB weekly trending, India (`IN`) OTT Discover (`flatrate | free | ads`), subscriber `/watchlist` titles, and Watchmode change feeds when configured.
- **India & Region Controls (`/in`, `/region CC`, `/prefs`):** Filter alerts and digests by country code, toggle realtime vs daily morning digest, and manage watchlist items inline.
- **Evidence Workflow (`/reportdub`, `/reportextended`, admin `/review` / `/approve` / `/reject`):** Community reports stay pending until verified by an admin.
- **Dual Hosting Support:** Runs cleanly on Render (HTTP `/health` + polling or webhook) and Vercel serverless (`api/telegram.js`, `api/health.js`).

## Setup

```bash
cp .env.example .env
npm install
npm run check
npm test
npm start
```

Set either `TMDB_READ_ACCESS_TOKEN` or `TMDB_API_KEY`, plus `TELEGRAM_BOT_TOKEN` and `MONGODB_URI` (`MONGODB_DATABASE=ott_radar`).
