const season = require('./public/season');
const express = require('express');
const YahooFinance = require('yahoo-finance2').default;
const yahooFinance = new YahooFinance();
const { loadManagersFromConfig, getHistoricalPrice, getBaselinePrices, computeManagerResult, buildDividendSummary } = require('./api/utils');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.static('public'));

// CORS middleware
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
    next();
});

// API Routes

// Get current stock prices and performance
app.get('/api/stocks/current', async (req, res) => {
    try {
        const managers = loadManagersFromConfig();
        const symbols = managers.map(m => m.stockSymbol);
        
        // Fetch current quotes
        let quotes = [];
        try {
            // Try fetching all at once first
            const result = await yahooFinance.quote(symbols);
            quotes = Array.isArray(result) ? result : [result];
        } catch (error) {
            // Fallback: fetch individually
            try {
                quotes = await Promise.all(
                    symbols.map(async (symbol) => {
                        try {
                            const result = await yahooFinance.quote(symbol);
                            return Array.isArray(result) ? result[0] : result;
                        } catch (err) {
                            return null;
                        }
                    })
                );
                quotes = quotes.filter(q => q !== null);
            } catch (fallbackError) {
                quotes = [];
            }
        }
        
        // Get baseline prices (Dec 31, 2025) - uses permanent cache
        const baselinePrices = await getBaselinePrices(symbols);

        // Create a map of symbol to quote
        const quoteMap = {};
        quotes.forEach(quote => {
            quoteMap[quote.symbol] = quote;
        });

        // Calculate performance for each manager (shared with the Vercel endpoints)
        const results = await Promise.all(managers.map((manager, index) =>
            computeManagerResult(manager, quoteMap[manager.stockSymbol], baselinePrices[index])
        ));
        
        // Sort by YTD percentage (descending)
        results.sort((a, b) => {
            const aPercent = a.changePercent || -Infinity;
            const bPercent = b.changePercent || -Infinity;
            return bPercent - aPercent;
        });
        
        res.json(results);
    } catch (error) {
        console.error('Error fetching current stocks:', error);
        res.status(500).json({ error: 'Failed to fetch stock data' });
    }
});

app.get('/api/stocks/intraday', require('./api/stocks/intraday'));

// Match the deployed history handler, including its handling of missing observations.
app.get('/api/stocks/monthly', require('./api/stocks/monthly'));

// Per-manager 2026 dividend history (same logic as api/dividends.js)
app.get('/api/dividends', async (req, res) => {
    try {
        const summary = await buildDividendSummary();
        res.json(summary);
    } catch (error) {
        console.error('Error fetching dividends:', error);
        res.status(500).json({ error: 'Failed to fetch dividend data' });
    }
});

// Manager analyses endpoint
app.get('/api/analyses', (req, res) => {
    try {
        const managers = loadManagersFromConfig();
        
        // Convert managers array to analyses object format
        const analyses = {};
        managers.forEach(manager => {
            if (manager.analysis) {
                analyses[manager.name] = {
                    stockSymbol: manager.stockSymbol,
                    analysis: manager.analysis
                };
            }
        });
        
        res.json({ analyses });
    } catch (error) {
        console.error('Error loading manager analyses:', error);
        // Return empty object if file doesn't exist or can't be read
        res.json({ analyses: {} });
    }
});

// Share the session timestamps and benchmark universe with production.
app.get('/api/indexes', require('./api/indexes'));

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Visit http://localhost:${PORT} to view the app`);
    console.log(`Managers loaded: ${loadManagersFromConfig().length}`);
});

