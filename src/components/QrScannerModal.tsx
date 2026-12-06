import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import jsQR from 'jsqr';
import { Camera, CheckCircle2, ImagePlus, QrCode, X } from 'lucide-react';
import { findBankByBin, parseVietQrPayload, ParsedVietQr } from '../core/vietqr.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { Lang } from '../types/ledger.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDecoded: (parsed: ParsedVietQr) => void;
  lang: Lang;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
}

function decodeQrFromCanvas(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = canvas;
  if (!width || !height) return null;
  const imageData = ctx.getImageData(0, 0, width, height);
  const result = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
  return result?.data || null;
}

async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
      el.src = objectUrl;
    });

    // Try BarcodeDetector on full image first if supported
    if ('BarcodeDetector' in window) {
      try {
        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector: new (opts: { formats: string[] }) => {
              detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const codes = await detector.detect(img);
        if (codes[0]?.rawValue) return codes[0].rawValue;
      } catch {
        // Fallback to jsQR canvas decoding below
      }
    }

    // Try multiple resolutions with jsQR (handles both small QR crops and full phone screenshots)
    const naturalMax = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const candidateMaxDims = [1200, 800, 1800, naturalMax].filter(
      (dim, idx, arr) => dim > 0 && arr.indexOf(dim) === idx,
    );

    const canvas = document.createElement('canvas');
    for (const maxDim of candidateMaxDims) {
      const scale = naturalMax > maxDim ? maxDim / naturalMax : 1;
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const found = decodeQrFromCanvas(canvas);
      if (found) return found;
    }

    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  onClose,
  onDecoded,
  lang,
  title,
  subtitle,
  confirmLabel,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [readingImage, setReadingImage] = useState(false);
  const [rawInput, setRawInput] = useState('');
  const [decoded, setDecoded] = useState<ParsedVietQr | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  useBodyScrollLock(open);
  const vp = useVisualViewport(open);

  const stopStream = () => {
    activeRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((tr) => tr.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEscapeKey(open, () => {
    stopStream();
    onClose();
  });

  useEffect(() => {
    if (!open) {
      stopStream();
      setDecoded(null);
      setStatusMsg('');
      setRawInput('');
      setShowPasteBox(false);
      return;
    }
    return () => {
      stopStream();
    };
  }, [open]);

  const handleDecode = (text: string) => {
    setRawInput(text);
    const parsed = parseVietQrPayload(text);
    setDecoded(parsed);
    if (parsed.valid) {
      setStatusMsg('');
    }
  };

  const startScanner = async () => {
    setStatusMsg('');
    // 1. Try native Capacitor BarcodeScanner plugin first
    const nativeRaw = await PlatformBridge.tryNativeQrScan();
    if (nativeRaw) {
      handleDecode(nativeRaw);
      return;
    }

    // 2. Browser getUserMedia + BarcodeDetector / jsQR canvas fallback (works on iOS Safari too)
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusMsg(
        lang === 'vi'
          ? 'Trình duyệt này chưa hỗ trợ mở camera. Hãy chọn ảnh mã VietQR từ thư viện ảnh bên dưới.'
          : 'Camera is unavailable in this browser. Pick a VietQR image from your device instead.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      activeRef.current = true;
      setCameraActive(true);
      setStatusMsg(
        lang === 'vi'
          ? 'Đưa mã QR ngân hàng vào giữa khung hình...'
          : 'Center the bank VietQR code inside the frame...',
      );

      const useNativeDetector = 'BarcodeDetector' in window;
      const detector = useNativeDetector
        ? new (
            window as unknown as {
              BarcodeDetector: new (opts: { formats: string[] }) => {
                detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
              };
            }
          ).BarcodeDetector({ formats: ['qr_code'] })
        : null;

      if (!scanCanvasRef.current) {
        scanCanvasRef.current = document.createElement('canvas');
      }

      let lastScanTs = 0;
      const tick = async (ts: number) => {
        if (!activeRef.current || !videoRef.current || !videoRef.current.srcObject) return;
        if (ts - lastScanTs >= 180 && videoRef.current.readyState >= 2) {
          lastScanTs = ts;
          try {
            let found: string | null = null;
            if (detector) {
              const codes = await detector.detect(videoRef.current);
              if (codes[0]?.rawValue) found = codes[0].rawValue;
            }
            if (!found && scanCanvasRef.current) {
              const vw = videoRef.current.videoWidth;
              const vh = videoRef.current.videoHeight;
              if (vw > 0 && vh > 0) {
                const maxDim = 640;
                const scale = Math.max(vw, vh) > maxDim ? maxDim / Math.max(vw, vh) : 1;
                const cw = Math.max(1, Math.round(vw * scale));
                const ch = Math.max(1, Math.round(vh * scale));
                scanCanvasRef.current.width = cw;
                scanCanvasRef.current.height = ch;
                const ctx = scanCanvasRef.current.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(videoRef.current, 0, 0, cw, ch);
                  found = decodeQrFromCanvas(scanCanvasRef.current);
                }
              }
            }
            if (found) {
              stopStream();
              handleDecode(found);
              return;
            }
          } catch {
            // Keep scanning
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      const inIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      setStatusMsg(
        inIframe
          ? lang === 'vi'
            ? 'Khung xem trước đang chặn quyền camera. Bạn có thể bấm "Chọn ảnh QR" để tải ảnh mã ngân hàng từ máy.'
            : 'Camera is restricted in embedded preview. Tap "Pick QR Image" to upload your bank QR screenshot.'
          : lang === 'vi'
            ? 'Chưa được cấp quyền camera. Bạn có thể bấm "Chọn ảnh QR" từ thư viện ảnh.'
            : 'Camera permission denied. You can choose a QR image from your photo library instead.',
      );
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopStream();
    setReadingImage(true);
    setStatusMsg('');
    try {
      const raw = await decodeQrFromImageFile(file);
      if (!raw) {
        setDecoded(null);
        setStatusMsg(
          lang === 'vi'
            ? 'Không tìm thấy mã QR rõ nét trong ảnh này. Hãy chọn ảnh chụp màn hình mã VietQR rõ hơn.'
            : 'No clear QR code found in this image. Try a sharper VietQR screenshot.',
        );
        return;
      }
      handleDecode(raw);
    } catch {
      setStatusMsg(
        lang === 'vi'
          ? 'Không thể đọc ảnh đã chọn. Vui lòng thử ảnh khác.'
          : 'Could not read the selected image. Please try another photo.',
      );
    } finally {
      setReadingImage(false);
    }
  };

  if (!open) return null;

  const matchedBank = decoded?.bankBin ? findBankByBin(decoded.bankBin) : undefined;

  const sheetMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);

  const modalContent = (
    <div
      style={getBottomSheetOverlayStyle(vp)}
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopStream();
          onClose();
        }
      }}
    >
      <div
        style={sheetMaxHeight ? { maxHeight: sheetMaxHeight } : undefined}
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3.5 max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain pb-safe shadow-2xl animate-sheet-in"
      >
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {title || (lang === 'vi' ? 'Quét QR tài khoản ngân hàng' : 'Scan Bank VietQR')}
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              {subtitle ||
                (lang === 'vi'
                  ? 'Quét camera hoặc chọn ảnh mã VietQR để tự điền Ngân hàng & Số tài khoản.'
                  : 'Scan via camera or upload a VietQR image to auto-fill bank & account number.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
            className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImagePick}
          className="hidden"
        />

        <div className="border border-slate-200 rounded-2xl bg-slate-950 overflow-hidden relative aspect-[16/10] flex items-center justify-center">
          <video
            ref={videoRef}
            className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            playsInline
            muted
          />
          {cameraActive && (
            <button
              type="button"
              onClick={stopStream}
              className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-slate-950/75 text-white text-[11px] font-semibold hover:bg-slate-900"
            >
              {lang === 'vi' ? 'Tắt camera' : 'Stop'}
            </button>
          )}
          {!cameraActive && (
            <div className="text-center p-4 space-y-3">
              <QrCode className="w-9 h-9 text-emerald-400 mx-auto" />
              <p className="text-xs text-slate-300 max-w-xs mx-auto leading-relaxed">
                {lang === 'vi'
                  ? 'Chọn ảnh chụp mã QR từ ứng dụng ngân hàng hoặc bật camera để quét trực tiếp.'
                  : 'Pick a bank QR screenshot from your gallery or open the camera to scan.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={readingImage}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>
                    {readingImage
                      ? lang === 'vi'
                        ? 'Đang đọc ảnh...'
                        : 'Reading...'
                      : lang === 'vi'
                        ? 'Chọn ảnh QR'
                        : 'Pick QR Image'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={startScanner}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-semibold hover:bg-slate-700 inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  <span>{lang === 'vi' ? 'Bật camera' : 'Open Camera'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {statusMsg && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
            {statusMsg}
          </p>
        )}

        {decoded && (
          <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className={`w-4 h-4 shrink-0 ${decoded.valid ? 'text-emerald-600' : 'text-amber-600'}`} />
                {decoded.valid
                  ? lang === 'vi'
                    ? 'Đọc thông tin ngân hàng thành công'
                    : 'Bank QR read successfully'
                  : lang === 'vi'
                    ? 'Mã này không phải mã VietQR ngân hàng'
                    : 'Not a valid bank VietQR code'}
              </span>
              {decoded.valid && (
                <span
                  className={`text-[11px] font-semibold ${
                    decoded.crcOk ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {decoded.crcOk ? (lang === 'vi' ? 'Hợp lệ' : 'Verified') : lang === 'vi' ? 'Kiểm tra lại' : 'Check'}
                </span>
              )}
            </div>

            {decoded.valid && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-700 bg-white border border-slate-200/80 rounded-lg p-2.5">
                <div className="truncate">
                  <span className="text-slate-500">{lang === 'vi' ? 'Ngân hàng: ' : 'Bank: '}</span>
                  <span className="font-semibold text-slate-900">
                    {matchedBank ? `${matchedBank.shortName} — ${matchedBank.name}` : `BIN ${decoded.bankBin}`}
                  </span>
                </div>
                <div className="font-mono truncate">
                  <span className="text-slate-500 font-sans">{lang === 'vi' ? 'Số TK: ' : 'Acct: '}</span>
                  <span className="font-semibold text-slate-900">{decoded.accountNumber}</span>
                </div>
                {decoded.accountName && (
                  <div className="sm:col-span-2 truncate">
                    <span className="text-slate-500">{lang === 'vi' ? 'Chủ TK: ' : 'Holder: '}</span>
                    <span className="font-semibold text-slate-900 uppercase">{decoded.accountName}</span>
                  </div>
                )}
              </div>
            )}

            {decoded.valid && !matchedBank && (
              <p className="text-[11px] text-amber-700">
                {lang === 'vi'
                  ? `Mã BIN ${decoded.bankBin} chưa có trong danh sách ngân hàng mặc định — bạn vẫn có thể điền số tài khoản và chọn ngân hàng thủ công.`
                  : `Bank BIN ${decoded.bankBin} is not in the default list — account number will still be filled.`}
              </p>
            )}

            {decoded.valid && (
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onDecoded(decoded);
                  onClose();
                }}
                className="w-full h-10 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
              >
                {confirmLabel || (lang === 'vi' ? 'Điền Ngân hàng & Số tài khoản' : 'Apply Bank & Account Number')}
              </button>
            )}
          </div>
        )}

        <div className="pt-1 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
          >
            {showPasteBox
              ? lang === 'vi'
                ? 'Ẩn ô dán chuỗi VietQR'
                : 'Hide raw VietQR paste box'
              : lang === 'vi'
                ? 'Hoặc dán chuỗi mã VietQR thủ công'
                : 'Or paste raw VietQR string'}
          </button>
          {showPasteBox && (
            <textarea
              rows={2}
              value={rawInput}
              onChange={(e) => handleDecode(e.target.value)}
              placeholder={lang === 'vi' ? 'Dán chuỗi mã VietQR bắt đầu bằng 000201...' : 'Paste VietQR string...'}
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
