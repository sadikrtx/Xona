import type { Timestamp } from 'firebase/firestore';
import {
  KNOWLEDGE_CATEGORIES,
  toBanglaNumber,
  type KnowledgeItemRecord,
} from '../types/xona';

const STOP_WORDS = new Set([
  'কি',
  'কী',
  'কে',
  'কেন',
  'কোথায়',
  'কখন',
  'কত',
  'কোন',
  'কোনটা',
  'আছে',
  'হয়',
  'হবে',
  'করা',
  'যাবে',
  'যায়',
  'না',
  'নাকি',
  'একটু',
  'বলুন',
  'বলেন',
  'জানতে',
  'চাই',
  'আমি',
  'আপনার',
  'আপনাদের',
  'আমার',
  'এটা',
  'ওটা',
  'এই',
  'সেই',
  'এর',
  'তে',
  'থেকে',
  'জন্য',
  'দিয়ে',
  'করে',
  'এবং',
  'আর',
  'বা',
  'ও',
  'the',
  'is',
  'are',
  'a',
  'an',
  'to',
  'of',
  'in',
  'for',
  'do',
  'you',
  'have',
  'what',
  'how',
  'much',
  'can',
  'i',
]);

export function normalizeKnowledgeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[?!।,.;:'"()[\]{}\-_/\\|@#$%^&*+=~`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeKnowledgeText(text: string): string[] {
  const normalized = normalizeKnowledgeText(text);
  if (!normalized) return [];
  const rawTokens = normalized.split(' ').filter((t) => t.length >= 2);
  const meaningful = rawTokens.filter((t) => !STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : rawTokens;
}

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 3 && longer.startsWith(shorter)) {
    return 0.85;
  }
  if (shorter.length >= 4 && longer.includes(shorter)) {
    return 0.7;
  }
  return 0;
}

export interface KnowledgeMatchResult {
  found: boolean;
  item: KnowledgeItemRecord | null;
  confidence: 'high' | 'medium' | 'none';
  score: number;
  answerText: string;
  sourceTitle: string;
  sourceCategoryLabel: string;
  sourceTypeLabel: string;
}

export function matchKnowledgeAnswer(
  question: string,
  activeItems: KnowledgeItemRecord[],
): KnowledgeMatchResult {
  const cleanQuestion = normalizeKnowledgeText(question);
  const eligible = activeItems.filter((item) => item.active && item.body.trim().length > 0);

  if (!cleanQuestion || eligible.length === 0) {
    return {
      found: false,
      item: null,
      confidence: 'none',
      score: 0,
      answerText: '',
      sourceTitle: '',
      sourceCategoryLabel: '',
      sourceTypeLabel: '',
    };
  }

  const qTokens = tokenizeKnowledgeText(cleanQuestion);
  let bestItem: KnowledgeItemRecord | null = null;
  let bestScore = 0;

  for (const item of eligible) {
    const cleanTitle = normalizeKnowledgeText(item.title);
    const cleanBody = normalizeKnowledgeText(item.body);

    let score = 0;

    if (cleanTitle === cleanQuestion) {
      score += 120;
    } else if (
      cleanTitle.length >= 4 &&
      (cleanQuestion.includes(cleanTitle) || cleanTitle.includes(cleanQuestion))
    ) {
      score += 80;
    }

    const titleTokens = tokenizeKnowledgeText(cleanTitle);
    const bodyTokens = tokenizeKnowledgeText(cleanBody);

    let titleHits = 0;
    let bodyHits = 0;

    for (const qt of qTokens) {
      let bestTitleSim = 0;
      for (const tt of titleTokens) {
        const sim = tokenSimilarity(qt, tt);
        if (sim > bestTitleSim) bestTitleSim = sim;
      }
      if (bestTitleSim > 0) {
        titleHits += bestTitleSim;
      }

      let bestBodySim = 0;
      for (const bt of bodyTokens) {
        const sim = tokenSimilarity(qt, bt);
        if (sim > bestBodySim) bestBodySim = sim;
      }
      if (bestBodySim > 0) {
        bodyHits += bestBodySim;
      }
    }

    if (qTokens.length > 0) {
      const titleCoverage = titleHits / qTokens.length;
      const bodyCoverage = bodyHits / qTokens.length;
      score += titleCoverage * 65 + bodyCoverage * 35;
      // Slight tie-breaker favoring direct FAQ items over general blocks
      if (item.type === 'faq' && (titleHits > 0 || bodyHits > 0)) {
        score += 4;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  if (!bestItem || bestScore < 24) {
    return {
      found: false,
      item: null,
      confidence: 'none',
      score: Math.round(bestScore),
      answerText: '',
      sourceTitle: '',
      sourceCategoryLabel: '',
      sourceTypeLabel: '',
    };
  }

  const catMeta = KNOWLEDGE_CATEGORIES.find((c) => c.id === bestItem.category);
  return {
    found: true,
    item: bestItem,
    confidence: bestScore >= 55 ? 'high' : 'medium',
    score: Math.round(bestScore),
    answerText: bestItem.body.trim(),
    sourceTitle: bestItem.title.trim(),
    sourceCategoryLabel: catMeta?.label ?? 'অন্যান্য',
    sourceTypeLabel: bestItem.type === 'faq' ? 'প্রশ্ন-উত্তর' : 'তথ্য ব্লক',
  };
}

export interface FreshnessInfo {
  relative: string;
  exact: string;
  stale: boolean;
}

export function formatFreshnessBangla(
  input: Date | Timestamp | null | undefined,
  nowMs: number = Date.now(),
): FreshnessInfo {
  if (!input) {
    return { relative: 'এখনো যাচাই হয়নি', exact: '—', stale: true };
  }

  const date =
    input instanceof Date
      ? input
      : typeof input.toDate === 'function'
        ? input.toDate()
        : null;

  if (!date || Number.isNaN(date.getTime())) {
    return { relative: 'এখনো যাচাই হয়নি', exact: '—', stale: true };
  }

  const diffMs = Math.max(0, nowMs - date.getTime());
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  let relative = 'এইমাত্র';
  if (diffMins >= 1 && diffMins < 60) {
    relative = `${toBanglaNumber(diffMins)} মিনিট আগে`;
  } else if (diffHours >= 1 && diffHours < 24) {
    relative = `${toBanglaNumber(diffHours)} ঘণ্টা আগে`;
  } else if (diffDays >= 1) {
    relative = `${toBanglaNumber(diffDays)} দিন আগে`;
  }

  let exact = '—';
  try {
    exact = new Intl.DateTimeFormat('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    exact = '—';
  }

  return {
    relative,
    exact,
    stale: diffHours >= 24,
  };
}

export function generateRotatedApiKey(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(28);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < bytes.length; i += 1) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return `xona_live_${token}`;
}
