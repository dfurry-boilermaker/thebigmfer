# Stock Competition Tracker

Real-time stock competition tracker with YTD performance, interactive charts, and manager analyses.

**Live Demo:** https://bullsandbastards.com

## Quick Start

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure participants**
   - Copy `managers.json.example` to `managers.json`
   - Edit with your participants:
   ```json
   [
     {
       "name": "Participant Name",
       "stockSymbol": "AAPL",
       "analysis": "Investment thesis here"
     }
   ]
   ```

3. **Run locally**
   ```bash
   npm start
   # Visit http://localhost:3000
   ```

## Configuration

For the 2027 competition, deploy the confirmed picks in `managers.json` and change `year` in `public/season.js` to 2027 together at the start of the season. The year controls chart dates, prior-year closing prices, dividend history, page labels, and cache keys. Both 2026 and 2027 exchange calendars are included.

### 2027 pick claims

Append confirmed calls to `public/2027-picks.json` in the order they were made. Each entry has a `manager` and a `ticker`. The earliest entry owns a ticker, ignoring capitalization and a leading dollar sign. This preseason board is separate from the scored roster and is displayed through December 31, 2026, New York time.

### Themes & industries

Assign one primary theme and one industry per ticker in `pickClassifications` at the top of `public/themes.js`. For example, `['NBIS', ['AI infrastructure', 'Cloud computing']]` groups the same pick two ways. New symbols without a mapping stay visible as Unclassified. The groupings are editorial and do not affect the standings.

Active groups average the leaderboard's YTD percentage returns with equal weight. Pending quotes stay in the roster but do not contribute to the average. “Without” is the average of the remaining priced picks after removing the best performer. The preseason view uses confirmed claims and shows each group's share of the total until the season changes.

Run `node --test tests/themes.test.js` with Node 18 or newer to check grouping and roster coverage.

## Deployment

**Vercel** (recommended):
```bash
npm i -g vercel
vercel
```

Optional: Set `EDGE_CONFIG` env var for caching. Add cron job for `/api/cron/refresh-cache` (every 15 min during market hours).

**Other Platforms**: Deploy to any Node.js 14+ hosting (Heroku, Railway, etc.)

## How It Works

- **Data Source**: Yahoo Finance API (via `yahoo-finance2`, no API key needed)
- **Caching**: In-memory + optional Edge Config
- **YTD Calculation**: Price appreciation + dividends from Dec 31 baseline
- **Trading Days**: Automatically filters weekends/holidays and removes gaps

## Customization

- **Styling**: Edit `public/styles.css`
- **Benchmarks**: Edit `api/indexes.js`
- **Chart**: Modify `renderChart()` in `public/app.js`

## Troubleshooting

- **Blank site**: Check browser console, verify `managers.json` is valid JSON, ensure stock symbols are valid
- **Data not updating**: Verify market hours, check cron job (if deployed), clear cache
- **Server issues**: Check Node.js version (14+), ensure port 3000 is free

## Project Structure

```
├── api/              # Serverless functions
├── public/           # Frontend (app.js, styles.css, index.html)
├── server.js         # Local dev server
├── managers.json     # Participants config
└── vercel.json       # Vercel config
```

---

**Happy Trading! 📈**
