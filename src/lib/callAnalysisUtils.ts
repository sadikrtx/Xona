import { getCallOutcomeBadgeMeta, getSummaryFirstLine } from './callHistoryUtils';
import type { TenantCallRecord } from '../types/xona';

export type CallSentiment = 'positive' | 'neutral' | 'negative';

export interface CallAiAnalysis {
  summary: string;
  customerWant: string;
  sentiment: CallSentiment;
  sentimentLabel: string;
  sentimentClass: string;
  nextAction: string;
  needsFollowUp: boolean;
}

export interface DashboardWantCount {
  label: string;
  count: number;
}

export interface DashboardAiInsights {
  analyzedCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  followUpCount: number;
  unansweredTotal: number;
  topWants: DashboardWantCount[];
}

function getSearchCorpus(call: TenantCallRecord): string {
  return [
    call.summary || '',
    call.callPurpose || '',
    call.transcript || '',
    call.outcome || '',
    call.status || '',
  ]
    .join(' ')
    .toLowerCase();
}

export function analyzeCall(call: TenantCallRecord): CallAiAnalysis {
  const outcomeMeta = getCallOutcomeBadgeMeta(call);
  const corpus = getSearchCorpus(call);
  const unansweredCount = Array.isArray(call.unanswered)
    ? call.unanswered.filter((q) => typeof q === 'string' && q.trim().length > 0).length
    : 0;

  // Real summary only — fall back to a short first line from transcript if summary is empty
  const cleanSummary = getSummaryFirstLine(call.summary);
  let summary = cleanSummary;
  if (!summary && call.transcript?.trim()) {
    const firstLine = call.transcript
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (firstLine) {
      summary = firstLine.length > 140 ? `${firstLine.slice(0, 137)}…` : firstLine;
    }
  }
  if (!summary) {
    summary =
      outcomeMeta.category === 'missed'
        ? 'কলটি উত্তর না পাওয়ায় মিসড হয়েছে।'
        : 'কলের সংক্ষিপ্ত সারাংশ তৈরি হয়নি।';
  }

  // Extract customer want from real outcome, purpose, summary, and transcript keywords
  let customerWant = 'সাধারণ তথ্য অনুসন্ধান';
  if (outcomeMeta.category === 'confirmed') {
    customerWant = call.orderId ? `অর্ডার #${call.orderId} কনফার্ম` : 'অর্ডার কনফার্মেশন';
  } else if (outcomeMeta.category === 'cancelled') {
    customerWant = call.orderId ? `অর্ডার #${call.orderId} বাতিল` : 'অর্ডার বাতিল';
  } else if (/(callback|কলব্যাক|পরে কল|ব্যস্ত|reschedule|অন্য সময়|পরে কথা)/.test(corpus)) {
    customerWant = 'পরে কল / রিশিডিউল';
  } else if (/(অভিযোগ|খারাপ|ভাঙা|নষ্ট|রিটার্ন|refund|ফেরত|return|সমস্যা|ভুল পণ্য|complaint)/.test(corpus)) {
    customerWant = 'রিটার্ন / অভিযোগ সমাধান';
  } else if (/(ডেলিভারি|কুরিয়ার|কবে পাব|কখন পাব|ট্র্যাক|tracking|parcel|pathao|steadfast|delivery)/.test(corpus)) {
    customerWant = 'ডেলিভারি ও ট্র্যাকিং তথ্য';
  } else if (/(দাম|কত|price|মুল্য|মূল্য|চার্জ|ডিসকাউন্ট|discount|অফার)/.test(corpus)) {
    customerWant = 'দাম ও অফার জানতে চেয়েছেন';
  } else if (/(অর্ডার|order|কিনতে|নিতে চাই|কনফার্ম|বুকিং)/.test(corpus)) {
    customerWant = 'অর্ডার সংক্রান্ত সহায়তা';
  } else if (outcomeMeta.category === 'handoff') {
    customerWant = 'স্টাফের সাথে সরাসরি কথা';
  } else if (outcomeMeta.category === 'missed') {
    customerWant = 'কলব্যাক প্রয়োজন (মিসড কল)';
  }

  // Determine honest sentiment from real outcome & transcript signals
  let sentiment: CallSentiment = 'neutral';
  if (
    outcomeMeta.category === 'cancelled' ||
    /(রাগ|অসন্তুষ্ট|খারাপ|বিরক্ত|ভাঙা|নষ্ট|প্রতারণা|অভিযোগ|ভুল|complaint|bad|angry|cancel|refund)/.test(
      corpus,
    )
  ) {
    sentiment = 'negative';
  } else if (
    outcomeMeta.category === 'confirmed' ||
    /(ধন্যবাদ|ভালো|দারুণ|খুশি|ঠিক আছে|হ্যাঁ|কনফার্ম|নিশ্চয়|great|thanks|thank you|good|perfect|confirmed)/.test(
      corpus,
    )
  ) {
    sentiment = 'positive';
  }

  const sentimentLabel =
    sentiment === 'positive'
      ? 'ইতিবাচক'
      : sentiment === 'negative'
        ? 'সতর্কতা / অসন্তুষ্ট'
        : 'সাধারণ';

  const sentimentClass =
    sentiment === 'positive'
      ? 'bg-[#2FBF71]/16 text-[#187A45] dark:text-[#6EE7A8]'
      : sentiment === 'negative'
        ? 'bg-[#E4572E]/16 text-[#B53714] dark:text-[#FF9E82]'
        : 'bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 text-[#355952] dark:text-[#C5DBD5]';

  // Concrete next action
  let nextAction = 'কোনো অতিরিক্ত করণীয় নেই';
  let needsFollowUp = false;

  if (outcomeMeta.category === 'missed') {
    nextAction = 'দ্রুত কাস্টমারকে কলব্যাক করুন';
    needsFollowUp = true;
  } else if (/(callback|কলব্যাক|পরে কল|reschedule|অন্য সময়|পরে কথা)/.test(corpus)) {
    nextAction = 'নির্ধারিত সময়ে পুনরায় কল করুন';
    needsFollowUp = true;
  } else if (sentiment === 'negative' || outcomeMeta.category === 'cancelled') {
    nextAction =
      outcomeMeta.category === 'cancelled'
        ? 'বাতিলের কারণ পর্যালোচনা ও অর্ডার আপডেট করুন'
        : 'স্টাফের মাধ্যমে দ্রুত সমাধান নিশ্চিত করুন';
    needsFollowUp = true;
  } else if (unansweredCount > 0) {
    nextAction = 'অসম্পূর্ণ প্রশ্নের উত্তর জ্ঞানভাণ্ডারে যোগ করুন';
    needsFollowUp = true;
  } else if (outcomeMeta.category === 'confirmed') {
    nextAction = 'অর্ডারটি প্যাকিং ও কুরিয়ারে পাঠানোর প্রস্তুতি নিন';
  } else if (outcomeMeta.category === 'handoff') {
    nextAction = 'স্টাফ ফলো-আপ সম্পন্ন হয়েছে কিনা যাচাই করুন';
  }

  return {
    summary,
    customerWant,
    sentiment,
    sentimentLabel,
    sentimentClass,
    nextAction,
    needsFollowUp,
  };
}

export function computeDashboardInsights(calls: TenantCallRecord[]): DashboardAiInsights | null {
  if (!calls || calls.length === 0) return null;

  let positiveCount = 0;
  let neutralCount = 0;
  let negativeCount = 0;
  let followUpCount = 0;
  let unansweredTotal = 0;
  const wantMap = new Map<string, number>();

  for (const call of calls) {
    const analysis = analyzeCall(call);
    if (analysis.sentiment === 'positive') positiveCount += 1;
    else if (analysis.sentiment === 'negative') negativeCount += 1;
    else neutralCount += 1;

    if (analysis.needsFollowUp) followUpCount += 1;
    if (Array.isArray(call.unanswered)) {
      unansweredTotal += call.unanswered.filter(
        (q) => typeof q === 'string' && q.trim().length > 0,
      ).length;
    }

    // Group dynamic order-specific wants so dashboard chips stay clean
    const bucket = analysis.customerWant.startsWith('অর্ডার #')
      ? analysis.customerWant.includes('কনফার্ম')
        ? 'অর্ডার কনফার্মেশন'
        : 'অর্ডার বাতিল'
      : analysis.customerWant;
    wantMap.set(bucket, (wantMap.get(bucket) ?? 0) + 1);
  }

  const topWants = Array.from(wantMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    analyzedCount: calls.length,
    positiveCount,
    neutralCount,
    negativeCount,
    followUpCount,
    unansweredTotal,
    topWants,
  };
}
