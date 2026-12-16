import { doc, runTransaction, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { getDhakaDateKey } from './launchDefaults';

const VISITOR_ID_STORAGE_KEY = 'xona_demo_visitor_id';
const VISITOR_DAILY_CALLS_KEY = 'xona_demo_daily_calls_v1';
export const DEMO_LAST_SESSION_STORAGE_KEY = 'xona_demo_last_session_id';
export const DEMO_VISITOR_QUOTA_EVENT = 'xona-demo-visitor-quota-updated';

export function getOrCreateDemoVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const nextId = `v_${randomPart.slice(0, 32)}`;
    window.localStorage.setItem(VISITOR_ID_STORAGE_KEY, nextId);
    return nextId;
  } catch {
    return `v_${Date.now()}`;
  }
}

export function readVisitorDailyDemoCallCount(todayKey: string): number {
  try {
    const raw = window.localStorage.getItem(VISITOR_DAILY_CALLS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { dateKey?: string; count?: number };
    if (parsed.dateKey !== todayKey) return 0;
    return Math.max(0, Math.floor(Number(parsed.count || 0)));
  } catch {
    return 0;
  }
}

export function incrementVisitorDailyDemoCallCount(todayKey: string): number {
  const next = readVisitorDailyDemoCallCount(todayKey) + 1;
  try {
    window.localStorage.setItem(
      VISITOR_DAILY_CALLS_KEY,
      JSON.stringify({ dateKey: todayKey, count: next }),
    );
    window.dispatchEvent(
      new CustomEvent(DEMO_VISITOR_QUOTA_EVENT, {
        detail: { dateKey: todayKey, count: next },
      }),
    );
  } catch {
    // Ignore storage restriction
  }
  return next;
}

export function createDemoSessionId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `demo_${Date.now()}_${rand}`;
}

export async function recordDemoSessionConnected(
  db: Firestore,
  params: {
    widgetKey: string;
    tenantId: string;
    todayKey?: string;
  },
): Promise<{ sessionId: string; nextVisitorCallCount: number }> {
  const todayKey = params.todayKey || getDhakaDateKey();
  const visitorId = getOrCreateDemoVisitorId();
  const sessionId = createDemoSessionId();
  const origin = typeof window !== 'undefined' ? window.location.origin.slice(0, 200) : '';

  try {
    window.localStorage.setItem(DEMO_LAST_SESSION_STORAGE_KEY, sessionId);
  } catch {
    // Ignore storage restriction
  }

  const nextVisitorCallCount = incrementVisitorDailyDemoCallCount(todayKey);

  try {
    await setDoc(doc(db, 'demoSessions', sessionId), {
      sessionId,
      visitorId,
      widgetKey: params.widgetKey,
      tenantId: params.tenantId,
      origin,
      status: 'started',
      durationSeconds: 0,
      minutesUsed: 0,
      endedByCap: false,
      privacyAccepted: true,
      dateKey: todayKey,
      convertedToSignup: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Demo session start log skipped:', err);
  }

  return { sessionId, nextVisitorCallCount };
}

export async function recordDemoSessionEnded(
  db: Firestore,
  params: {
    sessionId: string | null;
    durationSeconds: number;
    capMinutes: number;
    todayKey?: string;
  },
): Promise<{ safeSecs: number; minutesUsed: number; endedByCap: boolean }> {
  const todayKey = params.todayKey || getDhakaDateKey();
  const safeCap = Math.max(1, Math.min(15, Math.round(params.capMinutes || 2)));
  const safeSecs = Math.max(
    0,
    Math.min(safeCap * 60 + 30, Math.round(params.durationSeconds || 0)),
  );
  const minutesUsed = Math.min(3, Math.max(0.1, Number((safeSecs / 60).toFixed(2))));
  const endedByCap = safeSecs >= safeCap * 60 - 2;

  if (params.sessionId) {
    try {
      await setDoc(
        doc(db, 'demoSessions', params.sessionId),
        {
          status: endedByCap ? 'capped' : 'completed',
          durationSeconds: safeSecs,
          minutesUsed,
          endedByCap,
          endedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (err) {
      console.warn('Demo session completion update skipped:', err);
    }
  }

  try {
    const usageRef = doc(db, 'settings', 'demoUsage');
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      if (!snap.exists()) {
        tx.set(usageRef, {
          totalCalls: 1,
          totalMinutesUsed: minutesUsed,
          todayCalls: 1,
          todayMinutesUsed: minutesUsed,
          todayDateKey: todayKey,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const prev = snap.data();
      const sameDay = prev.todayDateKey === todayKey;
      const nextTotalCalls = Math.max(0, Number(prev.totalCalls || 0)) + 1;
      const nextTotalMinutes = Number(
        (Math.max(0, Number(prev.totalMinutesUsed || 0)) + minutesUsed).toFixed(2),
      );
      const nextTodayCalls = sameDay ? Math.max(0, Number(prev.todayCalls || 0)) + 1 : 1;
      const nextTodayMinutes = sameDay
        ? Number((Math.max(0, Number(prev.todayMinutesUsed || 0)) + minutesUsed).toFixed(2))
        : minutesUsed;

      tx.update(usageRef, {
        totalCalls: nextTotalCalls,
        totalMinutesUsed: nextTotalMinutes,
        todayCalls: nextTodayCalls,
        todayMinutesUsed: nextTodayMinutes,
        todayDateKey: todayKey,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    console.warn('Demo usage counter update skipped:', err);
  }

  return { safeSecs, minutesUsed, endedByCap };
}
