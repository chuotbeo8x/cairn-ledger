import React from 'react';
import { reportClientError } from '../core/errorTelemetry.ts';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = 'Đã xảy ra sự cố nhỏ khi tải dữ liệu. Vui lòng thử tải lại trang.';
    if (error.message && !error.message.trim().startsWith('{') && error.message.length < 180) {
      readable = error.message;
    }
    return { hasError: true, message: readable };
  }

  override componentDidCatch(error: Error) {
    reportClientError('ErrorBoundary', error);
    if (import.meta.env.DEV) {
      console.error('ErrorBoundary caught:', error);
    }
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Có sự cố nhỏ khi hiển thị</h2>
            <p className="text-sm text-slate-600 break-words leading-relaxed">{this.state.message}</p>
            <button
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="w-full h-11 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
