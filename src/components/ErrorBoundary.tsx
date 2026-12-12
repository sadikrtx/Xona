import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'অপ্রত্যাশিত একটি সমস্যা হয়েছে।',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('App ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#06231E] text-[#FAF6F0] p-6">
          <div className="xona-glass max-w-md w-full p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E4572E]/15 text-[#E4572E]">
              <AlertTriangle className="h-6 w-6" strokeWidth={1.8} />
            </div>
            <h1 className="font-serif-bn text-xl font-bold text-[#FAF6F0]">
              একটি সাময়িক সমস্যা হয়েছে
            </h1>
            <p className="mt-2 text-sm text-[#B9CFC9] leading-relaxed">
              অনুগ্রহ করে পেজটি রিলোড করুন অথবা কিছুক্ষণ পর আবার চেষ্টা করুন।
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="xona-btn-primary mt-6 px-6 py-2.5 text-sm cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.8} />
              <span>রিলোড করুন</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
