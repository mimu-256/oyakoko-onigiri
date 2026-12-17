import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { claimDay, processEvents, verifySignature, japanDay, replyMessageAt, CLOSED_MESSAGE, AFTER_HOURS_MESSAGE } from '../workers/reserve-orders-api/src/line-webhook.js';
import { getJapanHolidays, parseHolidayCsv } from '../workers/reserve-orders-api/src/japan-holidays.js';
import { HOLIDAY_DATES } from '../workers/reserve-orders-api/src/japan-holidays-data.js';
import api from '../workers/reserve-orders-api/src/index.js';

const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const env = { FIREBASE_PROJECT_ID: 'test', FIREBASE_CLIENT_EMAIL: 'line-test@example.test',
  FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\n' +
    Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----',
  LINE_CHANNEL_SECRET: 'test-secret', LINE_CHANNEL_ACCESS_TOKEN: 'test-token', LINE_CLOSED_REPLY_ENABLED: 'true' };
const originalFetch = globalThis.fetch;
const docs = new Map();
let version = 0;
globalThis.fetch = async (url, options) => {
  if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test' });
  const body = JSON.parse(options.body);
  if (url.endsWith(':batchGet')) return Response.json(body.documents.map(name =>
    docs.has(name) ? { found: structuredClone(docs.get(name)) } : { missing: name }));
  if (url.endsWith(':commit')) {
    for (const write of body.writes) {
      const old = docs.get(write.update.name);
      if ((write.currentDocument?.exists === false && old) ||
          (write.currentDocument?.updateTime && write.currentDocument.updateTime !== old?.updateTime)) {
        return Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 409 });
      }
    }
    for (const write of body.writes) docs.set(write.update.name,
      { ...structuredClone(write.update), updateTime: String(++version) });
    return Response.json({});
  }
  throw new Error('Unexpected network request: ' + url);
};
try {
  const holidays = new Set(HOLIDAY_DATES);
  const holidayCalendar = async () => holidays;
  const at = text => replyMessageAt(Date.parse(text + '+09:00'), holidays);
  assert.equal(at('2026-12-10T09:59:00'), AFTER_HOURS_MESSAGE);
  assert.equal(at('2026-12-10T10:00:00'), null);
  assert.equal(at('2026-12-10T17:59:00'), null);
  assert.equal(at('2026-12-10T18:00:00'), AFTER_HOURS_MESSAGE);
  for (const date of ['2026-12-12', '2026-12-13', '2027-01-01', '2027-03-22', '2026-09-22']) {
    assert.equal(at(date + 'T06:59:00'), AFTER_HOURS_MESSAGE);
    assert.equal(at(date + 'T07:00:00'), null);
    assert.equal(at(date + 'T09:00:00'), null);
    assert.equal(at(date + 'T17:59:00'), null);
    assert.equal(at(date + 'T18:00:00'), AFTER_HOURS_MESSAGE);
  }
  for (const time of ['00:00:00', '07:00:00', '12:00:00', '23:59:00']) {
    assert.equal(at('2026-12-09T' + time), CLOSED_MESSAGE);
    assert.equal(at('2027-05-05T' + time), CLOSED_MESSAGE, 'Wednesday holiday stays closed');
  }
  assert.throws(() => parseHolidayCsv('<html>error</html>'));
  const bundled = await getJapanHolidays(2027, { now: 1, fetchCalendar: async () => { throw Error('offline'); } });
  assert(bundled.has('2027-03-22'), 'official bundled substitute holiday works offline');
  await assert.rejects(getJapanHolidays(2099, { now: 2 }), /holiday_year_not_available/);
  const user = 'U' + 'a'.repeat(32);
  const wednesday = Date.parse('2026-12-09T12:00:00+09:00');
  const event = { type: 'message', source: { type: 'user', userId: user },
    timestamp: wednesday, replyToken: 'reply-test' };
  const sent = [];
  const send = async (url, options) => { sent.push(JSON.parse(options.body)); return new Response('OK'); };
  await Promise.all(Array.from({ length: 12 }, () => processEvents([event], env, { now: wednesday, send })));
  assert.equal(sent.length, 1, 'parallel events must send once');
  await processEvents([event, event], env, { now: wednesday, send });
  assert.equal(sent.length, 1, 'redelivery must not send again');
  await processEvents([{ ...event, source: { type: 'user', userId: 'U' + 'b'.repeat(32) } }], env, { now: wednesday, send });
  assert.equal(sent.length, 2, 'another user receives a reply');
  const nextWednesday = wednesday + 7 * 86400000;
  await processEvents([{ ...event, timestamp: nextWednesday }], env, { now: nextWednesday, send });
  assert.equal(sent.length, 3, 'next Wednesday resets');
  await processEvents([event, { ...event, type: 'follow' }, { ...event, source: { type: 'group' } }], env,
    { now: nextWednesday, send });
  await processEvents([{ ...event, timestamp: wednesday + 86400000 }], env,
    { now: wednesday + 86400000, send, holidayCalendar });
  assert.equal(sent.length, 3, 'old events, groups, follows and Thursday are ignored');
  assert.deepEqual(japanDay(Date.parse('2026-12-08T15:00:00Z')), { day: '2026-12-09', weekday: 3 });
  assert.deepEqual(japanDay(Date.parse('2026-12-09T15:00:00Z')), { day: '2026-12-10', weekday: 4 });
  const failedUser = 'U' + 'c'.repeat(32);
  await assert.rejects(processEvents([{ ...event, source: { type: 'user', userId: failedUser } }], env,
    { now: wednesday, send: async () => new Response('', { status: 500 }) }));
  assert.equal(await claimDay(env, failedUser, '2026-12-09'), false, 'uncertain delivery never retries');
  const thursdayMorning = Date.parse('2026-12-10T08:00:00+09:00');
  const thursdayEvening = Date.parse('2026-12-10T19:00:00+09:00');
  const afterHoursEvent = { ...event, source: { type: 'user', userId: 'U' + 'e'.repeat(32) } };
  await processEvents([{ ...afterHoursEvent, timestamp: thursdayMorning }], env,
    { now: thursdayMorning, send, holidayCalendar });
  assert.equal(sent.length, 4);
  assert.equal(sent.at(-1).messages[0].text, AFTER_HOURS_MESSAGE);
  await processEvents([{ ...afterHoursEvent, timestamp: thursdayEvening }], env,
    { now: thursdayEvening, send, holidayCalendar });
  assert.equal(sent.length, 4, 'morning and evening share one daily allowance');
  const fridayEvening = thursdayEvening + 86400000;
  await processEvents([{ ...afterHoursEvent, timestamp: fridayEvening }], env,
    { now: fridayEvening, send, holidayCalendar });
  assert.equal(sent.length, 5, 'next day has a fresh allowance');
  await processEvents([{ ...event, timestamp: Date.parse('2026-12-11T12:00:00+09:00'),
    source: { type: 'user', userId: 'U' + 'd'.repeat(32) } }], env,
    { now: fridayEvening, send, holidayCalendar });
  assert.equal(sent.length, 5, 'delayed daytime event is not sent an after-hours reply');
  const raw = JSON.stringify({ events: [] });
  const signature = createHmac('sha256', env.LINE_CHANNEL_SECRET).update(raw).digest('base64');
  assert.equal(await verifySignature(raw, signature, env.LINE_CHANNEL_SECRET), true);
  assert.equal(await verifySignature(raw + ' ', signature, env.LINE_CHANNEL_SECRET), false);
  const request = sig => new Request('https://example.test/v1/line/webhook', { method: 'POST',
    headers: { 'x-line-signature': sig }, body: raw });
  assert.equal((await api.fetch(request(signature), env)).status, 200);
  assert.equal((await api.fetch(request('invalid'), env)).status, 401);
  assert.equal((await api.fetch(request(signature), {})).status, 503);
  console.log('OK: 平日/土日祝の開閉境界・水曜祝日・振替/国民の休日・取得失敗時代替・1日1回・並行12件・署名・Webhook（外部送信なし）');
} finally { globalThis.fetch = originalFetch; }
