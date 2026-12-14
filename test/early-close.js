const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const season = require('../public/season');

const time = (hhmm, date = '2026-12-24') => Date.parse(date + 'T' + hhmm + 'Z');
const clock = (hhmm, date) => season.marketClock(time(hhmm, date));

assert.equal(clock('14:29:59').isOpen, false);
assert.equal(clock('14:30:00').isOpen, true);
assert.equal(clock('17:59:59').isOpen, true);
assert.equal(clock('18:00:00').isOpen, false);
assert.equal(clock('20:05:00').closeAt, time('18:00:00'));
assert.equal(clock('18:00:00', '2026-11-27').isOpen, false);
assert.equal(clock('20:59:59', '2026-12-31').isOpen, true);
assert.equal(clock('21:00:00', '2026-12-31').isOpen, false);
assert.equal(clock('18:00:00', '2026-07-06').closeAt, time('20:00:00', '2026-07-06'));
for (const holiday of ['2026-12-25', '2026-12-26', '2027-01-01', '2027-12-24']) {
    assert.equal(clock('16:00:00', holiday).tradingDay, false);
}
assert.equal(season.closedEarlySession(time('20:00:00', '2026-12-25')).date, '2026-12-24');
assert.equal(season.closedEarlySession(time('14:30:00', '2026-12-28')), null);

function loadHandler(file, now, mocks) {
    const module = { exports: {} };
    class FixedDate extends Date { static now() { return now; } }
    runInNewContext(readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        module, Date: FixedDate, console, process: { env: {} },
        require: id => {
            if (!Object.hasOwn(mocks, id)) throw new Error('Unexpected import: ' + id);
            return mocks[id];
        }
    });
    return module.exports;
}
async function call(handler, query = {}) {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } };
    await handler({ method: 'GET', query, headers: {} }, res);
    return res;
}

async function main() {
    const managers = [{ name: 'Example', stockSymbol: 'SPY' }];
    const row = (asOf, returnPct) => ({ symbol: 'SPY', currentPrice: 103, changePercent: 3,
        dailySession: { returnPct, previousClose: 100, asOf } });
    const preliminary = row(time('17:55:00'), 2);
    const final = row(time('18:00:01'), 3);
    let snapshot = [preliminary], nextRow = preliminary, calls = 0;
    const utils = {
        loadManagersFromConfig: () => managers, shouldUseCache: async () => true,
        getCachedStockData: async () => snapshot, setCachedStockData: async (_, rows) => { snapshot = rows; },
        getBaselinePrices: async () => [100], computeManagerResult: async () => nextRow,
        isRateLimitError: () => false, isMarketOpen: () => false, CACHE_KEYS: { CURRENT: 'current' }
    };
    class Yahoo {
        async quote(symbols) {
            calls++;
            const quote = { symbol: 'SPY', regularMarketPrice: 103 };
            return Array.isArray(symbols) ? [quote] : quote;
        }
        async chart() {
            return { quotes: ['14:29:59', '14:30:00', '17:55:00', '18:00:00', '18:00:01', '18:05:00']
                .map(hhmm => ({ date: time(hhmm), close: 101 })) };
        }
    }
    const mocks = { 'yahoo-finance2': { default: Yahoo }, '../utils': utils, '../../public/season': season };
    const current = loadHandler('api/stocks/current.js', time('18:04:00'), mocks);
    assert.equal((await call(current)).body[0].dailySession.returnPct, 2);
    const firstCalls = calls;
    assert(firstCalls > 0, 'pre-close cache must revalidate at the early close');
    nextRow = final;
    assert.equal((await call(current)).body[0].dailySession.returnPct, 3);
    const finalCalls = calls;
    assert(finalCalls > firstCalls, 'a delayed provider quote must be retried');
    assert.equal((await call(current)).body[0].dailySession.returnPct, 3);
    assert.equal(calls, finalCalls, 'confirmed closing quotes should use the normal cache');

    const intraday = loadHandler('api/stocks/intraday.js', time('18:06:00'), mocks);
    const chart = await call(intraday, { symbol: 'SPY', date: '2026-12-24' });
    assert.equal(chart.code, 200);
    assert.equal(chart.headers['Cache-Control'], 'no-store');
    assert.deepEqual(Array.from(chart.body.points, p => p[0]),
        ['14:30:00', '17:55:00', '18:00:00'].map(hhmm => time(hhmm)));

    const earlyJob = loadHandler('api/cron/refresh-cache.js', time('20:05:00'), mocks);
    const holidayJob = loadHandler('api/cron/refresh-cache.js', time('20:05:00', '2026-12-25'), mocks);
    const beforeCron = calls;
    await call(earlyJob);
    assert(calls > beforeCron, 'configured weekday refresh must still run after the early bell');
    const afterCron = calls;
    await call(holidayJob);
    assert.equal(calls, afterCron, 'full-day holiday must not fetch quotes');
}
main().then(() => console.log('Session, intraday boundaries, cache and cron checks passed.')).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
