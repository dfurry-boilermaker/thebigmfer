function isAiManager(name) {
    return /^(chatgpt|gemini|grok|claude)$/i.test(String(name).trim());
}

// Array order in the published ledger is the commissioner's confirmed call order.
function confirmedClaims(entries) {
    const taken = new Set();
    const claims = [];
    for (const entry of entries) {
        const ticker = entry.ticker.trim().replace(/^\$/, '').toUpperCase();
        const manager = entry.manager.trim();
        if (!manager || !ticker) throw new Error('Incomplete pick claim');
        if (taken.has(ticker)) continue;
        taken.add(ticker);
        claims.push({ ticker, manager });
    }
    return claims;
}

async function loadDraft() {
    const season = 2027;
    const yearInNewYork = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', year: 'numeric'
    }).format(new Date()));
    if (competitionSeason.year !== season - 1 || yearInNewYork !== season - 1) return;

    document.getElementById('draft').hidden = false;
    document.getElementById('draftLink').hidden = false;
    const status = document.getElementById('draftStatus');
    try {
        const response = await fetch('/2027-picks.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error('Could not load pick claims');
        const claims = confirmedClaims(await response.json());
        document.getElementById('claimCount').textContent = claims.length + (claims.length === 1 ? ' ticker claimed' : ' tickers claimed');
        if (!claims.length) {
            status.textContent = 'No confirmed calls have been posted yet.';
            return;
        }
        const list = document.createElement('ol');
        claims.forEach(({ ticker, manager }, index) => {
            const row = document.createElement('li');
            for (const [tag, value] of [['span', '#' + (index + 1)], ['strong', ticker], ['span', manager]]) {
                const cell = document.createElement(tag);
                cell.textContent = value;
                row.append(cell);
            }
            if (isAiManager(manager)) {
                row.classList.add('ai-claim');
                row.lastElementChild.textContent = manager + ' · AI';
            }
            list.append(row);
        });
        document.getElementById('draftList').replaceChildren(list);
        status.hidden = true;
    } catch {
        status.textContent = 'Pick claims are temporarily unavailable. Check again before calling a ticker.';
    }
}
loadDraft();
