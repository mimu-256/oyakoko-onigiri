import { getAccessToken, batchGet, commit, buildDocWrite, parseDocFields } from './firestore.js';
import { getJapanHolidays } from './japan-holidays.js';

export const CLOSED_MESSAGE = 'メッセージありがとうございます🍙\n本日は定休日のため、お返事までにお時間をいただく場合がございます。\nあらかじめご了承ください。\n\n※こちらは自動返信メッセージです。';
export const AFTER_HOURS_MESSAGE = 'メッセージありがとうございます🍙\nただいま営業時間外のため、お返事までにお時間をいただく場合がございます。\nあらかじめご了承ください。\n\n※こちらは自動返信メッセージです。';

export function japanDay(timestamp) {
  const date = new Date(timestamp + 9 * 60 * 60 * 1000);
  return { day: date.toISOString().slice(0, 10), weekday: date.getUTCDay() };
}

export function replyMessageAt(timestamp, holidays) {
  const { day, weekday } = japanDay(timestamp);
  if (weekday === 3) return CLOSED_MESSAGE;
  const local = new Date(timestamp + 9 * 60 * 60 * 1000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const earlyOpen = weekday === 0 || weekday === 6 || holidays.has(day);
  return minutes < (earlyOpen ? 7 : 10) * 60 || minutes >= 18 * 60 ? AFTER_HOURS_MESSAGE : null;
}

export async function verifySignature(raw, signature, secret) {
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key,
    Uint8Array.from(atob(signature), c => c.charCodeAt(0)), new TextEncoder().encode(raw));
}

// 送信前に原子的に枠を確保する。並行受信・Webhook再送でも1日1回を超えない。
// 送信失敗や通信結果不明時も枠を戻さず、重複送信を優先して防ぐ。
export async function claimDay(env, userId, day) {
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(userId))), b => b.toString(16).padStart(2, '0')).join('');
  const path = 'system/line_closed_reply_' + hash;
  const token = await getAccessToken(env);
  for (let attempt = 0; attempt < 3; attempt++) {
    const entries = await batchGet(env, token, [path], null);
    const doc = entries.find(entry => entry.found)?.document;
    const previous = parseDocFields(doc);
    if (previous?.day >= day) return false;
    const write = buildDocWrite(env.FIREBASE_PROJECT_ID, path, {
      day, claimedAt: { _type: 'timestamp', iso: new Date().toISOString() },
    }, doc ? undefined : false);
    if (doc) write.currentDocument = { updateTime: doc.updateTime };
    try {
      await commit(env, token, undefined, [write]);
      return true;
    } catch (error) {
      if (!['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED'].includes(error.code)) throw error;
    }
  }
  throw new Error('claim_conflict');
}

export async function processEvents(events, env, {
  now = Date.now(), claim = claimDay, send = fetch, holidayCalendar = getJapanHolidays,
} = {}) {
  const today = japanDay(now);
  if (!events.length) return;
  const holidays = today.weekday === 3 || today.weekday === 0 || today.weekday === 6
    ? new Set() : await holidayCalendar(Number(today.day.slice(0, 4)));
  const message = replyMessageAt(now, holidays);
  if (!message) return;
  for (const event of events) {
    if (event?.type !== 'message' || event.source?.type !== 'user' ||
        !/^U[0-9a-f]{32}$/i.test(event.source.userId || '') || !event.replyToken ||
        event.mode === 'standby' || !Number.isFinite(event.timestamp) ||
        japanDay(event.timestamp).day !== today.day ||
        replyMessageAt(event.timestamp, holidays) !== message) continue;
    if (!await claim(env, event.source.userId, today.day)) continue;
    const result = await send('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN,
        'Content-Type': 'application/json' },
      body: JSON.stringify({ replyToken: event.replyToken,
        messages: [{ type: 'text', text: message }] }),
    });
    if (!result.ok) throw new Error('line_reply_failed');
  }
}

export async function handleLineWebhook(request, env) {
  if (!env.LINE_CHANNEL_SECRET || !env.LINE_CHANNEL_ACCESS_TOKEN ||
      !env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    return new Response('not_configured', { status: 503 });
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 256000) return new Response('too_large', { status: 413 });
  if (!await verifySignature(raw, request.headers.get('x-line-signature'), env.LINE_CHANNEL_SECRET)) {
    return new Response('invalid_signature', { status: 401 });
  }
  let body;
  try { body = JSON.parse(raw); } catch { return new Response('invalid_json', { status: 400 }); }
  if (!Array.isArray(body?.events)) return new Response('invalid_events', { status: 400 });
  if (env.LINE_CLOSED_REPLY_ENABLED !== 'true') return new Response('OK');
  try {
    await processEvents(body.events, env);
    return new Response('OK');
  } catch {
    // メッセージ本文、ユーザーID、トークンはログ・エラー応答に出さない。
    return new Response('processing_failed', { status: 500 });
  }
}
