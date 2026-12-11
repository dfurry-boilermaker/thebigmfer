const API_BASE = '/api';

// DOM Elements
const leaderboard = document.getElementById('leaderboard');
const indexes = document.getElementById('indexes');
let performanceChart = null;
let managerAnalyses = {}; // Cache for manager analyses
function pickColor(index, theme) {
    const hue = Math.round((index * 137.508 + 205) % 360);
    return `hsl(${hue}, 67%, ${theme === 'dark' ? '68%' : '36%'})`;
}

let focusedPick = null;
let raceMode = 'overview';

// Theme Management
function initTheme() {
    const savedTheme = localStorage.getItem('theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateThemeIcon(savedTheme);
}

function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    updateThemeIcon(newTheme);
    
    // Re-render chart with new theme colors if chart exists
    if (performanceChart && window.lastChartData && window.lastLeaderboardData) {
        renderChart(window.lastChartData, window.lastLeaderboardData);
        renderStats(window.lastChartData, window.lastLeaderboardData);
    }
}

function updateThemeIcon(theme) {
    // Icon updates are handled by CSS based on data-theme attribute
    // No JavaScript needed for icon updates
}

// Initialize theme on page load
document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    const themeToggle = document.getElementById('themeToggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', toggleTheme);
    }
    document.querySelectorAll('[data-year]').forEach(el => el.textContent = competitionSeason.year);
    document.title = `The Big MFer — ${competitionSeason.year} Stock Competition`;

    document.querySelector('.race-modes').addEventListener('click', event => {
        const mode = event.target.closest('button')?.dataset.mode;
        if (!mode || mode === raceMode) return;
        raceMode = mode;
        document.querySelectorAll('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
        if (window.lastChartData) renderChart(window.lastChartData, window.lastLeaderboardData);
    });
    document.getElementById('performanceKey').addEventListener('click', event => {
        const button = event.target.closest('button[data-pick]');
        if (!button || !performanceChart) return;
        focusedPick = focusedPick === button.dataset.pick ? null : button.dataset.pick;
        emphasizePick();
    });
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
            managerAnalyses = extractAnalysesFromLeaderboardData(cachedData);
            window.lastLeaderboardData = cachedData;
            renderLeaderboard(cachedData);
            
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
            managerAnalyses = extractAnalysesFromLeaderboardData(cachedData);
            window.lastLeaderboardData = cachedData;
            renderLeaderboard(cachedData);
            return;
        }
        
        const mobileLeader = document.getElementById('mobileLeader');
        if (!mobileLeader.dataset.loaded) mobileLeader.textContent = 'Standings are temporarily unavailable.';
        leaderboard.innerHTML = `<div class="error-message">Failed to load data. Please try again later.</div>`;
    }
}

// Fetch manager analyses
// Extract analyses from leaderboard data (analyses are now included in the API response)
function extractAnalysesFromLeaderboardData(data) {
    if (!data || !Array.isArray(data)) {
        console.warn('extractAnalysesFromLeaderboardData: Invalid data', data);
        return {};
    }
    
    const analyses = {};
    data.forEach(item => {
        if (item && item.name) {
            // Check if analysis exists and is not the placeholder text
            if (item.analysis &&
                typeof item.analysis === 'string' &&
                item.analysis.trim() !== '' &&
                !isPlaceholderAnalysis(item.analysis)) {
                analyses[item.name] = {
                    stockSymbol: item.symbol,
                    analysis: item.analysis
                };
            }
        }
    });
    
    console.log('Extracted analyses from leaderboard data:', Object.keys(analyses).length, 'analyses');
    console.log('Analyses extracted:', analyses);
    return analyses;
}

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
    if (!data || !Array.isArray(data) || data.length === 0 || !data.some(item => item.changePercent !== null && item.currentPrice > 0)) {
        throw new Error('No valid stock data available');
    }
    console.log('Leaderboard data received:', data.length, 'items');
    
    // Extract analyses from the API response (analyses are now included in the response)
    managerAnalyses = extractAnalysesFromLeaderboardData(data);
    console.log('Manager analyses extracted:', Object.keys(managerAnalyses).length, 'analyses');
    
    // Store data for theme switching
    window.lastLeaderboardData = data;
    
    // Cache the data
    setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, data);
    
    // Render the data
    renderLeaderboard(data);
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
            managerAnalyses = extractAnalysesFromLeaderboardData(data);
            window.lastLeaderboardData = data;
            renderLeaderboard(data);
            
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

function leaderTrend(history, leader) {
    if (!history || !Array.isArray(history.timestamps) || !Array.isArray(history.data)) return '';
    const series = history.timestamps.map((time, i) => ({ time, value: history.data[i] }))
        .filter(p => Number.isFinite(p.time) && Number.isFinite(p.value))
        .sort((a, b) => a.time - b.time);
    if (series.length < 2 || series[0].time === series[series.length - 1].time) return '';
    const start = series[0].time;
    const end = series[series.length - 1].time;
    const low = Math.min(0, ...series.map(p => p.value));
    const high = Math.max(0, ...series.map(p => p.value));
    const y = value => 76 - (value - low) * 69 / (high - low || 1);
    const path = series.map((p, i) => (i ? 'L' : 'M') + (2 + 316 * (p.time - start) / (end - start)).toFixed(1)
        + ' ' + y(p.value).toFixed(1)).join(' ');
    const date = time => new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `<figure class="leader-trend">
        <svg viewBox="0 0 320 84" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(leader.symbol)} price return from ${date(start)} through ${date(end)}">
            <path d="${path} L318 83 L2 83 Z" fill="currentColor" opacity=".09"/>
            <path d="M2 ${y(0)} H318" stroke="currentColor" stroke-opacity=".4" stroke-dasharray="3 5"/>
            <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.1" vector-effect="non-scaling-stroke"/>
            <circle cx="318" cy="${y(series[series.length-1].value)}" r="2" fill="currentColor"/>
        </svg><figcaption><span>${date(start)}</span><span>Price return</span><span>${date(end)}</span></figcaption>
    </figure>`;
}

function renderSeasonSummary(data) {
    const snapshot = document.getElementById('seasonSnapshot');
    const podium = document.getElementById('podium');
    if (!snapshot || !podium) return;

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
            <span class="leader-manager">${escapeHtml(leader.name)}</span></div>
            <div class="leader-return"><strong>${formatSignedPercentValue(leader.changePercent)}</strong><span>YTD return</span></div></div>
        ${leaderTrend(history, leader)}
        <div class="leader-foot"><span>${gap === null ? 'Only ranked pick' : gap === 0 ? 'Tied with ' + escapeHtml(ranked[1].symbol) : '<b>' + gap.toFixed(1) + ' pts</b> ahead of ' + escapeHtml(ranked[1].symbol)}</span>
            <a href="#race">View race <span aria-hidden="true">↗</span></a></div>`;

    snapshot.innerHTML = `
        <span class="snapshot-label">At a glance</span>
        <div class="snapshot-leader"><span>Leader</span><strong>${escapeHtml(leader.name)}</strong></div>
        <div class="snapshot-metrics">
            <div><span>Lead over #2</span><strong>${gap === null ? '—' : gap.toFixed(1) + ' pts'}</strong></div>
            <div><span>Field median</span><strong>${formatSignedPercentValue(median)}</strong></div>
            <div><span>Beating SPY</span><strong>${aboveSpy === null ? '—' : aboveSpy + ' / ' + ranked.length}</strong></div>
        </div>`;

    podium.innerHTML = ranked.slice(0, 3).map((item, index) => `
        <article class="podium-card podium-card-${index + 1}">
            <span class="podium-position">${index + 1}.</span>
            <div class="podium-identity"><h3>${escapeHtml(item.name)}</h3><span class="podium-symbol">${escapeHtml(item.symbol)}</span></div>
            <strong class="${item.changePercent >= 0 ? 'positive' : 'negative'}">${formatSignedPercentValue(item.changePercent)}</strong>
        </article>`).join('');
}

function renderLeaderboard(data) {
    renderReturnSpread(data);
    if (!data || data.length === 0) {
        console.warn('No data to render');
        leaderboard.innerHTML = `
            <div class="empty-state">
                <p>No managers found.</p>
            </div>
        `;
        return;
    }
    
    console.log('Rendering leaderboard with', data.length, 'items');
    console.log('Manager analyses available:', Object.keys(managerAnalyses).length);
    renderSeasonSummary(data);

    const validYtdValues = data
        .filter(item => item.changePercent !== null && item.changePercent !== undefined)
        .map(item => item.changePercent);
    const fieldAverage = validYtdValues.length > 0
        ? validYtdValues.reduce((a, b) => a + b, 0) / validYtdValues.length
        : null;
    const spyYtd = getBenchmarkYtd('SPY');
    
    leaderboard.innerHTML = data.map((item, index) => {
        const rank = index + 1;
        const rankClass = rank === 1 ? 'first' : rank === 2 ? 'second' : rank === 3 ? 'third' : '';
        
        const change1dClass = item.change1d !== null ? (item.change1d >= 0 ? 'positive' : 'negative') : '';
        const change1wClass = item.change1w !== null && item.change1w !== undefined ? (item.change1w >= 0 ? 'positive' : 'negative') : '';
        const change1mClass = item.change1m !== null ? (item.change1m >= 0 ? 'positive' : 'negative') : '';
        const change3mClass = item.change3m !== null ? (item.change3m >= 0 ? 'positive' : 'negative') : '';
        const changeYTDClass = item.changePercent !== null ? (item.changePercent >= 0 ? 'positive' : 'negative') : '';
        const vsAvg = fieldAverage !== null && item.changePercent !== null ? item.changePercent - fieldAverage : null;
        const vsAvgClass = vsAvg !== null ? (vsAvg >= 0 ? 'positive' : 'negative') : 'no-data';
        const vsSpy = spyYtd !== null && item.changePercent !== null ? item.changePercent - spyYtd : null;
        const vsSpyClass = vsSpy !== null ? (vsSpy >= 0 ? 'positive' : 'negative') : 'no-data';

        // Get analysis for this manager
        // First check if analysis is directly on the item (from API), otherwise check managerAnalyses
        let rawAnalysis = null;
        if (item.analysis && typeof item.analysis === 'string' && item.analysis.trim() !== '') {
            rawAnalysis = item.analysis;
        } else if (managerAnalyses[item.name]) {
            rawAnalysis = managerAnalyses[item.name].analysis;
        }

        // Placeholder rows stay expandable but show a graceful note instead of scaffold text
        const hasAnalysis = !!rawAnalysis;
        const isPlaceholder = isPlaceholderAnalysis(rawAnalysis);
        const analysisBody = isPlaceholder ? 'Analysis coming soon.' : rawAnalysis;

        // Rank change vs one week ago (from chart history)
        let rankDeltaHtml = '';
        const previousRank = dramaContext && dramaContext.ranksWeekAgo
            ? dramaContext.ranksWeekAgo[item.symbol]
            : undefined;
        if (previousRank !== undefined) {
            const delta = previousRank - rank;
            if (delta > 0) {
                rankDeltaHtml = `<span class="rank-delta up" aria-label="Up ${delta} place${delta === 1 ? '' : 's'} since last week">&#9650;${delta}</span>`;
            } else if (delta < 0) {
                rankDeltaHtml = `<span class="rank-delta down" aria-label="Down ${-delta} place${delta === -1 ? '' : 's'} since last week">&#9660;${-delta}</span>`;
            }
        }

        // Leader shows days in lead; everyone else shows the gap to the rank above
        let raceNoteHtml = '';
        if (index === 0) {
            const leadDays = dramaContext && dramaContext.daysInLead
                ? dramaContext.daysInLead[item.symbol]
                : null;
            if (leadDays) {
                raceNoteHtml = `<span class="race-note lead">${leadDays} day${leadDays === 1 ? '' : 's'} in lead</span>`;
            }
        } else if (item.changePercent !== null && data[index - 1].changePercent !== null) {
            const gap = data[index - 1].changePercent - item.changePercent;
            raceNoteHtml = `<span class="race-note">${gap.toFixed(1)} behind #${rank - 1}</span>`;
        }

        const itemId = `leaderboard-item-${index}`;
        const analysisId = `analysis-${index}`;
        const interactiveAttrs = hasAnalysis
            ? `data-analysis-id="${analysisId}" role="button" tabindex="0" aria-expanded="false" aria-controls="${analysisId}"`
            : '';

        return `
            <div class="leaderboard-item ${rankClass} ${hasAnalysis ? 'clickable' : ''}" id="${itemId}" data-manager-name="${escapeHtml(item.name)}" data-symbol="${escapeHtml(item.symbol)}" ${interactiveAttrs}>
                <div class="rank">${rank}</div>
                <div class="manager-info">
                    <span class="manager-name">${escapeHtml(item.name)}</span>
                    <span class="stock-symbol">${escapeHtml(item.symbol)}</span>
                    <span class="current-price">$${formatPrice(item.currentPrice)}</span>
                    ${rankDeltaHtml}
                    ${raceNoteHtml}
                    <div class="time-periods mobile-only">
                        <span class="time-period">
                            <span class="period-label">1d</span>
                            <span class="period-value ${item.change1d === null ? 'no-data' : change1dClass}">${item.change1d !== null ? getChangeSign(item.change1d) + formatPercent(item.change1d) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">1w</span>
                            <span class="period-value ${item.change1w === null || item.change1w === undefined ? 'no-data' : change1wClass}">${item.change1w !== null && item.change1w !== undefined ? getChangeSign(item.change1w) + formatPercent(item.change1w) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">1m</span>
                            <span class="period-value ${item.change1m === null ? 'no-data' : change1mClass}">${item.change1m !== null ? getChangeSign(item.change1m) + formatPercent(item.change1m) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">3m</span>
                            <span class="period-value ${item.change3m === null ? 'no-data' : change3mClass}">${item.change3m !== null ? getChangeSign(item.change3m) + formatPercent(item.change3m) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">YTD</span>
                            <span class="period-value ${item.changePercent === null ? 'no-data' : changeYTDClass}">${item.changePercent !== null ? getChangeSign(item.changePercent) + formatPercent(item.changePercent) + '%' : '-'}</span>
                        </span>
                    </div>
                </div>
                <div class="price-percent-combined">
                    <div class="leaderboard-context-metrics">
                        <span class="leaderboard-context-metric">
                            <span class="context-label">vs Avg</span>
                            <span class="context-value ${vsAvgClass}">${vsAvg !== null ? formatSignedPercentValue(vsAvg) : '-'}</span>
                        </span>
                        <span class="leaderboard-context-metric">
                            <span class="context-label">vs SPY</span>
                            <span class="context-value ${vsSpyClass}">${vsSpy !== null ? formatSignedPercentValue(vsSpy) : '-'}</span>
                        </span>
                    </div>
                    <div class="time-periods desktop-only">
                        <span class="time-period">
                            <span class="period-label">1d</span>
                            <span class="period-value ${item.change1d === null ? 'no-data' : change1dClass}">${item.change1d !== null ? getChangeSign(item.change1d) + formatPercent(item.change1d) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">1w</span>
                            <span class="period-value ${item.change1w === null || item.change1w === undefined ? 'no-data' : change1wClass}">${item.change1w !== null && item.change1w !== undefined ? getChangeSign(item.change1w) + formatPercent(item.change1w) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">1m</span>
                            <span class="period-value ${item.change1m === null ? 'no-data' : change1mClass}">${item.change1m !== null ? getChangeSign(item.change1m) + formatPercent(item.change1m) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">3m</span>
                            <span class="period-value ${item.change3m === null ? 'no-data' : change3mClass}">${item.change3m !== null ? getChangeSign(item.change3m) + formatPercent(item.change3m) + '%' : '-'}</span>
                        </span>
                        <span class="time-period">
                            <span class="period-label">YTD</span>
                            <span class="period-value ${item.changePercent === null ? 'no-data' : changeYTDClass}">${item.changePercent !== null ? getChangeSign(item.changePercent) + formatPercent(item.changePercent) + '%' : '-'}</span>
                        </span>
                    </div>
                </div>
                ${hasAnalysis ? `
                    <div class="analysis-content" id="${analysisId}" aria-hidden="true">
                        <div class="analysis-text ${isPlaceholder ? 'placeholder' : ''}">${escapeHtml(analysisBody)}</div>
                    </div>
                ` : ''}
            </div>
        `;
    }).join('');

    // Re-apply the #manager/Name route after innerHTML rebuilds; only scroll once
    if (applyHashRoute(!hashScrollDone)) {
        hashScrollDone = true;
    }
}

// Toggle analysis dropdown (global for onclick handler)
window.toggleAnalysis = function(analysisId) {
    try {
        const analysisContent = document.getElementById(analysisId);
        if (!analysisContent) {
            console.error('Analysis content not found:', analysisId);
            return;
        }
        
        const leaderboardItem = analysisContent.closest('.leaderboard-item');
        const managerName = leaderboardItem ? leaderboardItem.getAttribute('data-manager-name') : null;

        if (analysisContent.classList.contains('expanded')) {
            analysisContent.classList.remove('expanded');
            analysisContent.setAttribute('aria-hidden', 'true');
            if (leaderboardItem) {
                leaderboardItem.setAttribute('aria-expanded', 'false');
            }
            // Clear the deep-link hash only if it points at this manager
            if (managerName && location.hash === '#manager/' + encodeURIComponent(managerName)) {
                history.replaceState(null, '', location.pathname + location.search);
            }
        } else {
            analysisContent.classList.add('expanded');
            analysisContent.setAttribute('aria-hidden', 'false');
            if (leaderboardItem) {
                leaderboardItem.setAttribute('aria-expanded', 'true');
            }
            // Update the shareable deep link without scrolling or adding history entries
            if (managerName) {
                history.replaceState(null, '', '#manager/' + encodeURIComponent(managerName));
                hashScrollDone = true;
            }
        }
    } catch (error) {
        console.error('Error toggling analysis:', error);
    }
}

// Use event delegation for clickable leaderboard items
document.addEventListener('click', function(event) {
    const leaderboardItem = event.target.closest('.leaderboard-item.clickable');
    if (leaderboardItem) {
        const analysisId = leaderboardItem.getAttribute('data-analysis-id');
        if (analysisId) {
            event.preventDefault();
            event.stopPropagation();
            window.toggleAnalysis(analysisId);
        }
    }
});

document.addEventListener('keydown', function(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const leaderboardItem = event.target.closest('.leaderboard-item.clickable');
    if (!leaderboardItem || event.target !== leaderboardItem) return;
    event.preventDefault();
    window.toggleAnalysis(leaderboardItem.dataset.analysisId);
});


function getChangeSign(value) {
    return value >= 0 ? '+' : '-';
}

// Utility Functions
function formatPrice(price) {
    if (price === null || price === undefined) return 'N/A';
    return Number(price).toFixed(2);
}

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

    const insights = [];
    const sorted = [...currentData]
        .filter(s => s.changePercent !== null && s.changePercent !== undefined)
        .sort((a, b) => b.changePercent - a.changePercent);

    // 1. Biggest mover of the week
    if (context.biggestMover) {
        const mover = context.biggestMover;
        insights.push({ label: 'Biggest move', text: `${mover.symbol} (${mover.name}): ${formatSignedPercentValue(mover.move)} over 7 days` });
    }

    // 2. Top-3 takeover, falling back to the biggest comeback anywhere in the field
    let rankInsight = null;
    for (let rank = 1; rank <= Math.min(3, sorted.length); rank++) {
        const stock = sorted[rank - 1];
        const previousRank = context.ranksWeekAgo[stock.symbol];
        if (previousRank !== undefined && previousRank > rank) {
            const displaced = Object.keys(context.ranksWeekAgo)
                .find(s => context.ranksWeekAgo[s] === rank && context.ranksNow[s] > rank);
            const displacedName = displaced ? context.nameBySymbol[displaced] : null;
            rankInsight = displacedName
                ? `${stock.name}: up to #${rank}, ahead of ${displacedName}`
                : `${stock.name}: up to #${rank}`;
            break;
        }
    }
    if (!rankInsight && context.biggestComeback) {
        const comeback = context.biggestComeback;
        const newRank = context.ranksNow[comeback.symbol];
        rankInsight = `${comeback.name}: up ${comeback.rankDelta} place${comeback.rankDelta === 1 ? '' : 's'} to #${newRank}`;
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
            insights.push({ label: 'Season leader', text: `${leader.name} (${leader.symbol}): first on ${leadDays} of ${totalDays} trading days` });
        } else {
            insights.push({ label: 'Season leader', text: `${leader.name} (${leader.symbol}): currently first` });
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
            insights.push({ label: 'Closest race', text: `#${tightest.upper} and #${tightest.lower}: ${tightest.gap.toFixed(1)} pts apart` });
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

// Deep links: #manager/Name expands and scrolls to that manager's row
let hashScrollDone = false;

function applyHashRoute(allowScroll) {
    const match = location.hash.match(/^#manager\/(.+)$/);
    if (!match) return false;

    let name;
    try {
        name = decodeURIComponent(match[1]);
    } catch (e) {
        return false;
    }

    const row = Array.from(document.querySelectorAll('.leaderboard-item[data-manager-name]'))
        .find(el => el.getAttribute('data-manager-name').toLowerCase() === name.toLowerCase());
    if (!row) return false;

    const analysisId = row.getAttribute('data-analysis-id');
    const analysisContent = analysisId ? document.getElementById(analysisId) : null;
    if (analysisContent && !analysisContent.classList.contains('expanded')) {
        analysisContent.classList.add('expanded');
        analysisContent.setAttribute('aria-hidden', 'false');
        row.setAttribute('aria-expanded', 'true');
    }

    if (allowScroll) {
        row.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
    return true;
}

window.addEventListener('hashchange', () => applyHashRoute(true));

// Load and render performance chart
async function loadChart() {
    try {
        if (typeof Chart === 'undefined') {
            console.error('Chart.js not loaded');
            return;
        }

        // Check cache first
        const cachedChartData = getCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp);
        const cachedCurrentData = getCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp);
        
        if (cachedChartData && cachedCurrentData) {
            console.log('Using cached chart data');
            window.lastChartData = cachedChartData;
            window.lastLeaderboardData = cachedCurrentData;
            updateDramaContext(cachedChartData, cachedCurrentData);
            renderChart(cachedChartData, cachedCurrentData);
            renderLeaderboard(cachedCurrentData);
            renderStats(cachedChartData, cachedCurrentData);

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
        
        if (cachedChartData && cachedCurrentData) {
            console.log('Using expired cached data due to error');
            window.lastChartData = cachedChartData;
            window.lastLeaderboardData = cachedCurrentData;
            updateDramaContext(cachedChartData, cachedCurrentData);
            renderChart(cachedChartData, cachedCurrentData);
            renderLeaderboard(cachedCurrentData);
            renderStats(cachedChartData, cachedCurrentData);
        }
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
    if (!chartData || !chartData.data || !Array.isArray(chartData.data) || chartData.data.length === 0) {
        throw new Error('No valid chart data available');
    }
    console.log('Chart data received:', chartData);
    
    // Fetch current stock data to get accurate YTD percentages
    const currentResponse = await fetch(`${API_BASE}/stocks/current`);
    const currentData = await currentResponse.json();
    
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
    renderChart(chartData, currentData);
    renderLeaderboard(currentData);
    renderStats(chartData, currentData);
}

async function fetchChartInBackground() {
    // Silently fetch fresh data in background
    try {
        const url = `${API_BASE}/stocks/monthly`;
        const response = await fetch(url);
        if (response.ok) {
            const chartData = await response.json();
            const currentResponse = await fetch(`${API_BASE}/stocks/current`);
            if (currentResponse.ok) {
                const currentData = await currentResponse.json();
                setCachedData(CACHE_KEYS.chart, CACHE_KEYS.chartTimestamp, chartData);
                setCachedData(CACHE_KEYS.leaderboard, CACHE_KEYS.leaderboardTimestamp, currentData);
                
                // Update leaderboard display with fresh data
                managerAnalyses = extractAnalysesFromLeaderboardData(currentData);

                // Re-render charts with fresh data
                window.lastChartData = chartData;
                window.lastLeaderboardData = currentData;
                updateDramaContext(chartData, currentData);
                renderChart(chartData, currentData);
                renderLeaderboard(currentData);
                renderStats(chartData, currentData);
                
                console.log('Background refresh: chart and leaderboard data updated');
            }
        }
    } catch (error) {
        console.log('Background refresh failed (non-critical):', error.message);
    }
}

function renderChart(chartData, currentData) {
    // Create a map of symbol to YTD percentage for quick lookup
    const ytdMap = {};
    if (currentData && Array.isArray(currentData)) {
        currentData.forEach(stock => {
            ytdMap[stock.symbol] = stock.changePercent;
        });
    }
    const ctx = document.getElementById('performanceChart');
    if (!ctx) {
        console.error('Chart canvas element not found');
        return;
    }

    if (performanceChart) {
        performanceChart.destroy();
    }
    
    // Validate chartData
    if (!chartData || !chartData.data || !Array.isArray(chartData.data) || chartData.data.length === 0) {
        console.error('Invalid chartData:', chartData);
        return;
    }

    // Get current theme
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    
    // Detect mobile device
    const isMobile = window.innerWidth < 768;
    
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
        indexToDateLabel.set(idx, `${monthNames[date.getMonth()]} ${date.getDate()}`);
    });
    
    const datasets = chartData.data.map((stock, index) => {
        // Check for custom color first, then fall back to index-based assignment
        const color = pickColor(index, currentTheme);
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
                            indexToDateLabel.set(i, `${monthNames[date.getMonth()]} ${date.getDate()}`);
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
                rawReturn: yValue,
                y: Math.asinh(yValue / 20)
            };
        }).filter(point => point !== null); // Remove null entries
        
        return {
            label: stock.name + ' · ' + symbol, manager: stock.name, symbol, color,
            data: timeData, borderColor: color, backgroundColor: color,
            pointRadius: timeData.length === 1 ? 3 : 0, pointHoverRadius: 4, borderWidth: 1.4
        };
    }).filter(series => series.data.length);

    const key = document.getElementById('performanceKey');
    const headline = document.getElementById('raceLead');
    const mobileRankings = document.getElementById('mobileRaceRankings');
    mobileRankings.closest('.chart-panel').classList.toggle('is-all-picks', raceMode === 'all');
    key.replaceChildren();
    if (!datasets.length) {
        headline.textContent = 'Waiting for price history.';
        mobileRankings.textContent = headline.textContent;
        return;
    }
    const lastReturn = series => series.data[series.data.length - 1].rawReturn;
    const ranked = [...datasets].sort((a, b) => lastReturn(b) - lastReturn(a));
    const leader = ranked[0];
    const overview = raceMode === 'overview';
    if (!overview) renderMobileRaceRankings(mobileRankings, ranked, lastReturn, indexToDateLabel);
    const scaleReturn = raw => overview ? raw : Math.asinh(raw / 20);
    // Calculate the daily median from the picks with a reported observation that session.
    const sessions = new Map();
    for (const line of datasets) {
        for (const point of line.data) {
            if (!sessions.has(point.x)) sessions.set(point.x, []);
            sessions.get(point.x).push(point.rawReturn);
            point.y = scaleReturn(point.rawReturn);
        }
    }
    const medianPoints = [...sessions.entries()].sort((a,b) => a[0] - b[0]).map(([x, values]) => {
        values.sort((a,b) => a - b);
        const middle = Math.floor(values.length / 2);
        const rawReturn = (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
        return { x, rawReturn, y: scaleReturn(rawReturn) };
    });
    const medianColor = currentTheme === 'dark' ? '#afbdd0' : '#657489';
    const leadColor = currentTheme === 'dark' ? '#8ae6b1' : '#087651';
    const median = { label: 'Field median', data: medianPoints, borderColor: medianColor,
        backgroundColor: medianColor, borderDash: [5,4], pointRadius: 0, borderWidth: 2 };
    headline.innerHTML = `<div><span><i class="lead-mark"></i>${escapeHtml(leader.symbol)} · leader</span><strong>${formatSignedPercentValue(lastReturn(leader))}</strong></div>
        <div><span><i class="median-mark"></i>Field median</span><strong>${formatSignedPercentValue(lastReturn(median))}</strong></div>`;
    document.getElementById('raceScale').textContent = overview ? 'YTD return · Linear scale' : 'YTD return · Compressed scale · Tap a ticker to trace its line';
    key.hidden = overview;
    leader.color = leadColor;
    leader.borderColor = leadColor;
    leader.backgroundColor = leadColor;
    leader.borderWidth = 2.5;
    for (const series of overview ? [] : ranked) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.pick = series.manager;
        button.style.setProperty('--pick-color', series.color);
        button.textContent = series.symbol + ' ' + formatSignedPercentValue(lastReturn(series));
        button.title = series.manager + ' · ' + series.symbol;
        button.setAttribute('aria-label', 'Highlight ' + button.title);
        key.append(button);
    }
    if (!datasets.some(series => series.manager === focusedPick)) focusedPick = null;
    const axisColor = currentTheme === 'dark' ? '#acb9bd' : '#56656a';
    performanceChart = new Chart(ctx, {
        type: 'line', data: { datasets: overview ? [leader, median] : [...datasets, median] },
        options: {
            animation: false, responsive: true, maintainAspectRatio: false,
            interaction: { intersect: false, mode: 'nearest' },
            scales: {
                x: { type: 'linear', grid: { display: false },
                    afterBuildTicks(axis) {
                        const last = allUniqueTimestamps.length - 1;
                        const count = Math.min(isMobile ? 4 : 7, last + 1);
                        axis.ticks = Array.from({ length: count }, (_, i) => ({
                            value: Math.round(i * last / Math.max(1, count - 1))
                        }));
                    },
                    ticks: { color: axisColor, maxRotation: 0, callback: value => indexToDateLabel.get(value) || '' }
                },
                y: { beginAtZero: true,
                    afterBuildTicks(axis) {
                        if (overview) return;
                        // Use round return values, with progressively larger intervals in the tails.
                        const levels = [0, 1, 2, 5];
                        for (let step = 10; step < 1e8; step *= 10) {
                            for (const multiple of [1, 2, 5]) levels.push(step * multiple);
                        }
                        const ticks = [...levels.slice(1).reverse().map(x => -x), ...levels]
                            .map(x => ({ value: Math.asinh(x / 20) }))
                            .filter(t => t.value >= axis.min && t.value <= axis.max);
                        const gap = (axis.max - axis.min) / 10;
                        let previous = -Infinity;
                        axis.ticks = ticks.filter(({ value }) => {
                            if (value && Math.abs(value) < gap || value - previous < gap && value !== 0) return false;
                            previous = value;
                            return true;
                        });
                    },
                    ticks: { color: axisColor, maxTicksLimit: isMobile ? 6 : 9, callback: value => (overview ? Number(value.toFixed(2)) : Math.round(20 * Math.sinh(value))) + '%' },
                    grid: { color: tick => tick.tick.value === 0 ? axisColor : 'rgba(128,128,128,.14)' }
                }
            },
            plugins: { legend: { display: false }, tooltip: { callbacks: {
                title: items => indexToDateLabel.get(items[0].parsed.x) || '',
                label: item => item.dataset.label + '  ' + formatSignedPercentValue(item.raw.rawReturn, 2)
            } } }
        }
    });
    if (!overview) emphasizePick();
}


function mobilePickHistory(series, labels) {
    const values = series.data;
    const xs = values.map(point => point.x);
    const returns = values.map(point => point.rawReturn);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const lowY = Math.min(-1, ...returns), highY = Math.max(1, ...returns);
    const x = value => maxX === minX ? 150 : 6 + 288 * (value - minX) / (maxX - minX);
    const y = value => 68 - 62 * (value - lowY) / (highY - lowY);
    const points = values.map(point => `${x(point.x).toFixed(2)},${y(point.rawReturn).toFixed(2)}`).join(' ');
    const final = values[values.length - 1];
    const start = labels.get(minX), end = labels.get(maxX);
    const dates = start && end ? (start === end ? start : start + ' to ' + end) : 'Season to date';
    return `<div class="mobile-race-history">
        <span>${escapeHtml(dates)} · linear scale · dashed line is 0%</span>
        <svg viewBox="0 0 300 74" role="img" aria-label="${escapeHtml(series.symbol)} year-to-date price history">
            <line class="mobile-race-history-zero" x1="6" x2="294" y1="${y(0)}" y2="${y(0)}"/>
            <polyline points="${points}"/>
            <circle cx="${x(final.x)}" cy="${y(final.rawReturn)}" r="2.6"/>
        </svg>
    </div>`;
}

function renderMobileRaceRankings(element, ranked, getReturn, labels) {
    const openPick = element.querySelector('details[open]')?.dataset.symbol;
    if (!ranked.length) {
        element.textContent = 'Waiting for price history.';
        return;
    }

    const values = ranked.map(getReturn);
    const low = Math.min(-1, ...values), high = Math.max(1, ...values);
    const position = value => (value - low) / (high - low) * 100;
    const zero = position(0);
    const rows = ranked.map((series, index) => {
        const value = values[index], end = position(value), ticker = escapeHtml(series.symbol);
        const color = value < 0 ? 'loss' : 'gain';
        const open = series.symbol === openPick ? ' open' : '';
        return `<li><details name="mobile-pick-history" data-symbol="${ticker}"${open}>
            <summary>
                <span class="mobile-race-ticker">${ticker}</span>
                <span class="mobile-race-track" aria-hidden="true"><i class="${color}" style="--bar-start:${Math.min(zero, end)}%;--bar-width:${Math.abs(end - zero)}%"></i></span>
                <strong class="${color}">${formatSignedPercentValue(value)}</strong>
                <span class="mobile-race-chevron" aria-hidden="true"></span>
            </summary>
            ${mobilePickHistory(series, labels)}
        </details></li>`;
    }).join('');
    element.innerHTML = `<p class="mobile-race-caption">YTD return · Tap a pick for its price history</p>
        <ol role="list" style="--bar-zero:${zero}%">${rows}</ol>`;
}

function emphasizePick() {
    const series = performanceChart.data.datasets;
    const leader = document.getElementById('performanceKey').firstElementChild?.dataset.pick;
    const primary = focusedPick ?? leader;
    for (const line of series) {
        if (!line.manager) continue;
        const highlighted = line.manager === primary;
        line.borderColor = focusedPick && !highlighted ? 'rgba(128,142,151,.32)' : line.color;
        line.borderWidth = highlighted ? 3 : 1.25;
        line.order = highlighted ? 0 : 1;
    }
    document.querySelectorAll('#performanceKey button').forEach(button =>
        button.setAttribute('aria-pressed', String(button.dataset.pick === focusedPick)));
    performanceChart.update('none');
}

function formatSignedPercentValue(value, decimals = 1) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '-';
    const number = Number(value);
    return `${number >= 0 ? '+' : ''}${number.toFixed(decimals)}%`;
}


function returnSpreadGeometry(picks) {
    const high = Math.max(0, ...picks.map(pick => pick.changePercent));
    const low = Math.min(0, ...picks.map(pick => pick.changePercent));
    const scale = high === low ? 0 : 164 / (high - low);
    const zero = scale === 0 ? 128 : 50 - low * scale;
    return { zero, radius: value => zero + value * scale };
}

function renderReturnSpread(data) {
    const container = document.getElementById('returnSpread');
    if (!container) return;
    const picks = (Array.isArray(data) ? data : [])
        .filter(pick => pick && Number.isFinite(pick.changePercent) && pick.symbol)
        .sort((a, b) => b.changePercent - a.changePercent);
    if (!picks.length) {
        container.innerHTML = '<p class="return-spread-note">The chart appears when year-to-date returns are available.</p>';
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

    const board = picks.map(pick => `<tr><th scope="row">${escapeHtml(pick.symbol)}</th><td class="${colors(pick.changePercent)}">${formatSignedPercentValue(pick.changePercent, 2)}</td></tr>`).join('');
    const spread = picks.length > 1
        ? `<strong>${(first.changePercent - last.changePercent).toFixed(1)} <small>pts</small></strong>
           <span>from ${escapeHtml(first.symbol)} to ${escapeHtml(last.symbol)}</span>`
        : '<span>Only one pick has a YTD return so far.</span>';

    container.innerHTML = `
        <figure class="return-wheel">
            <svg viewBox="0 0 580 580" role="img" aria-labelledby="returnWheelTitle returnWheelDesc">
                <title id="returnWheelTitle">YTD returns by ticker</title>
                <desc id="returnWheelDesc">Growth extends outward and losses inward from the dashed zero line. Distance from zero is linear. Exact percentages are in the table.</desc>
                ${segments.join('')}
                <circle class="return-wheel-zero" cx="290" cy="290" r="${fmt(zero)}" fill="none"/>
                ${guides.join('')}
                ${labels.join('')}
                <text class="return-wheel-center" x="290" y="285">YTD</text>
                <text class="return-wheel-subtitle" x="290" y="307">RETURNS</text>
            </svg>
            <figcaption><span class="return-wheel-legend"><i class="gain"></i> Gains out</span>
                <span class="return-wheel-legend"><i class="loss"></i> Losses in</span>
                <span class="return-wheel-legend"><i class="zero"></i> 0% line</span></figcaption>
        </figure>
        <div class="return-spread-details">
            <div class="return-spread-gap">${spread}</div>
            <div class="return-spread-table-wrap" tabindex="0" role="region" aria-label="Exact YTD returns">
                <table class="return-spread-table">
                    <caption class="return-spread-sr">Exact YTD returns, highest to lowest</caption>
                    <thead><tr><th scope="col">Ticker</th><th scope="col">YTD return</th></tr></thead>
                    <tbody>${board}</tbody>
                </table>
            </div>
        </div>`;
}

function renderStats(chartData, currentData) {
    const grid = document.getElementById('statsGrid');
    if (!grid) return;
    const moves = (Array.isArray(currentData) ? currentData : [])
        .filter(pick => Number.isFinite(pick.change1w))
        .sort((a, b) => Math.abs(b.change1w) - Math.abs(a.change1w))
        .slice(0, 5);
    if (!moves.length) {
        grid.textContent = 'Weekly returns appear once a week of prices is available.';
        return;
    }
    const largest = Math.max(1, ...moves.map(pick => Math.abs(pick.change1w)));
    grid.innerHTML = '<p class="moves-caption">Largest price moves over the past 7 days</p>' + moves.map(pick => {
        const positive = pick.change1w >= 0;
        return `<div class="move-row"><b>${escapeHtml(pick.symbol)}</b>
            <span class="move-track" aria-hidden="true"><i class="${positive ? 'gain' : 'loss'}" style="width:${50 * Math.abs(pick.change1w) / largest}%"></i></span>
            <strong class="${positive ? 'positive' : 'negative'}">${formatSignedPercentValue(pick.change1w)}</strong></div>`;
    }).join('');
}

// Check if US stock market is currently open (client-side check)
function isMarketOpen() {
    const now = new Date();
    
    // Get Eastern Time (handles DST automatically)
    const etString = now.toLocaleString('en-US', { timeZone: 'America/New_York' });
    const et = new Date(etString);
    
    const day = et.getDay(); // 0 = Sunday, 6 = Saturday
    const hour = et.getHours();
    const minute = et.getMinutes();
    const time = hour * 60 + minute; // Time in minutes since midnight
    
    // Market is closed on weekends
    if (!competitionSeason.isTradingDay(et)) {
        return false;
    }
    
    // Market hours: 9:30 AM - 4:00 PM ET
    const marketOpen = 9 * 60 + 30; // 9:30 AM
    const marketClose = 16 * 60; // 4:00 PM
    
    return time >= marketOpen && time < marketClose;
}

// Auto-refresh every 30 minutes to avoid rate limits
setInterval(() => {
    if (isMarketOpen()) {
        // Market hours: refresh every 30 minutes
        loadLeaderboard();
        loadIndexes();
        loadChart();
    }
}, 1800000); // 30 minutes (1,800,000 milliseconds)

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

        renderIndexes(data);
        if (window.lastLeaderboardData) {
            renderLeaderboard(window.lastLeaderboardData);
        }
        if (window.lastChartData && window.lastLeaderboardData) {
            renderStats(window.lastChartData, window.lastLeaderboardData);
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

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const formatExDate = iso => {
        const date = new Date(iso + 'T12:00:00');
        return `${monthNames[date.getMonth()]} ${date.getDate()}`;
    };

    const payers = data
        .filter(d => d.totalPerShare > 0)
        .sort((a, b) => (b.yieldPct || 0) - (a.yieldPct || 0));
    const nonPayers = data.filter(d => !d.totalPerShare || d.totalPerShare <= 0);

    if (payers.length === 0) {
        container.innerHTML = `<div class="empty-state"><p>No dividends paid in ${competitionSeason.year} yet.</p></div>`;
        return;
    }

    const rows = payers.map(item => {
        const paymentChips = item.payments.map(p => `
            <span class="dividend-payment">${formatExDate(p.date)} &middot; $${p.amount.toFixed(p.amount < 0.1 ? 3 : 2)}</span>
        `).join('');

        return `
            <div class="dividend-row">
                <div class="dividend-identity">
                    <span class="dividend-name">${escapeHtml(item.name)}</span>
                    <span class="dividend-symbol">${escapeHtml(item.symbol)}</span>
                </div>
                <div class="dividend-payments">${paymentChips}</div>
                <div class="dividend-totals">
                    <span class="dividend-total">$${item.totalPerShare.toFixed(2)}/share</span>
                    <span class="dividend-yield">${item.yieldPct !== null ? '+' + item.yieldPct.toFixed(2) + '% to YTD' : '-'}</span>
                </div>
            </div>
        `;
    }).join('');

    const footnote = nonPayers.length > 0
        ? `<details class="pick-details"><summary>No dividends recorded (${nonPayers.length})</summary><p class="dividends-footnote">${nonPayers.map(d => `${escapeHtml(d.symbol)} (${escapeHtml(d.name)})`).join(', ')}</p></details>`
        : '';

    container.innerHTML = `
        <div class="dividend-list">${rows}</div>
        ${footnote}
    `;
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
