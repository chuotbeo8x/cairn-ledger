import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, QrCode, X } from 'lucide-react';
import { parseVietQrPayload, ParsedVietQr, buildVietQrPayload } from '../core/vietqr.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { formatCurrency } from '../core/ledgerMath.ts';
import { Lang } from '../types/ledger.ts';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDecoded: (parsed: ParsedVietQr) => void;
  lang: Lang;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({ open, onClose, onDecoded, lang }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraMsg, setCameraMsg] = useState('');
  const [rawInput, setRawInput] = useState('');
  const [decoded, setDecoded] = useState<ParsedVietQr | null>(null);
  const platform = PlatformBridge.getPlatformInfo();

  useEffect(() => {
    if (!open) {
      stopStream();
      setDecoded(null);
      setCameraMsg('');
    }
  }, [open]);

  const stopStream = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((tr) => tr.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const startScanner = async () => {
    // 1. Try native Capacitor BarcodeScanner plugin first
    const nativeRaw = await PlatformBridge.tryNativeQrScan();
    if (nativeRaw) {
      handleDecode(nativeRaw);
      return;
    }

    // 2. Fallback to browser getUserMedia + BarcodeDetector
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraMsg(
        lang === 'vi'
          ? 'Trình duyệt này chưa hỗ trợ mở camera trực tiếp. Bạn có thể dán nội dung mã VietQR bên dưới.'
          : 'Camera is unavailable in this browser. You can paste a VietQR code below.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setCameraMsg(
        platform.supportsBarcodeDetector
          ? lang === 'vi'
            ? 'Đang quét mã VietQR bằng camera...'
            : 'Scanning VietQR with camera...'
          : lang === 'vi'
            ? 'Camera đã bật nhưng trình duyệt này chưa hỗ trợ tự nhận diện mã QR — bạn có thể bấm dùng mã mẫu hoặc dán mã VietQR bên dưới.'
            : 'Camera is on, but auto-scan is not supported in this browser — try the sample QR or paste a VietQR code below.',
      );

      if ('BarcodeDetector' in window) {
        const DetectorCtor = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => { detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const tick = async () => {
          if (!videoRef.current || !videoRef.current.srcObject) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes[0]?.rawValue) {
              stopStream();
              handleDecode(codes[0].rawValue);
              return;
            }
          } catch {
            // Keep scanning
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
    } catch {
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      setCameraMsg(
        inIframe
          ? lang === 'vi'
            ? 'Khung xem trước đang chặn quyền camera. Hãy mở ứng dụng ở tab mới để quét QR, hoặc dán mã VietQR bên dưới.'
            : 'Camera is restricted in this embedded preview. Open in a new tab to scan QR, or paste a VietQR string below.'
          : lang === 'vi'
            ? 'Không truy cập được camera (chưa cấp quyền). Dùng ô giải mã VietQR bên dưới.'
            : 'Camera access denied. Use the VietQR decoder below.',
      );
    }
  };

  const handleDecode = (text: string) => {
    setRawInput(text);
    const parsed = parseVietQrPayload(text);
    setDecoded(parsed);
  };

  const loadSampleVietQr = () => {
    const sample = buildVietQrPayload({
      bankBin: '970436',
      accountNumber: '1018886668',
      amount: 450000,
      purpose: 'THANH TOAN TIEC HAI SAN',
    });
    handleDecode(sample);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto pb-safe">
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Quét mã VietQR' : 'Scan VietQR'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {lang === 'vi' ? 'Quét nhanh thông tin chuyển khoản ngân hàng' : 'Quickly read bank transfer details'}
            </p>
          </div>
          <button
            onClick={() => {
              stopStream();
              onClose();
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="border border-slate-200 rounded-xl bg-slate-950 overflow-hidden relative aspect-video flex items-center justify-center">
          <video ref={videoRef} className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`} playsInline muted />
          {!cameraActive && (
            <div className="text-center p-6 space-y-3">
              <QrCode className="w-10 h-10 text-emerald-400 mx-auto" />
              <p className="text-xs text-slate-300 max-w-xs mx-auto">
                {lang === 'vi'
                  ? 'Hướng camera vào mã VietQR để tự động điền thông tin giao dịch.'
                  : 'Point your camera at a VietQR code to fill in transfer details automatically.'}
              </p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={startScanner}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 inline-flex items-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>{lang === 'vi' ? 'Bật Camera quét QR' : 'Start Camera Scan'}</span>
                </button>
                <button
                  type="button"
                  onClick={loadSampleVietQr}
                  className="min-h-[44px] px-3 rounded-xl bg-slate-800 text-slate-200 text-xs font-medium hover:bg-slate-700"
                >
                  {lang === 'vi' ? 'Thử mã VietQR mẫu' : 'Load Sample QR'}
                </button>
              </div>
            </div>
          )}
        </div>

        {cameraMsg && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{cameraMsg}</p>}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700">
            {lang === 'vi' ? 'Hoặc dán nội dung mã VietQR vào đây' : 'Or paste VietQR code text here'}
          </label>
          <textarea
            rows={2}
            value={rawInput}
            onChange={(e) => handleDecode(e.target.value)}
            placeholder={lang === 'vi' ? 'Dán chuỗi mã VietQR...' : 'Paste VietQR string...'}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand/30"
          />
        </div>

        {decoded && (
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className={`w-4 h-4 ${decoded.valid ? 'text-emerald-600' : 'text-amber-600'}`} />
                {decoded.valid
                  ? lang === 'vi'
                    ? 'Đọc mã VietQR thành công'
                    : 'VietQR read successfully'
                  : lang === 'vi'
                    ? 'Mã chưa đúng định dạng VietQR'
                    : 'Unrecognized VietQR code'}
              </span>
              <span className={`font-medium ${decoded.crcOk ? 'text-emerald-700' : 'text-amber-700'}`}>
                {decoded.crcOk ? (lang === 'vi' ? 'Hợp lệ' : 'Valid') : lang === 'vi' ? 'Cần kiểm tra lại' : 'Check code'}
              </span>
            </div>
            {decoded.valid && (
              <div className="grid grid-cols-2 gap-2 pt-1 text-slate-700">
                <div>
                  <span className="text-slate-500">{lang === 'vi' ? 'Ngân hàng:' : 'Bank:'}</span> {decoded.bankName}
                </div>
                <div className="font-mono">
                  <span className="text-slate-500">{lang === 'vi' ? 'Số TK:' : 'Acct:'}</span> {decoded.accountNumber}
                </div>
                <div className="font-mono font-semibold text-slate-900">
                  {decoded.amount > 0
                    ? formatCurrency(decoded.amount)
                    : lang === 'vi'
                      ? 'Chưa có số tiền sẵn'
                      : 'Open amount'}
                </div>
                <div className="truncate">
                  <span className="text-slate-500">{lang === 'vi' ? 'Nội dung:' : 'Note:'}</span> {decoded.purpose || '—'}
                </div>
              </div>
            )}
            {decoded.valid && (
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onDecoded(decoded);
                  onClose();
                }}
                className="w-full mt-2 h-11 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
              >
                {lang === 'vi' ? 'Điền vào phiếu Thu / Chi' : 'Apply to Transaction Form'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
