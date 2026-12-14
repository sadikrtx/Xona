import React, { useState } from 'react';
import {
  Check,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { isSafeIntegrationHttpsUrl } from '../../lib/integrationsUtils';
import {
  KNOWLEDGE_CATEGORIES,
  toBanglaNumber,
  type KnowledgeCategoryId,
  type KnowledgeItemType,
} from '../../types/xona';
import type { KnowledgeItemDraft } from './KnowledgeItemModal';

interface KnowledgeImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportItems: (drafts: KnowledgeItemDraft[]) => Promise<void>;
}

type ImportSourceTab = 'file' | 'url';

interface ParsedImportRow {
  id: string;
  selected: boolean;
  type: KnowledgeItemType;
  category: KnowledgeCategoryId;
  title: string;
  body: string;
}

function makeRowId(idx: number): string {
  return `imp_${Date.now().toString(36)}_${idx}`;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function guessCategory(text: string): KnowledgeCategoryId {
  const low = text.toLowerCase();
  if (/ডেলিভারি|কুরিয়ার|delivery|shipping|charge/.test(low)) return 'delivery';
  if (/রিটার্ন|রিফান্ড|ফেরত|return|refund|exchange/.test(low)) return 'returns';
  if (/পেমেন্ট|বিকাশ|নগদ|ক্যাশ|payment|bkash|nagad|cod/.test(low)) return 'payment';
  if (/অর্ডার|order|কিনব|বুকিং/.test(low)) return 'order_process';
  if (/দাম|প্রাইস|পণ্য|প্রোডাক্ট|price|product|টাকা|৳/.test(low)) return 'products';
  if (/অফিস|ঠিকানা|সময়|যোগাযোগ|address|hours|location/.test(low)) return 'business';
  return 'other';
}

function parseCsvText(raw: string): ParsedImportRow[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const rows: ParsedImportRow[] = [];
  lines.forEach((line, idx) => {
    const cols = splitCsvLine(line);
    if (cols.length < 2) return;
    const col0 = cols[0].replace(/^["']|["']$/g, '').trim();
    const col1 = cols[1].replace(/^["']|["']$/g, '').trim();
    if (!col0 || !col1) return;
    if (
      idx === 0 &&
      /^(question|title|প্রশ্ন|শিরোনাম)$/i.test(col0) &&
      /^(answer|body|উত্তর|বিবরণ)$/i.test(col1)
    ) {
      return;
    }
    const rawCat = (cols[2] || '').trim().toLowerCase();
    const validCat = KNOWLEDGE_CATEGORIES.find((c) => c.id === rawCat)?.id;
    rows.push({
      id: makeRowId(idx),
      selected: true,
      type: col0.endsWith('?') || col0.endsWith('কি') ? 'faq' : 'block',
      category: validCat ?? guessCategory(`${col0} ${col1}`),
      title: col0.slice(0, 200),
      body: col1.slice(0, 3500),
    });
  });
  return rows.slice(0, 40);
}

function parseStructuredText(raw: string, fallbackTitle: string): ParsedImportRow[] {
  const cleaned = raw.replace(/\r/g, '').trim();
  if (!cleaned) return [];

  // Try Q:/A: or প্রশ্ন:/উত্তর: pairs first
  const qaMatches = cleaned.match(
    /(?:^|\n)\s*(?:Q|প্রশ্ন)\s*[:ঃ]\s*(.+)\n\s*(?:A|উত্তর)\s*[:ঃ]\s*([\s\S]+?)(?=\n\s*(?:Q|প্রশ্ন)\s*[:ঃ]|$)/gi,
  );
  if (qaMatches && qaMatches.length > 0) {
    return qaMatches
      .map((block, idx): ParsedImportRow | null => {
        const lines = block.trim().split('\n');
        const q = lines[0].replace(/^\s*(?:Q|প্রশ্ন)\s*[:ঃ]\s*/i, '').trim();
        const a = lines
          .slice(1)
          .join('\n')
          .replace(/^\s*(?:A|উত্তর)\s*[:ঃ]\s*/i, '')
          .trim();
        if (!q || !a) return null;
        return {
          id: makeRowId(idx),
          selected: true,
          type: 'faq',
          category: guessCategory(`${q} ${a}`),
          title: q.slice(0, 200),
          body: a.slice(0, 3500),
        };
      })
      .filter((x): x is ParsedImportRow => x !== null)
      .slice(0, 40);
  }

  // Otherwise split by blank lines or markdown headings into clean knowledge blocks
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 20);

  if (paragraphs.length === 0) {
    return [
      {
        id: makeRowId(0),
        selected: true,
        type: 'block',
        category: guessCategory(cleaned),
        title: fallbackTitle.slice(0, 200),
        body: cleaned.slice(0, 3500),
      },
    ];
  }

  const rows: ParsedImportRow[] = [];
  paragraphs.slice(0, 25).forEach((para, idx) => {
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    const firstLine = lines[0].replace(/^#+\s*/, '');
    const rest = lines.slice(1).join('\n').trim();
    const title =
      rest.length >= 15 && firstLine.length <= 120
        ? firstLine
        : `${fallbackTitle} — অংশ ${toBanglaNumber(idx + 1)}`;
    const body = rest.length >= 15 && firstLine.length <= 120 ? rest : para;
    rows.push({
      id: makeRowId(idx),
      selected: true,
      type: title.endsWith('?') ? 'faq' : 'block',
      category: guessCategory(`${title} ${body}`),
      title: title.slice(0, 200),
      body: body.slice(0, 3500),
    });
  });
  return rows;
}

/**
 * Best-effort client-side PDF text extraction for uncompressed UTF-8/ASCII PDF text streams.
 * Falls back cleanly with a clear Bangla note if the PDF is scanned/compressed.
 */
function extractReadablePdfText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('latin1');
  const raw = decoder.decode(bytes);
  const chunks: string[] = [];

  // Pull text inside PDF text-showing parentheses (...) within BT ... ET blocks
  const regex = /\(([^()\\]{3,300})\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const candidate = match[1]
      .replace(/[^\x20-\x7E\u0980-\u09FF\n]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (candidate.length >= 3 && /[A-Za-z0-9\u0980-\u09FF]/.test(candidate)) {
      chunks.push(candidate);
    }
    if (chunks.length >= 400) break;
  }

  return chunks.join('\n').trim();
}

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/\s+/g, ' ').trim()
    : 'ওয়েবসাইট তথ্য';
  const bodyOnly = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(h1|h2|h3|p|li|div|section|br)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text: bodyOnly };
}

export function KnowledgeImportModal({
  open,
  onClose,
  onImportItems,
}: KnowledgeImportModalProps) {
  const { workerUrl } = useSiteSettings();
  const cleanWorkerUrl = workerUrl.trim().replace(/\/+$/, '');

  const [tab, setTab] = useState<ImportSourceTab>('file');
  const [rows, setRows] = useState<ParsedImportRow[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // URL import state
  const [urlInput, setUrlInput] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);

  // Paste assist fallback
  const [pasteText, setPasteText] = useState('');

  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const selectedCount = rows.filter((r) => r.selected).length;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setInfoMsg(null);

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const baseName = file.name.replace(/\.[^.]+$/, '');
    setSourceLabel(file.name);

    try {
      if (ext === 'csv') {
        const text = await file.text();
        const parsed = parseCsvText(text);
        if (parsed.length === 0) {
          setErrorMsg(
            'CSV ফাইল থেকে বৈধ সারি পাওয়া যায়নি। প্রথম কলামে প্রশ্ন/শিরোনাম এবং দ্বিতীয় কলামে উত্তর/বিবরণ রাখুন।',
          );
          return;
        }
        setRows(parsed);
        setInfoMsg(`${file.name} থেকে ${toBanglaNumber(parsed.length)}টি আইটেম প্রস্তুত হয়েছে।`);
      } else if (ext === 'txt' || ext === 'md') {
        const text = await file.text();
        const parsed = parseStructuredText(text, baseName);
        if (parsed.length === 0) {
          setErrorMsg('ফাইলটি খালি — কোনো পাঠ্য তথ্য পাওয়া যায়নি।');
          return;
        }
        setRows(parsed);
        setInfoMsg(`${file.name} থেকে ${toBanglaNumber(parsed.length)}টি ব্লক/প্রশ্ন তৈরি হয়েছে।`);
      } else if (ext === 'pdf') {
        const buf = await file.arrayBuffer();
        const extracted = extractReadablePdfText(buf);
        if (extracted.length < 30) {
          setErrorMsg(
            'এই PDF ফাইলটি কমপ্রেসড বা স্ক্যান করা ছবি। অনুগ্রহ করে PDF থেকে টেক্সট কপি করে নিচের “টেক্সট পেস্ট” বক্সে দিন।',
          );
          return;
        }
        const parsed = parseStructuredText(extracted, baseName);
        setRows(parsed);
        setInfoMsg(
          `PDF থেকে ${toBanglaNumber(parsed.length)}টি অংশ পড়া হয়েছে। সেভের আগে শিরোনাম ও লেখা মিলিয়ে নিন।`,
        );
      } else {
        setErrorMsg('শুধু .csv, .txt, .md বা .pdf ফাইল আপলোড করা যাবে।');
      }
    } catch {
      setErrorMsg('ফাইলটি পড়া যায়নি। অনুগ্রহ করে অন্য ফাইল চেষ্টা করুন বা নিচে টেক্সট পেস্ট করুন।');
    } finally {
      e.target.value = '';
    }
  };

  const handleParsePasted = () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (pasteText.trim().length < 10) {
      setErrorMsg('অন্তত ১০ অক্ষরের তথ্য বা প্রশ্ন-উত্তর পেস্ট করুন।');
      return;
    }
    const parsed = parseStructuredText(pasteText, 'পেস্টকৃত তথ্য');
    setRows(parsed);
    setSourceLabel('পেস্টকৃত টেক্সট');
    setInfoMsg(`${toBanglaNumber(parsed.length)}টি আইটেম প্রস্তুত হয়েছে।`);
  };

  const handleFetchUrl = async () => {
    const clean = urlInput.trim();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!isSafeIntegrationHttpsUrl(clean)) {
      setErrorMsg('কেবল বৈধ পাবলিক https:// ওয়েবসাইট ঠিকানা দিন।');
      return;
    }
    setFetchingUrl(true);
    try {
      let html = '';
      if (cleanWorkerUrl) {
        try {
          const workerRes = await fetch(`${cleanWorkerUrl}/knowledge/fetch-url`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: clean }),
          });
          if (workerRes.ok) {
            const data = (await workerRes.json().catch(() => null)) as
              | { text?: string; html?: string; title?: string }
              | null;
            if (data?.text) {
              const parsed = parseStructuredText(data.text, data.title || 'ওয়েবসাইট তথ্য');
              setRows(parsed);
              setSourceLabel(clean);
              setInfoMsg(
                `ওয়েবসাইট থেকে ${toBanglaNumber(parsed.length)}টি অংশ সংগ্রহ হয়েছে।`,
              );
              return;
            }
            if (data?.html) {
              html = data.html;
            }
          }
        } catch {
          // Fall back to direct fetch attempt
        }
      }

      if (!html) {
        const res = await fetch(clean);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        html = await res.text();
      }

      const { title, text } = stripHtmlToText(html);
      if (text.length < 30) {
        setErrorMsg('এই পেজ থেকে পর্যাপ্ত পাঠ্য তথ্য পাওয়া যায়নি।');
        return;
      }
      const parsed = parseStructuredText(text, title);
      setRows(parsed);
      setSourceLabel(clean);
      setInfoMsg(`ওয়েবসাইট থেকে ${toBanglaNumber(parsed.length)}টি আইটেম তৈরি হয়েছে।`);
    } catch {
      setErrorMsg(
        'ওয়েবসাইটটি সরাসরি পড়া যায়নি (CORS বা সুরক্ষা ব্লক)। পেজের লেখা কপি করে “ফাইল / টেক্সট” ট্যাবের পেস্ট বক্সে দিলে সাথে সাথে ভাগ হয়ে যাবে।',
      );
    } finally {
      setFetchingUrl(false);
    }
  };

  const handleSaveSelected = async () => {
    const picked = rows.filter((r) => r.selected && r.title.trim() && r.body.trim());
    if (picked.length === 0) {
      setErrorMsg('অন্তত ১টি আইটেম নির্বাচন করুন।');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await onImportItems(
        picked.map((r) => ({
          type: r.type,
          category: r.category,
          title: r.title.trim().slice(0, 200),
          body: r.body.trim().slice(0, 3500),
          active: true,
        })),
      );
      setRows([]);
      setPasteText('');
      setUrlInput('');
      setInfoMsg(null);
      onClose();
    } catch {
      setErrorMsg('ইম্পোর্ট সংরক্ষণ ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ডকুমেন্ট বা ওয়েবসাইট থেকে জ্ঞান ইম্পোর্ট"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#06231E]/70 backdrop-blur-sm"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-[26px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
          <div>
            <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ফাইল বা ওয়েবসাইট থেকে তথ্য ইম্পোর্ট
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              CSV, TXT, PDF অথবা ওয়েবসাইট URL থেকে একসাথে একাধিক তথ্য AI-কে শেখান
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean p-5 space-y-5">
          {/* Mode Tabs */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTab('file');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold border cursor-pointer transition-colors ${
                tab === 'file'
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>CSV / TXT / PDF / পেস্ট</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('url');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold border cursor-pointer transition-colors ${
                tab === 'url'
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              <Globe className="h-4 w-4" />
              <span>ওয়েবসাইট URL</span>
            </button>
          </div>

          {tab === 'file' ? (
            <div className="space-y-4">
              <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#0E6B5C]/30 dark:border-[#E9A426]/35 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-6 text-center cursor-pointer hover:border-[#E9A426] transition-colors">
                <Upload className="h-7 w-7 text-[#0E6B5C] dark:text-[#E9A426]" />
                <span className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  ফাইল বেছে নিন (.csv, .txt, .md, .pdf)
                </span>
                <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  CSV ফরম্যাট: প্রথম কলাম = প্রশ্ন/শিরোনাম, দ্বিতীয় কলাম = উত্তর/বিবরণ
                </span>
                <input
                  type="file"
                  accept=".csv,.txt,.md,.pdf,text/plain,text/csv,application/pdf"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]">
                  অথবা সরাসরি প্রশ্ন-উত্তর বা ডকুমেন্ট টেক্সট পেস্ট করুন
                </label>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={'প্রশ্ন: ডেলিভারি চার্জ কত?\nউত্তর: ঢাকায় ৬০ টাকা, ঢাকার বাইরে ১২০ টাকা।\n\nপ্রশ্ন: রিটার্ন নিয়ম কী?\nউত্তর: ৩ দিনের মধ্যে অক্ষত অবস্থায় রিটার্ন করা যাবে।'}
                  className="xona-input text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={handleParsePasted}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>টেক্সট বিশ্লেষণ করুন</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0]">
                আপনার ওয়েবসাইটের FAQ, About বা প্রোডাক্ট পেজের HTTPS ঠিকানা
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://yourshop.com.bd/faq"
                  className="xona-input flex-1 font-mono text-xs sm:text-sm"
                />
                <button
                  type="button"
                  disabled={fetchingUrl || !urlInput.trim()}
                  onClick={() => void handleFetchUrl()}
                  className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {fetchingUrl ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>আনা হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Globe className="h-4 w-4" />
                      <span>তথ্য আনুন</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FFB09A]"
            >
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-2.5 text-xs font-semibold text-[#135C35] dark:text-[#9AF0BE]">
              {infoMsg}
            </div>
          )}

          {/* Parsed Preview List */}
          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  প্রিভিউ ({toBanglaNumber(selectedCount)}/{toBanglaNumber(rows.length)}টি নির্বাচিত)
                  {sourceLabel ? ` · ${sourceLabel}` : ''}
                </p>
                <button
                  type="button"
                  onClick={() => setRows([])}
                  className="text-xs font-semibold text-[#E4572E] hover:underline cursor-pointer"
                >
                  তালিকা মুছুন
                </button>
              </div>

              <div className="space-y-2.5 max-h-[300px] overflow-y-auto xona-scroll-clean pr-1">
                {rows.map((row) => (
                  <div
                    key={row.id}
                    className={`rounded-2xl border p-3.5 space-y-2.5 ${
                      row.selected
                        ? 'border-[#0E6B5C]/25 dark:border-[#E9A426]/35 bg-white/75 dark:bg-[#06231E]/65'
                        : 'border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, selected: e.target.checked } : r,
                              ),
                            )
                          }
                          className="h-4 w-4 accent-[#0E6B5C]"
                        />
                        <span>ইম্পোর্ট করুন</span>
                      </label>

                      <div className="flex items-center gap-2">
                        <select
                          aria-label="বিভাগ"
                          value={row.category}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, category: e.target.value as KnowledgeCategoryId }
                                  : r,
                              ),
                            )
                          }
                          className="rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 bg-transparent px-2 py-1 text-[11px] text-[#06231E] dark:text-[#FAF6F0]"
                        >
                          {KNOWLEDGE_CATEGORIES.map((c) => (
                            <option key={c.id} value={c.id} className="bg-[#0A2E27] text-[#FAF6F0]">
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                          aria-label="বাদ দিন"
                          className="p-1 rounded-lg text-[#4C7169] hover:text-[#E4572E] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={row.title}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, title: e.target.value } : r)),
                        )
                      }
                      className="xona-input py-1.5 text-xs font-semibold"
                    />
                    <textarea
                      rows={2}
                      value={row.body}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, body: e.target.value } : r)),
                        )
                      }
                      className="xona-input py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60">
          <button
            type="button"
            onClick={onClose}
            className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
          >
            বাতিল
          </button>
          <button
            type="button"
            disabled={saving || selectedCount === 0}
            onClick={() => void handleSaveSelected()}
            className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>সেভ হচ্ছে...</span>
              </>
            ) : (
              <>
                <Check className="h-4 w-4" strokeWidth={2.4} />
                <span className="xona-digits">
                  {toBanglaNumber(selectedCount)}টি তথ্য যোগ করুন
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
