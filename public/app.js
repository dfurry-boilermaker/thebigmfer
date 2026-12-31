const API_BASE = '/api';

// DOM Elements
const indexes = document.getElementById('indexes');
let ytdHistoryFailed = false;
let dailyDetails = new Map();
let activePerformanceView = 'ytd';
const intradayRequests = new Map();

// Theme Management
function initTheme() {
    let savedTheme;
    try { savedTheme = localStorage.getItem('theme'); } catch { /* Storage can be disabled. */ }
    applyTheme(savedTheme === 'light' ? 'light' : 'dark');
}

function toggleTheme() {
    const currentTheme = document.documentElement.dataset.theme;
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    applyTheme(newTheme);
    try { localStorage.setItem('theme', newTheme); } catch { /* Switch still works without storage. */ }
}

function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101114' : '#f2f0eb');
    document.getElementById('themeToggle')?.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}

function updateSeasonTransition() {
    const notice = document.getElementById('seasonTransition');
    if (!notice) return;
    const beforeNewYear = competitionSeason.marketClock(Date.now()).date < '2027-01-01';
    notice.hidden = competitionSeason.year >= 2027 && !beforeNewYear;
    notice.querySelector('span').hidden = competitionSeason.year !== 2026;
    if (beforeNewYear && competitionSeason.year >= 2027) setTimeout(updateSeasonTransition, 30000);
}
updateSeasonTransition();

// Initialize theme on page load
document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initPerformanceViews();
    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', toggleTheme);
    }
    document.querySelectorAll('[data-year]').forEach(el => el.textContent = competitionSeason.year);
});

// Load Leaderboard
// LocalStorage cache keys
const CACHE_KEYS = {
    leaderboard: `stock_competition_${competitionSeason.year}_leaderboard`,
    chart: `stock_competition_${competitionSeason.year}_chart`,
    leaderboardTimestamp: `stock_competition_${competitionSeason.year}_leaderboard_timestamp`,
    chartTimestamp: `stock_competition_${competitionSeason.year}_chart_timestamp`
};

// Cache duration: 15 minutes (same as refresh interval)
const CACHE_DURATION = 15 * 60 * 1000; // 15 minutes in milliseconds

// Check if cached data is still valid
function isCacheValid(timestamp) {
    if (!timestamp) return false;
    const cacheAge = Date.now() - timestamp;
    return cacheAge < CACHE_DURATION;
}

// Get cached data from localStorage
function getCachedData(key, timestampKey) {
    try {
        const cached = localStorage.getItem(key);
        const timestamp = localStorage.getItem(timestampKey);
        
        if (cached && timestamp && isCacheValid(parseInt(timestamp))) {
            return JSON.parse(cached);
        }
    } catch (error) {
        console.error('Error reading from cache:', error);
    }
    return null;
}

// Store data in localStorage
function setCachedData(key, timestampKey, data) {
    try {
        localStorage.setItem(key, JSON.stringify(data));
        localStorage.setItem(timestampKey, Date.now().toString());
    } catch (error) {
        console.error('Error writing to cache:', error);
    }
}

async function loadLeaderboard() {
    try {
        // Check cache first
        const cachedData = getCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp);
        if (cachedData) {
            console.log('Using cached leaderboard data');
            // Extract analyses from cached data
            window.lastLeaderboardData = cachedData;
            renderCompetitionSummary(cachedData);
            
            // Fetch fresh data in background (don't wait for it)
            fetchLeaderboardInBackground();
            return;
        }
        
        // No valid cache, fetch from API
        await fetchLeaderboardData();
    } catch (error) {
        console.error('Error loading leaderboard:', error);
        
        // Try to use cached data even if expired
        const cachedData = getCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp);
        if (cachedData) {
            console.log('Using expired cached data due to error');
            window.lastLeaderboardData = cachedData;
            renderCompetitionSummary(cachedData);
            return;
        }
        
        const mobileLeader = document.getElementById('mobileLeader');
        if (!mobileLeader.dataset.loaded) {
            mobileLeader.textContent = 'Standings are temporarily unavailable.';
            if (typeof themeBoard !== 'undefined') themeBoard.update([]);
        }
    }
}

// Fetch manager analyses
async function fetchLeaderboardData() {
    const url = `${API_BASE}/stocks/current`;
    console.log('Fetching leaderboard from API:', url);
    const response = await fetch(url);
    
    if (!response.ok) {
        const errorText = await response.text();
        console.error('Leaderboard API error:', response.status, errorText);
        // If it's a 503, the API couldn't get data - show error message
        if (response.status === 503) {
            try {
                const errorData = JSON.parse(errorText);
                throw new Error(errorData.error || 'Service temporarily unavailable');
            } catch (e) {
                throw new Error('Service temporarily unavailable. Please try again later.');
            }
        }
        throw new Error(`API error: ${response.status}`);
    }
    
    const data = await response.json();
    
    // Validate that we have actual data, not just null values
    if (!data || !Array.isArray(data) || data.length === 0 || !data.some(item => (item.changePercent !== null && item.currentPrice > 0) || Number.isFinite(item.dailySession?.returnPct))) {
        throw new Error('No valid stock data available');
    }
    console.log('Leaderboard data received:', data.length, 'items');
    
    
    // Store data for theme switching
    window.lastLeaderboardData = data;
    
    // Cache the data
    setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, data);
    
    // Render the data
    renderCompetitionSummary(data);
}

async function fetchLeaderboardInBackground() {
    // Silently fetch fresh data in background
    try {
        const url = `${API_BASE}/stocks/current`;
        const response = await fetch(url);
        if (response.ok) {
            const data = await response.json();
            setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, data);
            
            // Update leaderboard display with fresh data
            window.lastLeaderboardData = data;
            renderCompetitionSummary(data);
            
            console.log('Background refresh: leaderboard data updated');
        }
    } catch (error) {
        console.log('Background refresh failed (non-critical):', error.message);
    }
}

function getBenchmarkYtd(symbol = 'SPY') {
    const indexCache = localStorage.getItem(`stock_competition_${competitionSeason.year}_indexes`);
    if (!indexCache) return null;

    try {
        const indexes = JSON.parse(indexCache);
        const benchmark = indexes.find(index => index.symbol === symbol);
        return benchmark && Number.isFinite(Number(benchmark.changePercent))
            && benchmark.changePercent !== null ? Number(benchmark.changePercent) : null;
    } catch (error) {
        return null;
    }
}

// Keep the HTML axis labels and the SVG guides on the same vertical coordinates.
function miniReturnPlot(series, description, { area = false, formatX } = {}) {
    const start = series[0].x, end = series[series.length - 1].x;
    const values = series.map(point => point.value);
    const min = Math.min(0, ...values), max = Math.max(0, ...values);
    const low = min === max ? -1 : min, high = min === max ? 1 : max;
    const x = time => start === end ? 150 : 4 + 292 * (time - start) / (end - start);
    const y = value => 90 - 80 * (value - low) / (high - low);
    const coordinates = series.map(point => `${x(point.x).toFixed(2)} ${y(point.value).toFixed(2)}`);
    const path = 'M' + coordinates.join(' L');
    const zero = y(0);
    const last = series[series.length - 1];
    const axisLabel = value => {
        if (value === 0) return '0%';
        const magnitude = Math.abs(value);
        const digits = magnitude < 0.01 ? 4 : magnitude < 10 ? 2 : 1;
        const number = magnitude < 0.0001 ? magnitude.toExponential(1)
            : magnitude.toLocaleString('en-US', { maximumFractionDigits: digits });
        return `${value < 0 ? '−' : '+'}${number}%`;
    };
    const highLabel = axisLabel(high), lowLabel = axisLabel(low);
    // Pick real observations near each division, using the same scale as the trace.
    const ticks = [];
    if (formatX) {
        const seen = new Set();
        for (const fraction of start === end ? [0.5] : [0, 1, 0.5, 0.25, 0.75]) {
            const target = start + (end - start) * fraction;
            const point = series.reduce((a, b) => Math.abs(b.x - target) < Math.abs(a.x - target) ? b : a);
            if (Math.abs(point.x - target) > (end - start) * 0.05) continue;
            const label = formatX(point.x);
            if (!label || seen.has(label)) continue;
            seen.add(label);
            const kind = fraction === 0 ? 'start' : fraction === 1 ? 'end' :
                fraction === 0.5 ? 'middle' : 'quarter';
            ticks.push({ label, kind, left: x(point.x) / 3 });
        }
        ticks.sort((a, b) => a.left - b.left);
    }
    const axis = ticks.length ? `<div class="mini-time-axis" aria-hidden="true">
        ${ticks.map(t => `<span class="tick-${t.kind}" style="left:${t.left}%">${escapeHtml(t.label)}</span>`).join('')}
    </div>` : '';
    return `<div class="mini-return-plot" role="img" aria-label="${description}. Y-axis from ${lowLabel} to ${highLabel}. Dashed line is 0%.">
        <div class="mini-return-axis" aria-hidden="true">
            <span>${highLabel}</span><span>${lowLabel}</span>
        </div>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
            <path class="mini-return-guides" d="M4 10 H296 M4 90 H296"/>
            ${area ? `<path class="mini-return-area" d="${path} L${x(end)} ${zero} L${x(start)} ${zero} Z"/>` : ''}
            <path class="mini-return-zero" d="M4 ${zero} H296"/>
            <path class="mini-return-line" d="${path}"/>
            <!-- A non-scaling round cap stays circular when the plot stretches. -->
            <path class="mini-return-end" d="M${x(last.x)} ${y(last.value)} h0" stroke="var(--mini-trace)" stroke-width="6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        </svg>
        ${axis}
    </div>`;
}

function leaderTrend(history, leader) {
    if (!history || !Array.isArray(history.timestamps) || !Array.isArray(history.data)) return '';
    const series = history.timestamps.map((x, i) => ({ x, value: history.data[i] }))
        .filter(point => Number.isFinite(point.x) && Number.isFinite(point.value))
        .sort((a, b) => a.x - b.x);
    if (series.length < 2 || series[0].x === series[series.length - 1].x) return '';
    const date = time => new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const start = date(series[0].x), end = date(series[series.length - 1].x);
    return `<figure class="leader-trend">
        ${miniReturnPlot(series, `${escapeHtml(leader.symbol)} price return from ${start} through ${end}`, { area: true })}
        <figcaption><span>${start}</span><span>Price return</span><span>${end}</span></figcaption>
    </figure>`;
}

function renderSeasonSummary(data) {
    const snapshot = document.getElementById('seasonSnapshot');
    if (!snapshot) return;

    const ranked = [...data]
        .filter(item => Number.isFinite(Number(item.changePercent)) && item.changePercent !== null)
        .sort((a, b) => Number(b.changePercent) - Number(a.changePercent));
    if (ranked.length === 0) return;

    const leader = ranked[0];
    const gap = ranked.length > 1 ? leader.changePercent - ranked[1].changePercent : null;
    const middle = Math.floor(ranked.length / 2);
    const median = ranked.length % 2
        ? ranked[middle].changePercent
        : (ranked[middle - 1].changePercent + ranked[middle].changePercent) / 2;
    const spyYtd = getBenchmarkYtd('SPY');
    const aboveSpy = spyYtd === null ? null : ranked.filter(item => item.changePercent > spyYtd).length;

    const mobile = document.getElementById('mobileLeader');
    const history = window.lastChartData?.data?.find(pick => pick.symbol === leader.symbol);
    mobile.dataset.loaded = 'true';
    mobile.innerHTML = `
        <div class="leader-score"><div><strong class="leader-symbol">${escapeHtml(leader.symbol)}</strong>
            <span class="leader-manager">${managerLabel(leader.name)}</span></div>
            <div class="leader-return"><strong>${formatSignedPercentValue(leader.changePercent)}</strong><span>YTD return</span></div></div>
        ${leaderTrend(history, leader)}
        <div class="leader-foot"><span>${gap === null ? 'Only ranked pick' : gap === 0 ? 'Tied with ' + escapeHtml(ranked[1].symbol) : '<b>' + gap.toFixed(1) + ' pts</b> ahead of ' + escapeHtml(ranked[1].symbol)}</span>
            <a href="#race">View race <span aria-hidden="true">↗</span></a></div>`;

    snapshot.innerHTML = `
        <span class="snapshot-label">At a glance</span>
        <div class="snapshot-leader"><span>Leader</span><strong>${managerLabel(leader.name)}</strong></div>
        <div class="snapshot-metrics">
            <div><span>Lead over #2</span><strong>${gap === null ? '—' : gap.toFixed(1) + ' pts'}</strong></div>
            <div><span>Field median</span><strong>${formatSignedPercentValue(median)}</strong></div>
            <div><span>Beating SPY</span><strong>${aboveSpy === null ? '—' : aboveSpy + ' / ' + ranked.length}</strong></div>
        </div>`;

}

function renderCompetitionSummary(data) {
    renderReturnSpread(data);
    renderDailyPerformance(data);
    if (Array.isArray(data) && data.length) renderSeasonSummary(data);
    if (!hasChartHistory(window.lastChartData)) showYtdFallback(data);
    if (typeof themeBoard !== 'undefined') themeBoard.update(data);
}

// Use the same ranked rows in both views, but compare daily quotes only within one New York session.
const easternDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
function easternSessionDate(time) {
    const date = Object.fromEntries(easternDate.formatToParts(time).map(({ type, value }) => [type, value]));
    return `${date.year}-${date.month}-${date.day}`;
}
const easternTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

function renderDailyPerformance(data) {
    const status = document.getElementById('dailyStatus');
    const time = document.getElementById('dailyQuoteTime');
    const chart = document.getElementById('dailyRaceRankings');
    if (!status || !chart) return;
    const picks = Array.isArray(data) ? data.filter(pick => pick && pick.symbol) : [];
    const valid = ({ dailySession }) => Number.isFinite(dailySession?.returnPct) && Number.isFinite(dailySession?.asOf)
        && dailySession.asOf > 0 && dailySession.asOf <= Date.now() + 300000;
    const stamped = picks.filter(valid);
    const latest = stamped.length ? Math.max(...stamped.map(pick => pick.dailySession.asOf)) : null;
    const sessionDate = latest === null ? null : easternSessionDate(latest);
    if (latest === null) {
        status.textContent = 'No session quotes yet';
        time.textContent = '';
    } else {
        const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }).format(latest);
        status.textContent = date;
        time.textContent = `As of ${easternTime.format(latest)} ET`;
    }
    const ranked = picks.map(pick => ({
        ...pick, manager: pick.name, thesis: pick.analysis,
        move: valid(pick) && easternSessionDate(pick.dailySession.asOf) === sessionDate ? pick.dailySession.returnPct : null
    })).sort((a, b) => {
        if (a.move === null) return b.move === null ? a.symbol.localeCompare(b.symbol) : 1;
        if (b.move === null) return -1;
        return b.move - a.move || a.symbol.localeCompare(b.symbol);
    });
    dailyDetails = new Map(ranked.map(pick => [pick.symbol, { ...pick, sessionDate }]));
    renderRankedPicks(chart, ranked, pick => pick.move, {
        sessionDate,
        empty: '',
        history: () => '<div class="daily-pick-history" aria-live="polite"></div>'
    });
    const open = chart.querySelector('details[open]');
    if (open && activePerformanceView === 'daily') loadIntradayChart(open);
}

function initPerformanceViews() {
    const viewport = document.getElementById('performanceViewport');
    const nav = document.getElementById('performanceModes');
    const liveLabel = document.getElementById('performanceActiveLabel');
    const track = viewport?.querySelector('.performance-track');
    const panes = {
        ytd: document.getElementById('ytdPerformance'),
        daily: document.getElementById('daily-performance')
    };
    // A horizontal overflow box was stealing vertical page scrolls, and a settle
    // timer called scrollTo while the browser was still snapping. Track the finger
    // ourselves and let the page keep vertical movement (touch-action: pan-y).
    if (!viewport || !track || !nav || !panes.ytd || !panes.daily) return;
    const order = ['ytd', 'daily'];
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const samples = [];
    let index = order.indexOf(activePerformanceView);
    if (index < 0) index = 0;
    let x = 0;
    let width = 0;
    let gap = 0;
    let frame = 0;
    let animating = false;
    let dragging = false;
    let activePointer = null;
    let axis = null;
    let origin = 0;
    let startX = 0;
    let startY = 0;
    let latestX = 0;
    let dragIndex = 0;
    let interrupted = false;
    let queued = false;
    let lastWidth = -1;
    let wheelAccum = 0;
    let wheelUsed = false;
    let wheelTimer = 0;
    let ready = false;

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    function measure() {
        width = viewport.clientWidth;
        const raw = parseFloat(getComputedStyle(track).columnGap);
        gap = Number.isFinite(raw) ? raw : 0;
    }
    function stride() {
        return Math.max(1, width + gap);
    }
    function resist(delta) {
        const span = Math.max(1, width);
        const sign = Math.sign(delta);
        return sign * span * 0.28 * (1 - Math.exp(-Math.abs(delta) / (span * 0.45)));
    }
    function rubber(next) {
        const min = -(order.length - 1) * stride();
        if (next > 0) return resist(next);
        if (next < min) return min + resist(next - min);
        return next;
    }
    function heightFor(px) {
        const span = stride();
        const pos = clamp(-px / span, 0, order.length - 1);
        const i = Math.min(order.length - 1, Math.floor(pos + 1e-6));
        const f = clamp(pos - i, 0, 1);
        const a = panes[order[i]].offsetHeight;
        const b = panes[order[Math.min(order.length - 1, i + 1)]].offsetHeight;
        if (f < 0.001) return a;
        return Math.round(a + (b - a) * f);
    }
    function apply() {
        track.style.transform = `translate3d(${x}px,0,0)`;
        const height = heightFor(x);
        if (height > 0) viewport.style.height = `${height}px`;
    }
    function paint(mode) {
        if (!panes[mode]) return;
        activePerformanceView = mode;
        viewport.dataset.performanceView = mode;
        nav.querySelectorAll('button').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.performanceView === mode));
        });
        const label = mode === 'ytd' ? 'YTD' : 'Daily';
        if (liveLabel && liveLabel.textContent !== label) liveLabel.textContent = label;
    }
    function settle(mode) {
        paint(mode);
        for (const [key, pane] of Object.entries(panes)) {
            const selected = key === mode;
            pane.inert = !selected;
            pane.setAttribute('aria-hidden', String(!selected));
            if (ready && !selected && pane.contains(document.activeElement)) viewport.focus({ preventScroll: true });
        }
        if (mode === 'daily') {
            const open = panes.daily.querySelector('details[open]');
            if (open) loadIntradayChart(open);
        }
    }
    function cancelAnimation() {
        animating = false;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
    }
    function animateTo(dest, velocity = 0) {
        cancelAnimation();
        const from = x;
        const distance = Math.abs(dest - from);
        if (distance < 0.5 || reducedMotion.matches) {
            x = dest;
            apply();
            settle(order[index]);
            return;
        }
        animating = true;
        const duration = clamp(200 + distance * 0.45 - Math.min(80, Math.abs(velocity) * 50), 200, 440);
        const start = performance.now();
        const step = now => {
            const t = Math.min(1, (now - start) / duration);
            const eased = 1 - (1 - t) ** 3;
            x = from + (dest - from) * eased;
            apply();
            if (t < 1) frame = requestAnimationFrame(step);
            else {
                animating = false;
                frame = 0;
                x = dest;
                apply();
                settle(order[index]);
            }
        };
        frame = requestAnimationFrame(step);
    }
    function nudge(direction) {
        if (reducedMotion.matches) return;
        cancelAnimation();
        const base = -index * stride();
        const peak = direction * Math.min(28, width * 0.07);
        const start = performance.now();
        animating = true;
        const step = now => {
            const t = Math.min(1, (now - start) / 240);
            x = base + peak * Math.sin(t * Math.PI);
            apply();
            if (t < 1) frame = requestAnimationFrame(step);
            else {
                animating = false;
                frame = 0;
                x = base;
                apply();
            }
        };
        frame = requestAnimationFrame(step);
    }
    function goTo(nextIndex, animate = true, velocity = 0) {
        const last = order.length - 1;
        const clamped = clamp(nextIndex, 0, last);
        const dest = -clamped * stride();
        if ((nextIndex < 0 || nextIndex > last) && Math.abs(x - dest) < 1) {
            if (animate) nudge(nextIndex < 0 ? 1 : -1);
            return;
        }
        index = clamped;
        paint(order[index]);
        if (!animate) {
            cancelAnimation();
            x = dest;
            apply();
            settle(order[index]);
            return;
        }
        animateTo(dest, velocity);
    }
    function navigate(mode, animate = false) {
        const next = order.indexOf(mode);
        if (next < 0) return;
        goTo(next, animate);
    }
    function relayout() {
        measure();
        if (!width) return;
        lastWidth = width;
        if (activePointer !== null) {
            activePointer = null;
            axis = null;
            releaseWindow();
        }
        cancelAnimation();
        dragging = false;
        viewport.classList.remove('is-dragging');
        x = -index * stride();
        apply();
        settle(order[index]);
    }
    function releaseWindow() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
    }
    function armSuppressClick() {
        // Suppress the click generated by releasing a drag, never the next tap.
        const clear = () => {
            document.removeEventListener('click', stop, true);
            document.removeEventListener('pointerdown', clear, true);
        };
        const stop = event => {
            clear();
            if (event.detail === 0 || !viewport.contains(event.target)) return;
            event.preventDefault();
            event.stopPropagation();
        };
        document.addEventListener('click', stop, true);
        document.addEventListener('pointerdown', clear, true);
        setTimeout(clear, 450);
    }
    function flushMove() {
        queued = false;
        if (axis !== 'x') return;
        x = rubber(origin + (latestX - startX));
        apply();
        const preview = clamp(Math.round(-x / stride()), 0, order.length - 1);
        if (order[preview] !== activePerformanceView) paint(order[preview]);
    }
    function onMove(event) {
        if (event.pointerId !== activePointer) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        latestX = event.clientX;
        if (!axis) {
            if (Math.hypot(dx, dy) < 8) return;
            // Prefer vertical page scrolling unless the gesture is clearly horizontal.
            axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
            if (axis !== 'x') return;
            dragging = true;
            viewport.classList.add('is-dragging');
            cancelAnimation();
            origin = x;
            for (const pane of Object.values(panes)) {
                pane.inert = false;
                pane.removeAttribute('aria-hidden');
            }
        }
        if (axis !== 'x') return;
        event.preventDefault();
        samples.push({ x: event.clientX, t: event.timeStamp });
        const cutoff = event.timeStamp - 100;
        while (samples.length > 2 && samples[0].t < cutoff) samples.shift();
        if (queued) return;
        queued = true;
        requestAnimationFrame(flushMove);
    }
    function onUp(event) {
        if (event.pointerId !== activePointer) return;
        const wasX = axis === 'x';
        const dx = event.clientX - startX;
        if (wasX) {
            flushMove();
            if (event.type === 'pointerup') armSuppressClick();
        }
        activePointer = null;
        axis = null;
        dragging = false;
        viewport.classList.remove('is-dragging');
        releaseWindow();
        if (!wasX) {
            if (interrupted) goTo(index, !reducedMotion.matches);
            return;
        }
        let velocity = 0;
        if (samples.length >= 2) {
            const first = samples[0];
            const last = samples[samples.length - 1];
            const dt = last.t - first.t;
            if (dt > 0) velocity = clamp((last.x - first.x) / dt, -3.2, 3.2);
        }
        const span = stride();
        let next;
        if (Math.abs(velocity) >= 0.55 && Math.abs(dx) >= 12) next = dragIndex + (velocity < 0 ? 1 : -1);
        else next = Math.round(-(x + velocity * 200) / span);
        next = clamp(next, dragIndex - 1, dragIndex + 1);
        goTo(next, true, velocity);
    }
    function onDown(event) {
        if (event.button !== 0 || activePointer !== null) return;
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('a, button, input, textarea, select, label')) return;
        activePointer = event.pointerId;
        dragIndex = index;
        interrupted = animating;
        if (animating) cancelAnimation();
        origin = x;
        startX = latestX = event.clientX;
        startY = event.clientY;
        axis = null;
        samples.length = 0;
        samples.push({ x: startX, t: event.timeStamp });
        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    }

    viewport.addEventListener('pointerdown', onDown);
    viewport.addEventListener('wheel', event => {
        if (dragging) return;
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(width, 1) : 1;
        let dx = event.deltaX * scale;
        let dy = event.deltaY * scale;
        if (event.shiftKey && Math.abs(dx) < Math.abs(dy)) {
            dx = dy;
            dy = 0;
        }
        if (Math.abs(dx) <= Math.abs(dy)) {
            wheelAccum = 0;
            return;
        }
        event.preventDefault();
        wheelAccum += dx;
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => {
            wheelAccum = 0;
            wheelUsed = false;
        }, 200);
        if (wheelUsed || Math.abs(wheelAccum) < 24) return;
        wheelUsed = true;
        goTo(index + (wheelAccum > 0 ? 1 : -1), true);
    }, { capture: true, passive: false });
    viewport.parentElement?.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (target !== viewport && !nav.contains(target)) return;
        event.preventDefault();
        const next = index + (event.key === 'ArrowRight' ? 1 : -1);
        if (event.repeat && (next < 0 || next >= order.length)) return;
        const fromButton = nav.contains(target);
        goTo(next, true);
        if (fromButton) nav.querySelector(`button[data-performance-view="${order[index]}"]`)?.focus();
    });
    nav.addEventListener('click', event => {
        const button = event.target.closest('button[data-performance-view]');
        if (button) navigate(button.dataset.performanceView, true);
    });
    const followLink = () => {
        if (location.hash === '#daily-performance') navigate('daily');
        else if (location.hash === '#race' || location.hash === '#standings' || location.hash.startsWith('#manager/')) navigate('ytd');
        if (window.scrollX) window.scrollTo(0, window.scrollY);
    };
    window.addEventListener('hashchange', followLink);
    document.getElementById('dailyPerformanceLink')?.addEventListener('click', () => navigate('daily'));
    document.getElementById('dailyRaceRankings')?.addEventListener('toggle', event => {
        if (activePerformanceView === 'daily' && event.target.matches('details[open]')) loadIntradayChart(event.target);
    }, true);
    window.addEventListener('resize', () => {
        if (viewport.clientWidth !== lastWidth) relayout();
    });
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
            if (dragging || animating) return;
            const height = heightFor(x);
            if (height > 0) viewport.style.height = `${height}px`;
        });
        for (const pane of Object.values(panes)) observer.observe(pane);
    }
    for (const pane of Object.values(panes)) pane.hidden = false;
    relayout();
    followLink();
    ready = true;
}

async function loadIntradayChart(detail) {
    const panel = detail.querySelector('.daily-pick-history');
    const pick = dailyDetails.get(detail.dataset.symbol);
    if (!panel || !pick || panel.dataset.loading || panel.dataset.loaded) return;
    const quote = pick.dailySession;
    if (pick.move === null || !Number.isFinite(quote?.previousClose) || quote.previousClose <= 0) {
        panel.innerHTML = '<p class="pick-history-empty">No intraday chart for this session yet.</p>';
        return;
    }

    panel.dataset.loading = 'true';
    panel.innerHTML = '<p class="pick-history-empty">Loading intraday prices…</p>';
    // Fetch again after the early bell instead of reusing a pre-close chart.
    const earlySession = competitionSeason.closedEarlySession();
    const finalQuoteKey = earlySession?.date === pick.sessionDate ? '/after-close/' + quote.asOf : '';
    const key = pick.sessionDate + '/' + pick.symbol + finalQuoteKey;
    let cached = intradayRequests.get(key);
    if (!cached || Date.now() - cached.fetchedAt > 180000) {
        const params = new URLSearchParams({ symbol: pick.symbol, date: pick.sessionDate });
        const promise = fetch(`${API_BASE}/stocks/intraday?${params}`).then(response => {
            if (!response.ok) throw new Error('Intraday chart unavailable');
            return response.json();
        });
        cached = { promise, fetchedAt: Date.now() };
        intradayRequests.set(key, cached);
    }
    try {
        const result = await cached.promise;
        if (!panel.isConnected) return;
        const points = (result.date === pick.sessionDate && Array.isArray(result.points) ? result.points : [])
            .filter(entry => Array.isArray(entry) && Number.isFinite(entry[0]) && entry[0] <= quote.asOf && Number.isFinite(entry[1]))
            .map(([x, price]) => ({ x, value: ((price - quote.previousClose) / quote.previousClose) * 100 }))
            .sort((a, b) => a.x - b.x);
        if (!points.length) {
            panel.innerHTML = '<p class="pick-history-empty">No intraday chart for this session yet.</p>';
            intradayRequests.delete(key);
            return;
        }
        // The provider may stamp its regular closing quote a few seconds after
        // the bell. Plot that price at the bell, not beyond the regular session.
        const quoteAt = Math.min(quote.asOf, competitionSeason.marketClock(quote.asOf).closeAt);
        if (points.at(-1).x === quoteAt) points[points.length - 1].value = pick.move;
        else points.push({ x: quoteAt, value: pick.move });
        const label = `${easternTime.format(points[0].x)} to ${easternTime.format(points.at(-1).x)} ET`;
        panel.innerHTML = `<div class="mobile-race-history">
            <span>ET · dashed line is the previous close</span>
            ${miniReturnPlot(points, `${escapeHtml(pick.symbol)} regular-session price change, ${label}`, { formatX: easternTime.format })}
        </div>`;
        panel.dataset.loaded = 'true';
    } catch {
        if (intradayRequests.get(key) === cached) intradayRequests.delete(key);
        if (panel.isConnected) panel.innerHTML = '<p class="pick-history-empty">Intraday prices are temporarily unavailable. Close and reopen to retry.</p>';
    } finally {
        delete panel.dataset.loading;
    }
}

function getChangeSign(value) {
    return value >= 0 ? '+' : '-';
}

// Utility Functions
function formatPercent(percent) {
    if (percent === null || percent === undefined) return '0.00';
    const abs = Math.abs(Number(percent));
    if (abs >= 100) return abs.toFixed(0);
    if (abs >= 10) return abs.toFixed(1);
    return abs.toFixed(2);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML.replace(/"/g, '&quot;');
}

// Detect the scaffold text from managers.json.example so it never renders as a real thesis
function isPlaceholderAnalysis(text) {
    return typeof text === 'string' && /^your analysis here/i.test(text.trim());
}

function managerLabel(name) {
    const text = escapeHtml(name || '');
    const logo = modelLogo(name);
    return logo ? `<span class="ai-name">${text}${logo}</span>` : text;
}

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Competition drama context (rank changes, weekly moves, days in lead) derived
// from the historical chart series — no extra API calls needed
let dramaContext = null;

function computeDramaContext(chartData, currentData) {
    if (!chartData || !Array.isArray(chartData.data) || chartData.data.length === 0 ||
        !currentData || !Array.isArray(currentData) || currentData.length === 0) {
        return null;
    }

    const weekAgoTs = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const ytdNow = {};
    const nameBySymbol = {};
    currentData.forEach(stock => {
        nameBySymbol[stock.symbol] = stock.name;
        if (stock.changePercent !== null && stock.changePercent !== undefined) {
            ytdNow[stock.symbol] = stock.changePercent;
        }
    });

    // YTD value as of ~1 week ago: last historical point at or before that moment
    const ytdWeekAgo = {};
    chartData.data.forEach(stock => {
        if (!Array.isArray(stock.timestamps) || !Array.isArray(stock.data)) return;
        let value;
        for (let i = 0; i < stock.timestamps.length; i++) {
            if (stock.timestamps[i] <= weekAgoTs) value = stock.data[i];
            else break;
        }
        if (value !== undefined && ytdNow[stock.symbol] !== undefined) {
            ytdWeekAgo[stock.symbol] = value;
        }
    });

    const rankBy = values => Object.keys(values)
        .sort((a, b) => values[b] - values[a])
        .reduce((ranks, symbol, index) => { ranks[symbol] = index + 1; return ranks; }, {});

    const ranksNow = rankBy(ytdNow);
    const ranksWeekAgo = Object.keys(ytdWeekAgo).length >= 2 ? rankBy(ytdWeekAgo) : {};

    // True 1-week return, NOT the difference in YTD percentage points
    // (for a stock up 200% YTD, those two numbers diverge wildly)
    const weeklyMove = {};
    currentData.forEach(stock => {
        if (typeof stock.change1w === 'number') {
            weeklyMove[stock.symbol] = stock.change1w;
        } else if (ytdNow[stock.symbol] !== undefined && ytdWeekAgo[stock.symbol] !== undefined) {
            // Fallback for cached data without change1w: derive from YTD levels
            weeklyMove[stock.symbol] = ((100 + ytdNow[stock.symbol]) / (100 + ytdWeekAgo[stock.symbol]) - 1) * 100;
        }
    });

    let biggestMover = null;
    Object.keys(weeklyMove).forEach(symbol => {
        if (!biggestMover || Math.abs(weeklyMove[symbol]) > Math.abs(biggestMover.move)) {
            biggestMover = { symbol, name: nameBySymbol[symbol], move: weeklyMove[symbol] };
        }
    });

    let biggestComeback = null;
    Object.keys(ranksNow).forEach(symbol => {
        const previousRank = ranksWeekAgo[symbol];
        if (previousRank === undefined) return;
        const climbed = previousRank - ranksNow[symbol];
        if (climbed > 0 && (!biggestComeback || climbed > biggestComeback.rankDelta)) {
            biggestComeback = { symbol, name: nameBySymbol[symbol], rankDelta: climbed };
        }
    });

    // Days in lead: bucket each series to its last value per trading day,
    // then credit that day's leader
    const dailyValues = {};
    chartData.data.forEach(stock => {
        if (!Array.isArray(stock.timestamps) || !Array.isArray(stock.data)) return;
        stock.timestamps.forEach((ts, i) => {
            const dayKey = new Date(ts).toISOString().split('T')[0];
            if (!dailyValues[dayKey]) dailyValues[dayKey] = {};
            dailyValues[dayKey][stock.symbol] = stock.data[i];
        });
    });
    const daysInLead = {};
    Object.values(dailyValues).forEach(values => {
        const symbols = Object.keys(values);
        if (symbols.length < 2) return;
        const dayLeader = symbols.reduce((best, s) => values[s] > values[best] ? s : best, symbols[0]);
        daysInLead[dayLeader] = (daysInLead[dayLeader] || 0) + 1;
    });

    return { ranksNow, ranksWeekAgo, weeklyMove, daysInLead, biggestMover, biggestComeback, nameBySymbol };
}

function updateDramaContext(chartData, currentData) {
    dramaContext = computeDramaContext(chartData, currentData);
    renderWeeklyRecap(dramaContext, currentData);
}

// Weekly recap shown under the header: up to three short insights
function renderWeeklyRecap(context, currentData) {
    const recap = document.getElementById('weeklyRecap');
    const list = document.getElementById('weekBriefItems');
    if (!recap || !list) return;

    if (!context || !currentData || !Array.isArray(currentData)) {
        recap.hidden = true;
        return;
    }

    const pickLabel = ({ name, symbol }) => name && symbol ? `${name} (${symbol})` : name || symbol;
    const insights = [];
    const sorted = [...currentData]
        .filter(s => s.changePercent !== null && s.changePercent !== undefined)
        .sort((a, b) => b.changePercent - a.changePercent);

    // 1. Biggest mover of the week
    if (context.biggestMover) {
        const mover = context.biggestMover;
        insights.push({ label: 'Biggest move', text: `${pickLabel(mover)}: ${formatSignedPercentValue(mover.move)} over 7 days` });
    }

    // 2. Top-3 takeover, falling back to the biggest comeback anywhere in the field
    let rankInsight = null;
    for (let rank = 1; rank <= Math.min(3, sorted.length); rank++) {
        const stock = sorted[rank - 1];
        const previousRank = context.ranksWeekAgo[stock.symbol];
        if (previousRank !== undefined && previousRank > rank) {
            const displaced = Object.keys(context.ranksWeekAgo)
                .find(s => context.ranksWeekAgo[s] === rank && context.ranksNow[s] > rank);
            const overtaken = displaced ? pickLabel({ name: context.nameBySymbol[displaced], symbol: displaced }) : null;
            rankInsight = overtaken
                ? `${pickLabel(stock)}: up to #${rank}, ahead of ${overtaken}`
                : `${pickLabel(stock)}: up to #${rank}`;
            break;
        }
    }
    if (!rankInsight && context.biggestComeback) {
        const comeback = context.biggestComeback;
        const newRank = context.ranksNow[comeback.symbol];
        rankInsight = `${pickLabel(comeback)}: up ${comeback.rankDelta} place${comeback.rankDelta === 1 ? '' : 's'} to #${newRank}`;
    }
    if (rankInsight) insights.push({ label: 'Rank change', text: rankInsight });

    // 3. Leader's grip on first place
    if (sorted.length > 0) {
        const leader = sorted[0];
        const leadDays = context.daysInLead ? context.daysInLead[leader.symbol] : null;
        const totalDays = context.daysInLead
            ? Object.values(context.daysInLead).reduce((a, b) => a + b, 0)
            : 0;
        if (leadDays && totalDays > 0) {
            insights.push({ label: 'Season leader', text: `${pickLabel(leader)}: first on ${leadDays} of ${totalDays} trading days` });
        } else {
            insights.push({ label: 'Season leader', text: `${pickLabel(leader)}: currently first` });
        }
    }

    // 4. Fallback: tightest battle between adjacent ranks
    if (insights.length < 3 && sorted.length >= 2) {
        let tightest = null;
        for (let i = 1; i < sorted.length; i++) {
            const gap = sorted[i - 1].changePercent - sorted[i].changePercent;
            if (!tightest || gap < tightest.gap) {
                tightest = { gap, upper: i, lower: i + 1 };
            }
        }
        if (tightest) {
            const upper = pickLabel(sorted[tightest.upper - 1]), lower = pickLabel(sorted[tightest.lower - 1]);
            insights.push({ label: 'Closest race', text: `#${tightest.upper} ${upper} and #${tightest.lower} ${lower}: ${tightest.gap.toFixed(1)} pts apart` });
        }
    }

    if (insights.length === 0) {
        recap.hidden = true;
        return;
    }

    list.innerHTML = insights.slice(0, 3)
        .map(({ label, text }) => `<li class="week-brief-item"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(text)}.</span></li>`)
        .join('');
    recap.hidden = false;
}

// Keep older shared manager links opening the matching pick in Performance.
let hashScrollDone = false;

function applyHashRoute(allowScroll) {
    const match = location.hash.match(/^#manager\/(.+)$/);
    if (!match) return false;
    let name;
    try { name = decodeURIComponent(match[1]).toLowerCase(); } catch { return false; }

    const row = [...document.querySelectorAll('#ytdRaceRankings details')].find(el => el.dataset.manager === name);
    if (!row) return false;
    row.open = true;
    if (allowScroll) requestAnimationFrame(() => row.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' }));
    return true;
}

window.addEventListener('hashchange', () => {
    hashScrollDone = applyHashRoute(true);
});

function hasChartHistory(history) {
    return Array.isArray(history?.data) && history.data.some(pick => Array.isArray(pick?.data) && pick.data.some(Number.isFinite));
}

function setYtdHistoryNote(text) {
    const note = document.getElementById('ytdHistoryNote');
    if (!note) return;
    note.textContent = text;
    note.hidden = !text;
}

function showYtdFallback(currentData) {
    const ranked = (Array.isArray(currentData) ? currentData : []).filter(pick => pick && pick.symbol)
        .map(pick => ({ ...pick, manager: pick.name, thesis: pick.analysis }))
        .sort((a, b) => (b.changePercent ?? -Infinity) - (a.changePercent ?? -Infinity));
    setYtdHistoryNote(ytdHistoryFailed ? 'YTD price history is temporarily unavailable. Current returns are shown below when available.' : 'Loading YTD price history…');
    renderRankedPicks(document.getElementById('ytdRaceRankings'), ranked,
        pick => Number.isFinite(pick.changePercent) ? pick.changePercent : null, {
            empty: '',
            history: () => '<p class="pick-history-empty">YTD price history is not available yet.</p>'
        });
    if (!hashScrollDone && applyHashRoute(true)) hashScrollDone = true;
}

// Load and render performance chart
async function loadChart() {
    try {
        // Check cache first
        const cachedChartData = getCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp);
        const cachedCurrentData = getCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp);
        
        if (hasChartHistory(cachedChartData) && cachedCurrentData) {
            console.log('Using cached chart data');
            window.lastChartData = cachedChartData;
            window.lastLeaderboardData = cachedCurrentData;
            updateDramaContext(cachedChartData, cachedCurrentData);
            renderYtdPerformance(cachedChartData, cachedCurrentData);
            renderCompetitionSummary(cachedCurrentData);

            // Fetch fresh data in background (don't wait for it)
            fetchChartInBackground();
            return;
        }
        
        // No valid cache, fetch from API
        await fetchChartData();
    } catch (error) {
        console.error('Error loading chart:', error);
        // Try to use cached data even if expired
        const cachedChartData = getCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp);
        const cachedCurrentData = getCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp);
        
        if (hasChartHistory(cachedChartData) && cachedCurrentData) {
            console.log('Using expired cached data due to error');
            window.lastChartData = cachedChartData;
            window.lastLeaderboardData = cachedCurrentData;
            updateDramaContext(cachedChartData, cachedCurrentData);
            renderYtdPerformance(cachedChartData, cachedCurrentData);
            renderCompetitionSummary(cachedCurrentData);
            return;
        }

        ytdHistoryFailed = true;
        showYtdFallback(window.lastLeaderboardData);
    }
}

async function fetchChartData() {
    const url = `${API_BASE}/stocks/monthly`;
    console.log('Fetching chart data from API:', url);
    
    const response = await fetch(url);
    
    if (!response.ok) {
        const errorText = await response.text();
        console.error('Chart API error:', response.status, errorText);
        // If it's a 503, the API couldn't get data - show error message
        if (response.status === 503) {
            try {
                const errorData = JSON.parse(errorText);
                throw new Error(errorData.error || 'Service temporarily unavailable');
            } catch (e) {
                throw new Error('Service temporarily unavailable. Please try again later.');
            }
        }
        throw new Error(`API error: ${response.status}`);
    }
    
    const chartData = await response.json();
    
    // Validate that we have actual data
    if (!hasChartHistory(chartData)) throw new Error('No valid chart data available');
    console.log('Chart data received:', chartData);
    
    // Fetch current stock data to get accurate YTD percentages
    let currentData = window.lastLeaderboardData;
    try {
        const currentResponse = await fetch(`${API_BASE}/stocks/current`);
        if (currentResponse.ok) currentData = await currentResponse.json();
    } catch { /* Historical returns can still be drawn without a fresh close. */ }
    
    // Cache the data
    setCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp, chartData);
    // Current data is already cached by loadLeaderboard, but update it if we got fresh data
    if (currentData && Array.isArray(currentData) && currentData.length > 0) {
        setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, currentData);
    }
    
    // Store data for theme switching
    window.lastChartData = chartData;
    window.lastLeaderboardData = currentData;

    // Render the charts
    updateDramaContext(chartData, currentData);
    renderYtdPerformance(chartData, currentData);
    renderCompetitionSummary(currentData);
}

async function fetchChartInBackground() {
    // Silently fetch fresh data in background
    try {
        const url = `${API_BASE}/stocks/monthly`;
        const response = await fetch(url);
        if (response.ok) {
            const chartData = await response.json();
            if (!hasChartHistory(chartData)) return;
            const currentResponse = await fetch(`${API_BASE}/stocks/current`);
            if (currentResponse.ok) {
                const currentData = await currentResponse.json();
                setCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp, chartData);
                setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, currentData);
                
                // Update leaderboard display with fresh data

                // Re-render charts with fresh data
                window.lastChartData = chartData;
                window.lastLeaderboardData = currentData;
                updateDramaContext(chartData, currentData);
                renderYtdPerformance(chartData, currentData);
                renderCompetitionSummary(currentData);
                
                console.log('Background refresh: chart and leaderboard data updated');
            }
        }
    } catch (error) {
        console.log('Background refresh failed (non-critical):', error.message);
    }
}

function renderYtdPerformance(chartData, currentData) {
    // Create a map of symbol to YTD percentage for quick lookup
    const ytdMap = {};
    const picksBySymbol = new Map();
    if (currentData && Array.isArray(currentData)) {
        currentData.forEach(stock => {
            ytdMap[stock.symbol] = stock.changePercent;
            picksBySymbol.set(stock.symbol, stock);
        });
    }
    // Validate chartData
    if (!hasChartHistory(chartData)) {
        ytdHistoryFailed = true;
        showYtdFallback(currentData);
        return;
    }

    // Get labels from backend
    const labels = chartData.months || [];
    
    // Calculate dates for all data points (constant time frame)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentYear = competitionSeason.year;
    const firstTradingDay = competitionSeason.firstTradingDay();
    const dates = [];
    const isTradingDay = competitionSeason.isTradingDay;

    // Helper function to parse label (e.g., "Jan 2" or "Jan")
    const parseLabel = (label) => {
        const parts = label.trim().split(/\s+/);
        const monthName = parts[0];
        const day = parts.length > 1 ? parseInt(parts[1]) : null;
        const monthIndex = monthNames.indexOf(monthName);
        return { monthIndex, day, monthName };
    };
    
    // Calculate daily data count
    const baselineCount = 1;
    const dataLengths = chartData.data.map(d => (d.data || []).length);
    const maxDataPoints = dataLengths.length > 0 ? Math.max(...dataLengths) : 0;
    
    // Early return if there's no data to render
    if (maxDataPoints === 0) {
        console.warn('No data points available for chart rendering', {
            chartData: chartData,
            dataLengths: dataLengths
        });
        return;
    }
    
    // Check if labels contain specific days (e.g., "Jan 2") or just months (e.g., "Jan")
    const hasSpecificDays = labels.length > 0 && labels[0].includes(' ');
    
    if (hasSpecificDays) {
        // Labels contain specific days - parse them directly
        // Structure: baseline + daily data points for each label
        // We need (maxDataPoints - 1) dates after baseline
        const datesNeeded = maxDataPoints - 1;
        
        if (labels.length >= datesNeeded) {
            // We have enough labels, use them directly (but filter out weekends/holidays)
            for (let i = 0; i < datesNeeded; i++) {
                const { monthIndex, day } = parseLabel(labels[i]);
                if (monthIndex !== -1 && day !== null) {
                    const date = new Date(currentYear, monthIndex, day);
                    // Only add if it's a trading day
                    if (isTradingDay(date)) {
                        dates.push(date);
                    }
                }
            }
        } else {
            // We have fewer labels than needed, use labels and fill remaining
            let startDate = firstTradingDay; // Default to first trading day
            
            // Try to parse the first label to get a starting date
            if (labels.length > 0) {
                const firstLabel = parseLabel(labels[0]);
                if (firstLabel.monthIndex !== -1 && firstLabel.day !== null) {
                    const parsedDate = new Date(currentYear, firstLabel.monthIndex, firstLabel.day);
                    if (!isNaN(parsedDate.getTime()) && isTradingDay(parsedDate)) {
                        startDate = parsedDate;
                    }
                }
            }
            
            // Add dates starting from startDate, only trading days, up to today
            const today = new Date();
            today.setHours(23, 59, 59, 999);
            let currentDate = new Date(startDate);
            
            // Make sure we start from a valid trading day
            while (!isTradingDay(currentDate) && currentDate <= today && dates.length < maxDataPoints) {
                currentDate.setDate(currentDate.getDate() + 1);
            }
            
            // Generate dates up to maxDataPoints or today, whichever comes first
            let attempts = 0;
            const maxAttempts = 500; // Prevent infinite loop
            while (dates.length < maxDataPoints && currentDate <= today && attempts < maxAttempts) {
                if (isTradingDay(currentDate)) {
                    const date = new Date(currentDate);
                    if (!isNaN(date.getTime())) {
                        dates.push(date);
                    }
                }
                currentDate.setDate(currentDate.getDate() + 1);
                attempts++;
            }
            
            // If we still don't have enough dates and we've reached today, continue into the future
            // (but only up to a reasonable limit)
            if (dates.length < maxDataPoints && attempts < maxAttempts) {
                const futureLimit = new Date(today);
                futureLimit.setDate(futureLimit.getDate() + 30); // Allow up to 30 days in future
                while (dates.length < maxDataPoints && currentDate <= futureLimit && attempts < maxAttempts) {
                    if (isTradingDay(currentDate)) {
                        const date = new Date(currentDate);
                        if (!isNaN(date.getTime())) {
                            dates.push(date);
                        }
                    }
                    currentDate.setDate(currentDate.getDate() + 1);
                    attempts++;
                }
            }
        }
    } else {
        // Labels are just months - use month-end dates
        // But exclude the last month's month-end if we have daily data for it
        const lastMonthName = labels.length > 0 ? labels[labels.length - 1] : null;
        const { monthIndex: lastMonthIndex } = lastMonthName ? parseLabel(lastMonthName) : { monthIndex: -1 };
        
        // Calculate daily data count first to determine if we need to exclude last month-end
        const monthEndCount = labels.length;
        const dailyDataCount = maxDataPoints - baselineCount - monthEndCount;
        const hasDailyDataForLastMonth = dailyDataCount > 0;
        
        // Add month-end dates, but exclude the last month if we have daily data for it
        for (let i = 0; i < labels.length; i++) {
            const { monthIndex } = parseLabel(labels[i]);
            if (monthIndex !== -1) {
                // Skip the last month's month-end if we have daily data for it
                if (hasDailyDataForLastMonth && i === labels.length - 1 && monthIndex === lastMonthIndex) {
                    continue; // Skip adding month-end date for the last month
                }
                const lastDay = new Date(currentYear, monthIndex + 1, 0).getDate();
                dates.push(new Date(currentYear, monthIndex, lastDay));
            }
        }
        
        // Add daily dates for current month (if we have daily data)
        if (dailyDataCount > 0 && labels.length > 0 && lastMonthIndex !== -1 && lastMonthIndex >= 0 && lastMonthIndex < 12) {
            // Start from the first trading day of the month
            // Jan 1, 2026 is a holiday, so first trading day is Jan 2
            const firstDay = lastMonthIndex === 0 ? firstTradingDay.getDate() : 1;
            for (let i = 0; i < dailyDataCount; i++) {
                const day = firstDay + i;
                // Ensure day is valid (not exceeding month length)
                const date = new Date(currentYear, lastMonthIndex, day);
                if (!isNaN(date.getTime())) {
                    dates.push(date);
                } else {
                    console.warn(`Invalid date created: ${currentYear}-${lastMonthIndex + 1}-${day}`);
                }
            }
        }
    }
    
    // Ensure we have dates for all data points (only trading days)
    while (dates.length < maxDataPoints && dates.length > 0) {
        const lastDate = new Date(dates[dates.length - 1]);
        if (isNaN(lastDate.getTime())) {
            console.error('Invalid last date in dates array');
            break;
        }
        lastDate.setDate(lastDate.getDate() + 1);
        // Only add if it's a trading day
        let attempts = 0;
        const maxAttempts = 365; // Prevent infinite loop
        while (!isTradingDay(lastDate) && dates.length < maxDataPoints && attempts < maxAttempts) {
            lastDate.setDate(lastDate.getDate() + 1);
            attempts++;
        }
        if (dates.length < maxDataPoints && attempts < maxAttempts) {
            const newDate = new Date(lastDate);
            if (!isNaN(newDate.getTime())) {
                dates.push(newDate);
            } else {
                console.error('Created invalid date:', lastDate);
                break;
            }
        } else {
            break; // Prevent infinite loop
        }
    }
    
    // Trim to exact number of data points
    if (dates.length > maxDataPoints) {
        dates.length = maxDataPoints;
    }
    
    // Filter out invalid dates
    let validDates = dates.filter(d => {
        if (!(d instanceof Date)) return false;
        const time = d.getTime();
        return !isNaN(time) && isFinite(time);
    });
    
    // Absolute fallback: if we somehow still have no valid dates, synthesize a
    // continuous sequence of trading days starting from the first trading day.
    // This guarantees the chart will render even if labels/timestamps are odd.
    if (validDates.length === 0 && maxDataPoints > 0) {
        console.warn('No valid dates generated, using synthetic trading-day sequence', {
            maxDataPoints,
            originalDatesCount: dates.length,
            labels,
            hasSpecificDays
        });
        
        const syntheticDates = [];
        let currentDate = new Date(firstTradingDay);
        let attempts = 0;
        const maxAttempts = maxDataPoints * 10; // plenty of room while still bounded
        
        while (syntheticDates.length < maxDataPoints && attempts < maxAttempts) {
            if (isTradingDay(currentDate)) {
                const d = new Date(currentDate);
                if (!isNaN(d.getTime())) {
                    syntheticDates.push(d);
                }
            }
            currentDate.setDate(currentDate.getDate() + 1);
            attempts++;
        }
        
        if (syntheticDates.length === 0) {
            console.error('Failed to generate synthetic dates for chart', {
                maxDataPoints,
                attempts
            });
            return;
        }
        
        validDates = syntheticDates;
    }
    
    // Use valid (or synthetic) dates
    dates.length = 0;
    dates.push(...validDates);
    
    // Debug: log date calculation (only after we know dates are valid)
    try {
        console.log('Date calculation:', {
            maxDataPoints,
            datesCount: dates.length,
            firstDate: dates[0] ? dates[0].toISOString() : 'N/A',
            lastDate: dates[dates.length - 1] ? dates[dates.length - 1].toISOString() : 'N/A',
            labels,
            hasSpecificDays,
            dates: dates.map(d => d.toISOString().split('T')[0])
        });
    } catch (error) {
        console.error('Error logging dates:', error, {
            datesCount: dates.length,
            firstDate: dates[0],
            lastDate: dates[dates.length - 1]
        });
    }
    
    // Ensure we have exactly maxDataPoints dates (only trading days)
    if (dates.length !== maxDataPoints) {
        console.warn(`Date count mismatch: expected ${maxDataPoints}, got ${dates.length}`);
        // Fill or trim to match (only trading days)
        while (dates.length < maxDataPoints && dates.length > 0) {
            const lastDate = new Date(dates[dates.length - 1]);
            lastDate.setDate(lastDate.getDate() + 1);
            // Only add if it's a trading day
            while (!isTradingDay(lastDate) && dates.length < maxDataPoints) {
                lastDate.setDate(lastDate.getDate() + 1);
            }
            if (dates.length < maxDataPoints) {
                dates.push(new Date(lastDate));
            }
        }
        if (dates.length > maxDataPoints) {
            dates.length = maxDataPoints;
        }
    }
    
    // Create a mapping of timestamps to sequential trading day indices
    // This will compress weekends so Friday flows directly into Monday
    const today = new Date();
    today.setHours(23, 59, 59, 999); // End of today
    const todayTimestamp = today.getTime();
    
    const allUniqueTimestamps = [];
    chartData.data.forEach(stock => {
        const timestamps = stock.timestamps || [];
        timestamps.forEach((ts, idx) => {
            // Only include timestamps from Jan 2, 2026 up to today (no future dates)
            if (ts && ts >= firstTradingDay.getTime() && ts <= todayTimestamp && !allUniqueTimestamps.includes(ts)) {
                allUniqueTimestamps.push(ts);
            }
        });
    });
    // Note: we intentionally do NOT merge the synthetic `dates` array here.
    // Using only actual API timestamps keeps every x-axis index evenly spaced.
    // Sort timestamps and create index mapping (only up to today)
    allUniqueTimestamps.sort((a, b) => a - b);
    // Only use actual data timestamps (no synthetic dates) so every index
    // represents one real data point, giving a consistent x-axis scale.
    const filteredTimestamps = allUniqueTimestamps.filter(ts => ts <= todayTimestamp);
    const timestampToIndex = new Map();
    filteredTimestamps.forEach((ts, idx) => {
        timestampToIndex.set(ts, idx);
    });

    // Create label mapping from trading day indices to dates (only up to today)
    const indexToDateLabel = new Map();
    filteredTimestamps.forEach((ts, idx) => {
        const date = new Date(ts);
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        indexToDateLabel.set(idx, `${monthNames[date.getUTCMonth()]} ${date.getUTCDate()}`);
    });
    
    const seriesByPick = chartData.data.map(stock => {
        const data = stock.data || [];
        const timestamps = stock.timestamps || [];
        
        // Get the symbol to look up current YTD
        const symbol = stock.symbol;
        const currentYTD = ytdMap[symbol];
        
        // Use timestamps from API if available, otherwise fall back to calculated dates
        // Filter out any data points before Jan 2, 2026
        const firstTradingDayTimestamp = firstTradingDay.getTime();
        const timeData = data.map((value, idx) => {
            let timestamp;
            if (timestamps.length > idx && timestamps[idx]) {
                timestamp = timestamps[idx];
            } else {
                const date = dates[idx] || dates[0] || firstTradingDay;
                timestamp = date.getTime();
            }
            
            // Skip data points before Jan 2, 2026 or after today
            if (timestamp < firstTradingDayTimestamp || timestamp > todayTimestamp) {
                return null;
            }
            
            // Map timestamp to sequential trading day index (compresses weekends)
            // Only process timestamps up to today
            if (timestamp > todayTimestamp) {
                return null;
            }
            
            let tradingDayIndex = timestampToIndex.get(timestamp);
            if (tradingDayIndex === undefined) {
                // If timestamp not in map, add it (but only if it's not in the future)
                if (timestamp <= todayTimestamp && !allUniqueTimestamps.includes(timestamp)) {
                    allUniqueTimestamps.push(timestamp);
                    allUniqueTimestamps.sort((a, b) => a - b);
                    // Rebuild maps, filtering out future dates
                    timestampToIndex.clear();
                    indexToDateLabel.clear();
                    allUniqueTimestamps.forEach((ts, i) => {
                        // Only include timestamps up to today
                        if (ts <= todayTimestamp) {
                            timestampToIndex.set(ts, i);
                            const date = new Date(ts);
                            const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                            indexToDateLabel.set(i, `${monthNames[date.getUTCMonth()]} ${date.getUTCDate()}`);
                        }
                    });
                    tradingDayIndex = timestampToIndex.get(timestamp);
                }
                if (tradingDayIndex === undefined) {
                    return null;
                }
            }
            
            // For the last data point, always use current YTD from leaderboard to ensure accuracy
            // This ensures chart labels match leaderboard YTD values
            let yValue = value;
            if (idx === data.length - 1 && currentYTD !== null && currentYTD !== undefined) {
                yValue = currentYTD;
            }
            
            if (!Number.isFinite(yValue)) return null;
            return {
                x: tradingDayIndex,
                rawReturn: yValue
            };
        }).filter(point => point !== null); // Remove null entries
        
        return { manager: stock.name, symbol, data: timeData };
    }).filter(series => series.data.length);

    const lastReturn = series => {
        const reported = ytdMap[series.symbol];
        return Number.isFinite(reported) ? reported : series.data.at(-1)?.rawReturn ?? null;
    };
    const plottedSymbols = new Set(seriesByPick.map(series => series.symbol));
    const unplotted = [...picksBySymbol.values()].filter(pick => !plottedSymbols.has(pick.symbol))
        .map(pick => ({ symbol: pick.symbol, manager: pick.name, data: [] }));
    const ranked = [...seriesByPick, ...unplotted]
        .sort((a, b) => (lastReturn(b) ?? -Infinity) - (lastReturn(a) ?? -Infinity));
    ranked.forEach(series => { series.thesis = picksBySymbol.get(series.symbol)?.analysis; });

    ytdHistoryFailed = false;
    setYtdHistoryNote('');
    renderRankedPicks(document.getElementById('ytdRaceRankings'), ranked, lastReturn, {
        empty: 'Waiting for price history.',
        history: series => ytdPickHistory(series, indexToDateLabel)
    });
    if (!hashScrollDone && applyHashRoute(true)) hashScrollDone = true;
}

function ytdPickHistory(series, labels) {
    const values = series.data
        .filter(point => Number.isFinite(point.x) && Number.isFinite(point.rawReturn))
        .map(point => ({ x: point.x, value: point.rawReturn }))
        .sort((a, b) => a.x - b.x);
    if (!values.length) return '<p class="pick-history-empty">Price history isn’t available yet.</p>';
    const start = labels.get(values[0].x), end = labels.get(values[values.length - 1].x);
    const dates = start && end ? (start === end ? start : start + ' to ' + end) : 'Season to date';
    return `<div class="mobile-race-history">
        <span>Year to date · dashed line is 0%</span>
        ${miniReturnPlot(values, `${escapeHtml(series.symbol)} year-to-date price history, ${escapeHtml(dates)}`, { formatX: x => labels.get(x) })}
    </div>`;
}

let performanceBenchmarks = [];
let refreshYtdRows;

function comparisonRows(picks, getReturn, daily, sessionDate) {
    const rows = picks.map(pick => ({
        pick, value: getReturn(pick), kind: isAiManager(pick.manager) ? 'ai' : 'human'
    }));
    for (const index of performanceBenchmarks) {
        const session = index.dailySession;
        if (daily && (!sessionDate ||
            !Number.isFinite(session?.asOf) || easternSessionDate(session.asOf) !== sessionDate)) continue;
        const value = daily ? session.returnPct : index.changePercent;
        if (!Number.isFinite(value)) continue;
        const { symbol } = index;
        rows.push({ pick: { symbol, manager: 'Benchmark' }, value, kind: 'benchmark' });
    }
    return rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
}

function renderRankedPicks(element, ranked, getReturn, options) {
    const { empty, history, sessionDate } = options;
    const daily = element.id === 'dailyRaceRankings';
    if (!daily) refreshYtdRows = () => renderRankedPicks(element, ranked, getReturn, options);
    const openPick = element.querySelector('details[open]')?.dataset.symbol;
    if (!ranked.length) {
        element.textContent = empty;
        return;
    }
    const field = comparisonRows(ranked, getReturn, daily, sessionDate);
    const bound = Math.max(1, ...field.map(row => Math.abs(row.value ?? 0)));
    const group = element.id + '-history';
    const rows = field.map(({ pick: series, value, kind }) => {
        const ticker = escapeHtml(series.symbol);
        const delta = (value ?? 0) / bound * 50;
        const color = value < 0 ? 'loss' : 'gain';
        const badge = kind === 'ai' ? '<small class="model-tag">AI</small>' : '';
        const body = `
            <span class="mobile-race-identity"><span class="mobile-race-ticker">${ticker}${badge}</span><span class="mobile-race-manager">${managerLabel(series.manager)}</span></span>
            <span class="mobile-race-track" aria-hidden="true"><i class="${color}" style="--bar-start:${50 + Math.min(0, delta)}%;--bar-width:${Math.abs(delta)}%"></i></span>
            <strong class="${color}">${formatSignedPercentValue(value, 2)}</strong>`;
        if (kind === 'benchmark') return `<li class="race-reference">${body}</li>`;
        const open = series.symbol === openPick ? ' open' : '';
        return `<li class="race-${kind}"><details name="${group}" data-symbol="${ticker}" data-manager="${escapeHtml(String(series.manager || '').toLowerCase())}"${open}>
            <summary>${body}<span class="mobile-race-chevron" aria-hidden="true"></span></summary>
            ${history(series)}
            ${renderPickThesis(series.thesis)}
        </details></li>`;
    }).join('');
    const legend = field.some(row => row.kind === 'ai')
        ? '<div class="race-key"><span class="ai-key">AI picks</span></div>' : '';
    element.innerHTML = `${legend}<ol role="list" style="--bar-zero:50%">${rows}</ol>`;
}

function renderPickThesis(thesis) {
    const hasThesis = typeof thesis === 'string' && thesis.trim() && !isPlaceholderAnalysis(thesis);
    return `<div class="pick-thesis"><h3>Thesis</h3><p>${hasThesis ? escapeHtml(thesis.trim()) : 'No thesis submitted yet.'}</p></div>`;
}

function formatSignedPercentValue(value, decimals = 1) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '-';
    const number = Number(value);
    return `${number >= 0 ? '+' : ''}${number.toFixed(decimals)}%`;
}


// Choose the closest three-pick contest for a podium spot on first load.
// Keep the chosen place across quote refreshes, even if the managers change.
function initialSpreadIndex(picks) {
    let closest = 0;
    const gap = i => picks[i].changePercent - picks[i + 2].changePercent;
    for (let i = 1; i <= 2 && i + 2 < picks.length; i++) {
        if (gap(i) < gap(closest)) closest = i;
    }
    return closest;
}

function spreadOrdinal(n) {
    const ending = n % 100;
    const suffix = ending >= 11 && ending <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th';
    return n + suffix;
}

// Keep the two or three highlighted dots on their axis. Only separate
// markers that would overlap, leaving the return data untouched.
function spreadMarkers(xs, gap, width) {
    const span = (xs.length - 1) * gap;
    const end = xs[xs.length - 1];
    if (end - xs[0] < span) {
        const start = Math.max(7, Math.min(width - 7 - span, (xs[0] + end - span) / 2));
        return xs.map((_, i) => start + i * gap);
    }
    if (xs.length === 3) xs[1] = Math.min(end - gap, Math.max(xs[0] + gap, xs[1]));
    return xs;
}

function spreadPlot(picks, group, width) {
    const compact = width < 440;
    const low = picks[picks.length - 1].changePercent;
    const high = picks[0].changePercent;
    const scale = (value, min, max, inset) => max === min ? width / 2 :
        inset + (width - 2 * inset) * (value - min) / (max - min);
    const fullX = pick => scale(pick.changePercent, low, high, 7);
    const active = spreadMarkers(group.map(fullX), 8, width);
    const tracks = [];
    const points = picks.map(pick => {
        const index = group.indexOf(pick);
        if (index >= 0) return { x: active[index], row: 0, selected: true };
        const x = fullX(pick);
        const crowded = active.some(mark => Math.abs(mark - x) < 8);
        let row = crowded ? 1 : 0;
        while (tracks[row] !== undefined && tracks[row] - x < 8) row++;
        tracks[row] = x;
        return { x, row, selected: false };
    });
    const rowGap = Math.min(8, 36 / Math.max(1, tracks.length - 1));
    const top = 9 + Math.max(24, (tracks.length - 1) * rowGap);
    const base = top + (compact ? 83 : 101);
    const height = base + 27;
    const from = active[0] - 6;
    const to = active[active.length - 1] + 6;
    const inset = width / (2 * group.length);
    const centers = group.map((_, i) => (2 * i + 1) * inset);
    const tied = group[0].changePercent === group[group.length - 1].changePercent;
    const xs = spreadMarkers(group.map(p => scale(p.changePercent, group[0].changePercent,
        group[group.length - 1].changePercent, inset)), 16, width);
    const left = xs[0], right = xs[xs.length - 1];
    const parts = [`
        <svg viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id="spreadZoom" x2="0" y2="1">
                    <stop stop-color="var(--color-positive)" stop-opacity=".17"/>
                    <stop offset="1" stop-color="var(--color-positive)" stop-opacity=".035"/>
                </linearGradient>
            </defs>
            <path class="spread-rule" d="M7 ${top}H${width - 7}"/>
            <rect x="${from}" y="2" width="${to - from}" height="${top + 5}" rx="3" class="spread-window"/>
            <path fill="url(#spreadZoom)" d="M${from} ${top + 7}H${to}L${right} ${base}H${left}Z"/>`];
    // Draw selected marks last, including when the entire field is tied.
    for (const point of points.sort((a, b) => a.selected - b.selected)) {
        parts.push(`<circle class="${point.selected ? 'spread-active' : 'spread-field'}"
            cx="${point.x}" cy="${top - rowGap * point.row}" r="${point.selected ? 3.5 : 2.7}"/>`);
    }
    parts.push(`<path class="spread-rule" d="M${left} ${base}H${right}"/>`);
    group.forEach((pick, i) => {
        const x = xs[i];
        const last = i === group.length - 1;
        const y = base;
        if (Math.abs(x - centers[i]) > 0.5) {
            parts.push(`<path class="spread-guide" d="M${x} ${y}L${centers[i]} ${height - 2}"/>`);
        }
        if (last) parts.push(`<circle class="spread-window" cx="${x}" cy="${y}" r="11"/>`);
        parts.push(`<circle class="spread-point${last ? ' spread-active' : ''}" cx="${x}" cy="${y}" r="${last ? 6 : 5}"/>`);
        if (!last) {
            const gap = group[i + 1].changePercent - pick.changePercent;
            const mid = (x + xs[i + 1]) / 2;
            const narrow = xs[i + 1] - x < 64;
            const labelX = tied ? (centers[i] + centers[i + 1]) / 2 :
                Math.max(40, Math.min(width - 40, mid));
            const labelY = base - (narrow ? 32 : 15);
            if (narrow && !tied) parts.push(`<path class="spread-guide" d="M${mid} ${labelY + 5}V${base - 10}"/>`);
            const label = gap === 0 ? 'Tie' : gap < .005 ? '&lt;0.01 pts' : gap.toFixed(2) + ' pts';
            parts.push(`<text x="${labelX}" y="${labelY}" text-anchor="middle">${label}</text>`);
        }
    });
    return parts.join('') + '</svg>';
}

function returnSpreadGeometry(picks) {
    const high = Math.max(0, ...picks.map(pick => pick.changePercent));
    const low = Math.min(0, ...picks.map(pick => pick.changePercent));
    const scale = high === low ? 0 : 164 / (high - low);
    const zero = scale === 0 ? 128 : 50 - low * scale;
    return { zero, radius: value => zero + value * scale };
}

function renderReturnWheel(container, picks) {
    container.hidden = !picks.length;
    if (!picks.length) {
        container.replaceChildren();
        return;
    }
    const first = picks[0], last = picks[picks.length - 1];
    const { zero, radius } = returnSpreadGeometry(picks);
    const step = 2 * Math.PI / picks.length;
    const gap = Math.min(0.035, step * 0.16);
    const fmt = number => number.toFixed(2);
    const point = (r, angle) => `${fmt(290 + r * Math.cos(angle))} ${fmt(290 + r * Math.sin(angle))}`;
    const colors = value => value > 0 ? 'gain' : value < 0 ? 'loss' : 'flat';
    const segments = [], guides = [], labels = [];
    picks.forEach((pick, index) => {
        const value = pick.changePercent, ticker = escapeHtml(pick.symbol);
        const start = -Math.PI / 2 + index * step + gap / 2;
        const end = start + step - gap, mid = (start + end) / 2;
        const large = end - start > Math.PI ? 1 : 0;
        const inner = Math.min(zero, radius(value)), outer = Math.max(zero, radius(value));
        const tip = `<title>${ticker}: ${formatSignedPercentValue(value, 2)} YTD</title>`;
        if (value !== 0) {
            segments.push(`<path class="${colors(value)}" d="M ${point(outer, start)} A ${fmt(outer)} ${fmt(outer)} 0 ${large} 1 ${point(outer, end)} L ${point(inner, end)} A ${fmt(inner)} ${fmt(inner)} 0 ${large} 0 ${point(inner, start)} Z">${tip}</path>`);
        } else {
            segments.push(`<path class="flat" d="M ${point(zero, start)} A ${fmt(zero)} ${fmt(zero)} 0 ${large} 1 ${point(zero, end)}">${tip}</path>`);
        }
        const labelRadius = picks.length > 18 && index % 2 ? 255 : 231;
        guides.push(`<path class="return-wheel-guide" d="M ${point(outer + 4, mid)} L ${point(labelRadius - 13, mid)}"/>`);
        const [x, y] = point(labelRadius, mid).split(' ');
        labels.push(`<text class="return-wheel-ticker" x="${x}" y="${y}">${ticker}</text>`);
    });

    const spread = picks.length > 1
        ? `${escapeHtml(first.symbol)} and ${escapeHtml(last.symbol)} are <strong>${(first.changePercent - last.changePercent).toFixed(1)} percentage points</strong> apart.`
        : 'Only one pick has a YTD return so far.';

    container.innerHTML = `
            <svg viewBox="0 0 580 580" role="img" aria-labelledby="returnWheelTitle returnWheelDesc">
                <title id="returnWheelTitle">YTD returns by pick</title>
                <desc id="returnWheelDesc">Growth extends outward and losses inward from the dashed zero line. Distance from zero is linear. The table lists each manager, ticker, and exact return.</desc>
                ${segments.join('')}
                <circle class="return-wheel-zero" cx="290" cy="290" r="${fmt(zero)}" fill="none"/>
                ${guides.join('')}
                ${labels.join('')}
                <text class="return-wheel-center" x="290" y="285">YTD</text>
                <text class="return-wheel-subtitle" x="290" y="307">RETURNS</text>
            </svg>
            <figcaption><span class="return-wheel-summary">${spread}</span>
                <span class="return-wheel-legend"><i class="gain"></i> Gains out</span>
                <span class="return-wheel-legend"><i class="loss"></i> Losses in</span>
                <span class="return-wheel-legend"><i class="zero"></i> 0% line</span></figcaption>`;
}

function createReturnSpread(container) {
    const wheel = container.querySelector('.return-wheel');
    const plot = container.querySelector('.spread-plot');
    const title = container.querySelector('.spread-title');
    const previous = container.querySelector('.spread-previous');
    const next = container.querySelector('.spread-next');
    const table = container.querySelector('tbody');
    const panel = container.querySelector('.spread-panel');
    let picks = [], group = [], selected = null, width = 0, lastRows = '';

    function paint() {
        width = plot.clientWidth;
        if (width && group.length > 1) plot.innerHTML = spreadPlot(picks, group, width);
    }
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => { if (plot.clientWidth !== width) paint(); }).observe(plot);
    } else {
        window.addEventListener('resize', paint);
    }

    function select(index, follow = false) {
        const max = Math.max(0, picks.length - 3);
        const start = Math.min(max, Math.max(0, index));
        group = picks.slice(start, start + 3).reverse();
        previous.disabled = start === 0;
        next.disabled = start === max;
        previous.parentElement.hidden = max === 0;
        title.textContent = 'Race for ' + spreadOrdinal(picks[start].rank);
        paint();
        container.querySelector('.spread-labels').innerHTML = group.map(pick => `
            <div>
                <strong>#${pick.rank} ${escapeHtml(pick.symbol)}</strong>
                <span>${escapeHtml(pick.name || '')}</span>
                <b>${formatSignedPercentValue(pick.changePercent, 2)}</b>
            </div>`).join('');
        const summary = group.slice().reverse().map((pick, i, sorted) => {
            const gap = i ? (sorted[i - 1].changePercent - pick.changePercent).toFixed(2) : null;
            return `${pick.symbol} ${formatSignedPercentValue(pick.changePercent, 2)}` +
                (i ? `, ${gap} percentage points behind ${sorted[i - 1].symbol}` : '');
        });
        container.querySelector('.spread-description').textContent = summary.join('. ');
        Array.from(table.rows).forEach((row, i) => row.classList.toggle('in-focus', i >= start && i < start + 3));
        if (follow) {
            // Scroll only the pick list, never the surrounding document.
            const list = table.closest('.return-spread-table-wrap');
            const row = table.rows[start + 1];
            const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
            list.scrollTop += offset - (list.clientHeight - row.offsetHeight) / 2;
        }
        return start;
    }

    function move(delta) {
        if (picks.length > 3) selected = select((selected ?? initialSpreadIndex(picks)) + delta, true);
    }
    previous.onclick = () => move(-1);
    next.onclick = () => move(1);
    panel.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        move(event.key === 'ArrowLeft' ? -1 : 1);
        if (event.target.disabled) (previous.disabled ? next : previous).focus();
    });
    let touch;
    panel.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.pointerType !== 'touch' || event.target.closest('button')) return;
        touch = { x: event.clientX, y: event.clientY };
        panel.setPointerCapture(event.pointerId);
    });
    panel.addEventListener('pointercancel', () => { touch = null; });
    panel.addEventListener('pointerup', event => {
        if (!touch || !event.isPrimary) return;
        const dx = event.clientX - touch.x, dy = event.clientY - touch.y;
        touch = null;
        if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.4) move(dx < 0 ? 1 : -1);
    });
    table.addEventListener('click', event => {
        const button = event.target.closest('button[data-index]');
        if (button) selected = select(Number(button.dataset.index));
    });

    return data => {
        picks = (Array.isArray(data) ? data : [])
            .filter(p => p && p.symbol && Number.isFinite(p.changePercent))
            .sort((a, b) => b.changePercent - a.changePercent)
            .map(p => ({ ...p }));
        let rank = 1;
        picks.forEach((p, i) => {
            if (i && p.changePercent !== picks[i - 1].changePercent) rank = i + 1;
            p.rank = rank;
        });
        const note = container.querySelector('.return-spread-note');
        renderReturnWheel(wheel, picks);
        note.hidden = picks.length > 1;
        panel.hidden = picks.length < 2;
        table.closest('.return-spread-details').hidden = !picks.length;
        note.textContent = picks.length ? 'Only one pick has a YTD return so far.' :
            'The chart appears when year-to-date returns are available.';
        const rows = picks.map((pick, i) => {
            const symbol = escapeHtml(pick.symbol);
            const name = pick.name ? `${managerLabel(pick.name)} (${symbol})` : symbol;
            const control = picks.length > 3 ? `<button type="button" data-index="${i}">${name}</button>` : name;
            const color = pick.changePercent > 0 ? 'gain' : pick.changePercent < 0 ? 'loss' : '';
            return `<tr><th scope="row">${control}</th><td class="${color}">${formatSignedPercentValue(pick.changePercent, 2)}</td></tr>`;
        }).join('');
        if (lastRows !== rows) {
            table.innerHTML = rows;
            lastRows = rows;
        }
        if (picks.length < 2) { group = []; return; }
        const ends = [picks[picks.length - 1], picks[0]];
        container.querySelector('.spread-range').innerHTML = ends.map(p =>
            `<span><b>${escapeHtml(p.symbol)}</b> ${formatSignedPercentValue(p.changePercent, 2)}</span>`
        ).join('');
        const start = select(selected ?? initialSpreadIndex(picks));
        if (selected !== null) selected = start;
    };
}

const renderReturnSpread = createReturnSpread(document.getElementById('returnSpread'));

// Keep the regular polling cadence. A tab left open across an early close also
// checks for closing quotes, even though the exchange is no longer open.
setInterval(() => {
    if (competitionSeason.marketClock().isOpen) {
        loadLeaderboard();
        loadIndexes();
        loadChart();
    }
}, 1800000);

setInterval(() => {
    const now = Date.now();
    const session = competitionSeason.marketClock(now);
    const elapsed = now - session.closeAt;
    if (session.early && session.tradingDay && elapsed >= 0 && elapsed < 30 * 60000
        && !competitionSeason.hasClosingQuotes(window.lastLeaderboardData, session)) {
        fetchLeaderboardInBackground();
    }
}, 120000);

// Load Indexes
async function loadIndexes() {
    try {
        const url = `${API_BASE}/indexes`;
        const response = await fetch(url);
        
        if (!response.ok) {
            console.error('Index API failed:', response.status);
            indexes.innerHTML = `<div class="error-message">Failed to load index data. Please try again later.</div>`;
            return;
        }
        
        const data = await response.json();
        
        // Log the data we received for debugging
        console.log('Index data received from API:', data);
        
        // If we got empty data or all null values, show error
        if (!data || data.length === 0 || (Array.isArray(data) && data.every(d => !d || (d.changePercent === null && d.change1d === null)))) {
            console.error('Index API returned no valid data');
            indexes.innerHTML = `<div class="error-message">Failed to load index data. Please try again later.</div>`;
            return;
        }
        
        try {
            localStorage.setItem(`stock_competition_${competitionSeason.year}_indexes`, JSON.stringify(data));
        } catch (error) {
            console.log('Unable to cache index data:', error.message);
        }

        performanceBenchmarks = data.filter(index => ['SPY', 'QQQ'].includes(index?.symbol));
        renderIndexes(performanceBenchmarks);
        refreshYtdRows?.();
        if (window.lastLeaderboardData) {
            renderCompetitionSummary(window.lastLeaderboardData);
        }
    } catch (error) {
        console.error('Error loading indexes:', error);
        // Show error instead of fallback data
        indexes.innerHTML = `<div class="error-message">Failed to load index data: ${error.message}</div>`;
    }
}

function renderIndexes(data) {
    if (!data || data.length === 0) {
        indexes.innerHTML = `
            <div class="empty-state">
                <p>No index data available.</p>
            </div>
        `;
        return;
    }
    
    indexes.innerHTML = data.map((index) => {
        const changePercentClass = index.changePercent !== null ? (index.changePercent >= 0 ? 'positive' : 'negative') : 'no-data';
        const ytdValue = index.changePercent !== null 
            ? getChangeSign(index.changePercent) + formatPercent(index.changePercent) + '%' 
            : '-';
        
        const change1dClass = index.change1d !== null ? (index.change1d >= 0 ? 'positive' : 'negative') : 'no-data';
        const change1dValue = index.change1d !== null 
            ? getChangeSign(index.change1d) + formatPercent(index.change1d) + '%' 
            : '-';
        
        return `
            <div class="index-item">
                <span class="index-symbol">${escapeHtml(index.symbol)}</span>
                <span class="index-changes">
                    <span class="index-1d-wrapper">
                        <span class="index-1d ${change1dClass}">${change1dValue}</span>
                        <span class="index-1d-label">1d</span>
                    </span>
                    <span class="index-ytd-wrapper">
                        <span class="index-ytd ${changePercentClass}">${ytdValue}</span>
                        <span class="index-ytd-label">YTD</span>
                    </span>
                </span>
            </div>
        `;
    }).join('');
}

// Load Dividends
async function loadDividends() {
    const container = document.getElementById('dividends');
    if (!container) return;
    try {
        const response = await fetch(`${API_BASE}/dividends`);
        if (!response.ok) {
            container.innerHTML = `<div class="error-message">Failed to load dividend data. Please try again later.</div>`;
            return;
        }
        const data = await response.json();
        if (!data || !Array.isArray(data) || data.length === 0) {
            container.innerHTML = `<div class="empty-state"><p>No dividend data available.</p></div>`;
            return;
        }
        renderDividends(data);
    } catch (error) {
        console.error('Error loading dividends:', error);
        container.innerHTML = `<div class="error-message">Failed to load dividend data. Please try again later.</div>`;
    }
}

function renderDividends(data) {
    const container = document.getElementById('dividends');
    if (!container) return;

    const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const cash = new Intl.NumberFormat('en-US', {
        style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4
    });
    const payers = data
        .filter(pick => pick.totalPerShare > 0)
        .sort((a, b) => (b.yieldPct ?? -Infinity) - (a.yieldPct ?? -Infinity) || a.symbol.localeCompare(b.symbol));
    const nonPayers = data.filter(pick => !(pick.totalPerShare > 0));

    if (payers.length === 0) {
        container.innerHTML = `<div class="empty-state"><p>No dividends paid in ${competitionSeason.year} yet.</p></div>`;
        return;
    }

    const rows = payers.map(pick => {
        const payments = (Array.isArray(pick.payments) ? pick.payments : [])
            .filter(payment => Number.isFinite(Date.parse(payment.date)) && Number.isFinite(payment.amount))
            .sort((a, b) => b.date.localeCompare(a.date));
        const payoutRows = payments.map(payment => `<li>
            <time datetime="${escapeHtml(payment.date)}">${dateLabel.format(new Date(payment.date))}</time>
            <strong>${cash.format(payment.amount)}</strong>
        </li>`).join('');
        const points = Number.isFinite(pick.yieldPct) ? `+${pick.yieldPct.toFixed(2)} pts` : '—';

        return `<details class="dividend-disclosure" name="dividend-payouts">
            <summary class="dividend-score-row">
                <span class="dividend-pick-name"><strong>${escapeHtml(pick.symbol)}</strong><span>${managerLabel(pick.name)}</span></span>
                <span class="dividend-impact">${points}</span>
                <span class="dividend-paid">${cash.format(pick.totalPerShare)} / share</span>
                <span class="dividend-arrow" aria-hidden="true"></span>
            </summary>
            <div class="dividend-payout-detail">
                <div class="dividend-payout-labels"><span>Ex-dividend date</span><span>Cash per share</span></div>
                ${payoutRows ? `<ul role="list">${payoutRows}</ul>` : '<p>No individual payout dates available.</p>'}
            </div>
        </details>`;
    }).join('');

    const footnote = nonPayers.length
        ? `<details class="dividend-no-payouts"><summary>No dividends recorded (${nonPayers.length})</summary>
             <p>${nonPayers.map(pick => `${escapeHtml(pick.name)} (${escapeHtml(pick.symbol)})`).join(', ')}</p></details>`
        : '';

    container.innerHTML = `<div class="dividend-list dividend-scorecard">
        <div class="dividend-overview">
            <strong>${payers.length} of ${data.length} picks paid dividends</strong>
            <p>Tap a pick to see its payout dates and amounts.</p>
        </div>
        <div class="dividend-score-row dividend-column-labels" aria-hidden="true">
            <span>Pick</span><span>Added to YTD</span><span>Cash per share</span>
        </div>
        ${rows}
        ${footnote}
    </div>`;
}

// Initial load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        loadLeaderboard();
        loadIndexes();
        loadDividends();
        setTimeout(loadChart, 100);
    });
} else {
    loadLeaderboard();
    loadIndexes();
    loadDividends();
    setTimeout(loadChart, 100);
}
