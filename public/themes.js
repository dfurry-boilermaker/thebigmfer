// Each ticker has one primary investment theme and one business classification.
// Edit these pairs when adding a pick. Keep names and returns in the source rosters.
const pickClassifications = new Map([
    ['AAPL', ['Consumer spending', 'Consumer electronics']],
    ['AMTM', ['Government & defense', 'Engineering services']],
    ['AMZN', ['Consumer spending', 'Online retail']],
    ['ANT', ['AI models', 'Software']],
    ['AURA', ['Drug development', 'Biotechnology']],
    ['CBRS', ['AI infrastructure', 'Semiconductors']],
    ['CLS', ['AI infrastructure', 'Electronics manufacturing']],
    ['CRCL', ['Financial services', 'Digital payments']],
    ['CRDO', ['AI infrastructure', 'Semiconductors']],
    ['CRL', ['Drug development', 'Research services']],
    ['CRWV', ['AI infrastructure', 'Cloud computing']],
    ['IONQ', ['Quantum computing', 'Quantum hardware']],
    ['JPM', ['Financial services', 'Banking']],
    ['LITE', ['AI infrastructure', 'Optical components']],
    ['MP', ['Critical minerals', 'Mining & processing']],
    ['MU', ['AI infrastructure', 'Semiconductors']],
    ['NBIS', ['AI infrastructure', 'Cloud computing']],
    ['NVDA', ['AI infrastructure', 'Semiconductors']],
    ['NVO', ['Drug development', 'Pharmaceuticals']],
    ['ONDS', ['Government & defense', 'Autonomous systems']],
    ['PLTR', ['Government & defense', 'Software']],
    ['PM', ['Nicotine products', 'Tobacco']],
    ['PURR', ['Digital assets', 'Crypto treasury']],
    ['SGOV', ['Cash management', 'Treasury ETF']],
    ['SNDK', ['AI infrastructure', 'Data storage']],
    ['TSLA', ['Consumer spending', 'Automobiles']],
    ['VKTX', ['Drug development', 'Biotechnology']],
    ['WM', ['Waste & recycling', 'Waste management']],
    ['WY', ['Timber & housing', 'Timber REITs']],
]);

function groupPicks(picks, dimension, preseason) {
    const groups = new Map();
    for (const pick of picks) {
        const symbol = String(pick?.symbol || '').trim().replace(/^\$/, '').toUpperCase();
        if (!symbol) continue;
        const [theme, industry] = pickClassifications.get(symbol) || ['Unclassified', 'Unclassified'];
        const key = dimension === 'theme' ? theme : industry;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ symbol, name: pick.name, theme, industry, value: pick.changePercent });
    }

    const count = Array.from(groups.values()).reduce((n, group) => n + group.length, 0);
    const average = rows => rows.length ? rows.reduce((sum, p) => sum + p.value, 0) / rows.length : null;
    const rows = Array.from(groups, ([name, members]) => {
        if (preseason) return { name, members, value: 100 * members.length / count };
        const score = pick => Number.isFinite(pick.value) ? pick.value : -Infinity;
        members.sort((a, b) => score(b) - score(a));
        const scored = members.filter(p => Number.isFinite(p.value));
        return {
            name, members, value: average(scored), priced: scored.length,
            positive: scored.filter(p => p.value > 0).length,
            withoutLeader: average(scored.slice(1))
        };
    });
    rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.name.localeCompare(b.name));
    return { count, rows };
}

function createThemeBoard(root, claims) {
    const list = root.querySelector('#groupRows');
    const metric = root.querySelector('.group-metric');
    const footer = root.querySelector('.group-foot');
    const yearButton = root.querySelector('[data-roster="draft"]');
    const switches = root.querySelectorAll('button');
    const expanded = new Map();
    let active = [], draft = [], dimension = 'theme', preseason = false;
    const tone = value => value > 0 ? 'group-positive' : value < 0 ? 'group-negative' : '';
    const percent = value => Number.isFinite(value) ? formatSignedPercentValue(value, 2) : '—';
    const quantity = n => n === 1 ? '1 pick' : n + ' picks';

    function groupMarkup(row, bound, open) {
        const { members, value, priced, positive, withoutLeader } = row;
        const size = preseason ? value : 50 * Math.abs(value ?? 0) / bound;
        const start = preseason ? 0 : value < 0 ? 50 - size : 50;
        const color = preseason ? '' : tone(value);
        const tickers = members.map(p => escapeHtml(p.symbol)).join(' · ');
        const items = members.map(p => `
            <li>
                <strong>${escapeHtml(p.symbol)}</strong>
                <span>${modelLogo(p.name)}${escapeHtml(p.name || '')}</span>
                <span class="group-cross">${escapeHtml(dimension === 'theme' ? p.industry : p.theme)}</span>
                ${preseason ? '' : `<b class="group-number ${tone(p.value)}">${percent(p.value)}</b>`}
            </li>`).join('');
        const breadth = priced > 1 ? `
            <div class="group-breadth">
                <span>${positive} of ${priced} positive</span>
                <span>Without ${escapeHtml(members[0].symbol)} <b class="${tone(withoutLeader)}">${percent(withoutLeader)}</b></span>
            </div>` : '';
        const pending = !preseason && priced < members.length ? ` · ${members.length - priced} pending` : '';
        return `
            <details ${open ? 'open' : ''}>
                <summary>
                    <span class="group-label">
                        <strong>${escapeHtml(row.name)}</strong>
                        <span class="group-symbols">${tickers}${pending}</span>
                        <span class="group-count">${quantity(members.length)}${pending}</span>
                    </span>
                    <span class="group-track" aria-hidden="true">
                        <i class="${color}" style="left:${start}%;width:${size}%"></i>
                    </span>
                    <span class="group-number ${color}">${preseason ? value.toFixed(1) + '%' : percent(value)}</span>
                    <span class="group-disclosure" aria-hidden="true"></span>
                </summary>
                <div class="group-detail"><ul>${items}</ul>${breadth}</div>
            </details>`;
    }

    function render() {
        const { count, rows } = groupPicks(preseason ? draft : active, dimension, preseason);
        const key = (preseason ? 'draft-' : 'active-') + dimension;
        const open = expanded.get(key) || new Set([rows[0]?.name]);
        const bound = Math.max(...rows.map(r => Math.abs(r.value ?? 0))) || 1;
        const focused = list.contains(document.activeElement) ? document.activeElement.closest('details')?.dataset.name : null;
        for (const button of switches) {
            const selected = button.dataset.group ? button.dataset.group === dimension :
                button.dataset.roster === (preseason ? 'draft' : 'active');
            button.setAttribute('aria-pressed', String(selected));
        }
        root.classList.toggle('group-preseason', preseason);
        metric.textContent = preseason ? 'Share of picks' : 'Avg. YTD return';
        list.innerHTML = rows.map(row => groupMarkup(row, bound, open.has(row.name))).join('') ||
            '<p class="loading">Waiting for season returns.</p>';
        const details = list.querySelectorAll('details');
        details.forEach((item, i) => {
            item.dataset.name = rows[i].name;
            item.ontoggle = () => {
                if (!item.isConnected) return;
                expanded.set(key, new Set(Array.from(details).filter(d => d.open).map(d => d.dataset.name)));
            };
            if (item.dataset.name === focused) item.querySelector('summary').focus({ preventScroll: true });
        });
        const priced = rows.reduce((total, row) => total + (row.priced || 0), 0);
        const weighting = priced === count ? 'Equal weight' : priced + ' priced · Equal weight';
        const times = active.map(p => p?.dailySession?.asOf).filter(t => Number.isFinite(t) && t > 0);
        const date = !preseason && times.length ? new Date(Math.max(...times)).toLocaleDateString('en-US', {
            timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric'
        }) : '';
        footer.innerHTML = count ? `<span>${quantity(count)} · ${preseason ? 'Preseason' : weighting}</span><span>${date}</span>` : '';
    }

    switches.forEach(button => button.addEventListener('click', () => {
        if (button.getAttribute('aria-pressed') === 'true') return;
        if (button.dataset.group) dimension = button.dataset.group;
        else preseason = button.dataset.roster === 'draft';
        render();
    }));
    claims.then(entries => {
        if (!entries?.length) return;
        draft = entries.map(({ ticker, manager }) => ({ symbol: ticker, name: manager }));
        yearButton.hidden = false;
    });
    return {
        update(data) {
            active = Array.isArray(data) ? data : [];
            if (!preseason) render();
        }
    };
}

const themeBoard = typeof document === 'undefined' ? null :
    createThemeBoard(document.getElementById('themes'), draftClaims);
if (typeof module !== 'undefined') module.exports = { groupPicks };
