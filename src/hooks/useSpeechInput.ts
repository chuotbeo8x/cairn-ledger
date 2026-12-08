import { useCallback, useEffect, useRef, useState } from 'react';
import { Lang } from '../types/ledger.ts';

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

interface UseSpeechInputOptions {
  lang: Lang;
  disabled?: boolean;
  noSpeechHintVi?: string;
  noSpeechHintEn?: string;
  onInterim?: (transcript: string, isFinalChunk: boolean) => void;
  onFinal?: (transcript: string) => void;
}

export function useSpeechInput({
  lang,
  disabled = false,
  noSpeechHintVi,
  noSpeechHintEn,
  onInterim,
  onFinal,
}: UseSpeechInputOptions) {
  const [voiceState, setVoiceState] = useState<'idle' | 'starting' | 'listening'>('idle');
  const [voiceInterim, setVoiceInterim] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string>('');

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const manualStopRef = useRef(false);
  const gotVoiceResultRef = useRef(false);
  const hadVoiceErrorRef = useRef(false);
  const latestTranscriptRef = useRef('');

  const onInterimRef = useRef(onInterim);
  const onFinalRef = useRef(onFinal);
  useEffect(() => {
    onInterimRef.current = onInterim;
  }, [onInterim]);
  useEffect(() => {
    onFinalRef.current = onFinal;
  }, [onFinal]);

  const abortVoice = useCallback(() => {
    if (!recognitionRef.current) return;
    manualStopRef.current = true;
    try {
      recognitionRef.current.abort();
    } catch {
      // ignore abort errors
    }
    recognitionRef.current = null;
    setVoiceState('idle');
    setVoiceInterim('');
  }, []);

  useEffect(() => {
    if (disabled) {
      abortVoice();
    }
  }, [disabled, abortVoice]);

  useEffect(() => {
    return () => {
      abortVoice();
    };
  }, [abortVoice]);

  const clearVoiceError = useCallback(() => {
    setVoiceError('');
  }, []);

  const toggleVoice = useCallback(() => {
    if (voiceState !== 'idle' && recognitionRef.current) {
      manualStopRef.current = true;
      try {
        recognitionRef.current.stop();
      } catch {
        recognitionRef.current = null;
        setVoiceState('idle');
      }
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setVoiceError(
        lang === 'vi'
          ? 'Nhập giọng nói yêu cầu kết nối bảo mật (HTTPS).'
          : 'Voice input requires a secure HTTPS connection.',
      );
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceError(
        lang === 'vi'
          ? 'Trình duyệt này chưa hỗ trợ ghi âm giọng nói. Hãy dùng Chrome, Edge hoặc Safari.'
          : 'Voice input is not supported on this browser. Try Chrome, Edge, or Safari.',
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'vi' ? 'vi-VN' : 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      manualStopRef.current = false;
      gotVoiceResultRef.current = false;
      hadVoiceErrorRef.current = false;
      latestTranscriptRef.current = '';

      rec.onstart = () => {
        setVoiceState('listening');
        setVoiceError('');
      };

      rec.onresult = (event) => {
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          combined += text;
          if (res?.isFinal) hasFinal = true;
        }
        const transcript = combined.trim();
        if (transcript) {
          gotVoiceResultRef.current = true;
          latestTranscriptRef.current = transcript;
          setVoiceInterim(transcript);
          onInterimRef.current?.(transcript, hasFinal);
        }
      };

      rec.onerror = (ev) => {
        const code = ev?.error || '';
        hadVoiceErrorRef.current = true;
        setVoiceState('idle');
        setVoiceInterim('');
        recognitionRef.current = null;

        if (code === 'aborted' && manualStopRef.current) {
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          const inIframe = (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })();
          setVoiceError(
            inIframe
              ? lang === 'vi'
                ? 'Khung xem trước đang chặn quyền micro. Hãy mở ứng dụng ở tab mới để dùng giọng nói.'
                : 'Microphone is restricted inside this embedded preview. Open the app in a new tab to use voice input.'
              : lang === 'vi'
                ? 'Chưa được cấp quyền micro. Hãy cho phép Micro trong cài đặt trình duyệt rồi bấm lại.'
                : 'Microphone permission was blocked. Allow microphone access in browser settings and try again.',
          );
        } else if (code === 'audio-capture') {
          setVoiceError(
            lang === 'vi'
              ? 'Không tìm thấy micro trên thiết bị này.'
              : 'No microphone found on this device.',
          );
        } else if (code === 'no-speech') {
          setVoiceError(
            noSpeechHintVi && lang === 'vi'
              ? noSpeechHintVi
              : noSpeechHintEn && lang !== 'vi'
                ? noSpeechHintEn
                : lang === 'vi'
                  ? 'Chưa nghe thấy giọng nói. Bấm mic và nói gần hơn VD: "50 nghìn trà đá".'
                  : 'No speech heard. Tap the mic and speak clearly, e.g. "50k coffee".',
          );
        } else if (code === 'network') {
          setVoiceError(
            lang === 'vi'
              ? 'Không kết nối được dịch vụ nhận diện giọng nói. Hãy kiểm tra mạng hoặc thử Chrome/Safari.'
              : 'Speech service network error. Check your internet or try Chrome/Safari.',
          );
        } else {
          setVoiceError(
            lang === 'vi'
              ? `Không thể kích hoạt micro (${code || 'lỗi không xác định'}). Hãy thử lại.`
              : `Could not start voice input (${code || 'unknown error'}). Please try again.`,
          );
        }
      };

      rec.onend = () => {
        const hadResult = gotVoiceResultRef.current;
        const wasManual = manualStopRef.current;
        const hadErr = hadVoiceErrorRef.current;
        const finalTranscript = latestTranscriptRef.current;
        setVoiceState('idle');
        setVoiceInterim('');
        recognitionRef.current = null;

        if (hadResult && !hadErr && finalTranscript) {
          onFinalRef.current?.(finalTranscript);
        } else if (!hadResult && !wasManual && !hadErr) {
          setVoiceError(
            noSpeechHintVi && lang === 'vi'
              ? noSpeechHintVi
              : noSpeechHintEn && lang !== 'vi'
                ? noSpeechHintEn
                : lang === 'vi'
                  ? 'Chưa nghe rõ giọng nói. Bấm lại micro và nói VD: "50 nghìn trà đá".'
                  : 'Could not catch speech. Tap mic again and say e.g. "50k coffee".',
          );
        }
      };

      recognitionRef.current = rec;
      setVoiceState('starting');
      setVoiceInterim('');
      setVoiceError('');
      rec.start();
    } catch (err) {
      setVoiceState('idle');
      recognitionRef.current = null;
      setVoiceError((err as Error)?.message || (lang === 'vi' ? 'Không thể bật micro.' : 'Microphone error.'));
    }
  }, [voiceState, lang, noSpeechHintVi, noSpeechHintEn]);

  return {
    voiceState,
    listening: voiceState !== 'idle',
    voiceInterim,
    voiceError,
    setVoiceError,
    clearVoiceError,
    toggleVoice,
    abortVoice,
  };
}
