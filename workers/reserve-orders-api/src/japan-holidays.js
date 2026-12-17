import { HOLIDAY_DATES, HOLIDAY_YEARS } from './japan-holidays-data.js';

export const HOLIDAY_SOURCE = 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv';
let cached = { dates: new Set(HOLIDAY_DATES), years: new Set(HOLIDAY_YEARS) };
let refreshAfter = 0;
let pending;

export function parseHolidayCsv(raw) {
  const dates = new Set();
  const years = new Set();
  for (const match of raw.matchAll(/^(\d{4})\/(\d{1,2})\/(\d{1,2}),/gm)) {
    dates.add(`${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`);
    years.add(Number(match[1]));
  }
  if (dates.size < 16) throw new Error('invalid_holiday_calendar');
  return { dates, years };
}

// 公式CSVを最長1日キャッシュ。取得できない間は同梱の公式データを使用する。
export async function getJapanHolidays(year, { now = Date.now(), fetchCalendar = fetch } = {}) {
  if (now >= refreshAfter && !pending) {
    pending = (async () => {
      try {
        const response = await fetchCalendar(HOLIDAY_SOURCE, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('holiday_fetch_failed');
        // 日付の列だけ読むので、Shift_JISの名称は解釈しない。
        const fresh = parseHolidayCsv(await response.text());
        cached = { dates: new Set([...cached.dates].filter(day =>
          !fresh.years.has(Number(day.slice(0, 4)))).concat([...fresh.dates])),
          years: new Set([...cached.years, ...fresh.years]) };
        refreshAfter = now + 86400000;
      } catch {
        refreshAfter = now + 300000;
      }
    })().finally(() => { pending = undefined; });
  }
  if (pending) await pending;
  if (!cached.years.has(year)) throw new Error('holiday_year_not_available');
  return cached.dates;
}
