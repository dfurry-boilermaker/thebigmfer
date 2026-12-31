const test = require('node:test');
const assert = require('node:assert/strict');
const { groupPicks } = require('../public/themes.js');
const managers = require('../managers.json');
const claims = require('../public/2027-picks.json');

test('every rostered pick has exactly one theme and industry', () => {
    for (const roster of [managers.map(m => m.stockSymbol), claims.map(c => c.ticker)]) {
        for (const dimension of ['theme', 'industry']) {
            const { rows } = groupPicks(roster.map(symbol => ({ symbol })), dimension, true);
            const symbols = rows.flatMap(row => row.members.map(p => p.symbol));
            assert.deepEqual(symbols.sort(), roster.map(s => s.trim().replace(/^\$/, '').toUpperCase()).sort());
            assert(!rows.some(row => row.name === 'Unclassified'));
        }
    }
});

test('equal weight, winner exclusion and rankings use full precision without mutating inputs', () => {
    const picks = [
        { symbol: 'NVDA', changePercent: -26.31099 },
        { symbol: 'MU', changePercent: 144.84776 },
        { symbol: 'NBIS', changePercent: 5.37005 },
        { symbol: 'WM', changePercent: 11.31946 },
    ];
    const [ai, waste] = groupPicks(picks, 'theme', false).rows;
    assert.equal(ai.name, 'AI infrastructure');
    assert.equal(ai.positive, 2);
    assert.equal(ai.value.toFixed(2), '41.30');
    assert.equal(ai.members[0].symbol, 'MU');
    assert.equal(ai.withoutLeader.toFixed(2), '-10.47');
    assert.equal(waste.withoutLeader, null);
    assert.equal(picks[0].symbol, 'NVDA');
    const [chips] = groupPicks(picks, 'industry', false).rows;
    assert.equal(chips.name, 'Semiconductors');
    assert.equal(chips.value.toFixed(2), '59.27');
});

test('missing prices do not dilute returns, hide unclassified picks or displace priced groups', () => {
    const { rows, count } = groupPicks([
        { symbol: 'MU', changePercent: 0 }, { symbol: 'NVDA', changePercent: null },
        { symbol: 'NBIS', changePercent: -10 }, { symbol: 'NEW', changePercent: NaN }
    ], 'theme', false);
    assert.equal(count, 4);
    assert.equal(rows[0].priced, 2);
    assert.equal(rows[0].value, -5);
    assert.equal(rows[0].withoutLeader, -10);
    assert.equal(rows[1].name, 'Unclassified');
    assert.equal(rows[1].value, null);
    assert.equal(groupPicks([], 'theme', false).rows.length, 0);
});

test('preseason shares use call order and counts, ignoring any old prices', () => {
    const picks = ['CRWV', 'MU', 'PM', 'NBIS'].map(symbol => ({ symbol, changePercent: 111 }));
    const { rows } = groupPicks(picks, 'theme', true);
    assert.deepEqual(rows.map(row => row.value), [75, 25]);
    assert.deepEqual(rows[0].members.map(p => p.symbol), ['CRWV', 'MU', 'NBIS']);
    assert.equal(rows[0].withoutLeader, undefined);
});
