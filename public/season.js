// Change the active year when deploying the confirmed roster in managers.json.
const competitionSeason = (() => {
    const year = 2026;
    // Full-day exchange closures, https://www.nyse.com/trade/hours-calendars
    const holidays = {
        2026: ['01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25'],
        2027: ['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24']
    };
    // Scheduled 1 p.m. equity closes. Full-day holidays still take precedence.
    const earlyCloses = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);
    const clock = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    const openMinute = 9 * 60 + 30;
    const normalClose = 16 * 60;
    function isTradingDay(date) {
        const key = [date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
        return date.getDay() !== 0 && date.getDay() !== 6 && !holidays[date.getFullYear()]?.includes(key);
    }
    function firstTradingDay() {
        const day = new Date(year, 0, 1);
        while (!isTradingDay(day)) day.setDate(day.getDate() + 1);
        return day;
    }
    function sessionDateInfo(date) {
        const [y, m, d] = date.split('-').map(Number);
        const day = new Date(y, m - 1, d);
        const closeMinute = earlyCloses.has(date) ? 13 * 60 : normalClose;
        return { tradingDay: isTradingDay(day), closeMinute, early: closeMinute < normalClose };
    }

    function marketClock(time = Date.now()) {
        const timestamp = Number(time);
        const parts = Object.fromEntries(clock.formatToParts(timestamp).map(({ type, value }) => [type, value]));
        const date = `${parts.year}-${parts.month}-${parts.day}`;
        const minute = Number(parts.hour) * 60 + Number(parts.minute);
        const elapsed = minute * 60000 + Number(parts.second) * 1000 + timestamp % 1000;
        const { tradingDay, closeMinute, early } = sessionDateInfo(date);
        const closeAt = timestamp - elapsed + closeMinute * 60000;
        const openAt = timestamp - elapsed + openMinute * 60000;
        return { date, tradingDay, early, openAt, closeAt, isOpen: tradingDay && timestamp >= openAt && timestamp < closeAt };
    }

    function closedEarlySession(time = Date.now()) {
        const session = marketClock(time);
        if (session.tradingDay && time >= session.openAt) {
            return session.early && time >= session.closeAt ? session : null;
        }
        // An unfinished early-close snapshot should not become fresh on a holiday.
        const day = new Date(session.date + 'T12:00:00Z');
        for (let i = 0; i < 7; i++) {
            day.setUTCDate(day.getUTCDate() - 1);
            const date = day.toISOString().slice(0, 10);
            const previous = sessionDateInfo(date);
            if (!previous.tradingDay) continue;
            return previous.early ? marketClock(Date.parse(date + 'T22:00:00Z')) : null;
        }
        return null;
    }

    function hasClosingQuotes(rows, session) {
        return Array.isArray(rows) && rows.length > 0 && rows.every(row => {
            const dailySession = row?.dailySession;
            const time = dailySession?.asOf;
            return Number.isFinite(dailySession?.returnPct) && Number.isFinite(time)
                && time >= session.closeAt && marketClock(time).date === session.date;
        });
    }

    return { year, firstTradingDay, isTradingDay, marketClock, closedEarlySession, hasClosingQuotes };
})();
if (typeof module !== 'undefined') module.exports = competitionSeason;
