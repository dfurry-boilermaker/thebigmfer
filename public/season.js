// Change the active year when deploying the confirmed roster in managers.json.
const competitionSeason = (() => {
    const year = 2026;
    // Full-day exchange closures, https://www.nyse.com/trade/hours-calendars
    const holidays = {
        2026: ['01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25'],
        2027: ['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24']
    };
    function isTradingDay(date) {
        const key = [date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
        return date.getDay() !== 0 && date.getDay() !== 6 && !holidays[date.getFullYear()]?.includes(key);
    }
    function firstTradingDay() {
        const day = new Date(year, 0, 1);
        while (!isTradingDay(day)) day.setDate(day.getDate() + 1);
        return day;
    }
    return { year, firstTradingDay, isTradingDay };
})();
if (typeof module !== 'undefined') module.exports = competitionSeason;
