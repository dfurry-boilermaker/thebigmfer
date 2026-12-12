const YahooFinance = require('yahoo-finance2').default;
const { loadManagersFromConfig } = require('../utils');
const yahooFinance = new YahooFinance();

const DAY = 86400000;
const pointClock = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const sessionDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
});

function regularPoints(quotes, date) {
    const points = new Map();
    for (const quote of Array.isArray(quotes) ? quotes : []) {
        const time = new Date(quote.date).getTime();
        if (!Number.isFinite(time) || !Number.isFinite(quote.close) || quote.close <= 0) continue;
        const parts = Object.fromEntries(pointClock.formatToParts(time).map(({type, value}) => [type, value]));
        const minute = Number(parts.hour) * 60 + Number(parts.minute);
        if (`${parts.year}-${parts.month}-${parts.day}` !== date || minute < 570 || minute > 960) continue;
        points.set(time, quote.close);
    }
    return [...points].sort((a, b) => a[0] - b[0]);
}

module.exports = async (req, res) => {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const { symbol, date } = req.query || {};
    if (typeof symbol !== 'string' || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ error: 'A pick and session date are required.' });
    }
    const base = Date.parse(date + 'T00:00:00Z');
    const todayParts = Object.fromEntries(sessionDate.formatToParts(Date.now()).map(({type, value}) => [type, value]));
    const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
    if (!Number.isFinite(base) || new Date(base).toISOString().slice(0, 10) !== date ||
        date > today || Date.now() - base > 15 * DAY) {
        return res.status(400).json({ error: 'The intraday session must be within the last two weeks.' });
    }
    const ticker = symbol.toUpperCase();
    if (!loadManagersFromConfig().some(manager => manager.stockSymbol === ticker)) {
        return res.status(404).json({ error: 'Pick not found.' });
    }
    try {
        // UTC 00:00 to the following 00:00 covers the New York regular session year-round.
        const result = await yahooFinance.chart(ticker, {
            period1: new Date(base), period2: new Date(Math.min(Date.now(), base + DAY)),
            interval: '5m', includePrePost: false
        });
        const points = regularPoints(result?.quotes, date);
        if (points.length) res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=180, stale-while-revalidate=300');
        return res.status(200).json({ symbol: ticker, date, points });
    } catch (error) {
        console.error('Intraday chart unavailable for', ticker, error.message);
        return res.status(503).json({ error: 'Intraday prices are temporarily unavailable.' });
    }
};
