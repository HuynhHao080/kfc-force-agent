"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type VoiceWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const FINAL_RESULT_WAIT_MS = 3000;
const stoppedMessage = "Đã dừng nghe. Bấm micro để nói tiếp.";

function abortRecognition(current: Recognition) {
  try {
    current.abort();
  } catch {
    // Callbacks are already detached, even if the browser has stopped listening.
  }
}

export function useVoiceInput(
  value: string,
  onChange: (value: string) => void,
  disabled: boolean,
) {
  const recognition = useRef<Recognition | null>(null);
  const stopTimer = useRef<number | null>(null);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState("");
  const detachRecognition = useCallback((current: Recognition) => {
    if (recognition.current !== current) return false;
    recognition.current = null;
    if (stopTimer.current !== null) {
      window.clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    current.onresult = null;
    current.onerror = null;
    current.onend = null;
    return true;
  }, []);
  const cancelRecognition = useCallback(() => {
    const current = recognition.current;
    if (!current || !detachRecognition(current)) return;
    setListening(false);
    setStatus(stoppedMessage);
    abortRecognition(current);
  }, [detachRecognition]);
  useLayoutEffect(() => {
    if (disabled) cancelRecognition();
  }, [disabled, cancelRecognition]);
  useLayoutEffect(() => {
    const stopWhenHidden = () => {
      if (document.hidden) cancelRecognition();
    };
    document.addEventListener("visibilitychange", stopWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", stopWhenHidden);
      const current = recognition.current;
      if (current && detachRecognition(current)) abortRecognition(current);
    };
  }, [cancelRecognition, detachRecognition]);
  const toggle = () => {
    if (disabled) return;
    const active = recognition.current;
    if (active) {
      // Wait briefly for final words. A second tap cancels immediately.
      if (stopTimer.current !== null) {
        cancelRecognition();
        return;
      }
      setStatus("Đang dừng nghe… Bấm micro lần nữa để hủy.");
      stopTimer.current = window.setTimeout(() => {
        if (recognition.current === active) cancelRecognition();
      }, FINAL_RESULT_WAIT_MS);
      try {
        active.stop();
      } catch {
        if (recognition.current === active) cancelRecognition();
      }
      return;
    }
    const browser = window as VoiceWindow;
    const Constructor =
      browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Constructor || !window.isSecureContext) {
      setStatus(
        "Nhận giọng nói cần trình duyệt hỗ trợ và HTTPS hoặc localhost. Bạn có thể nhập tin nhắn ở ô bên cạnh.",
      );
      return;
    }
    const current = new Constructor();
    recognition.current = current;
    current.lang = "vi-VN";
    current.continuous = false;
    current.interimResults = false;
    let receivedWords = false;
    current.onresult = (event) => {
      if (recognition.current !== current || document.hidden) return;
      const transcript = Array.from(event.results)
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript)
        .join(" ")
        .trim();
      if (!transcript) return;
      receivedWords = true;
      onChange(
        [value.trim(), transcript].filter(Boolean).join(" ").slice(0, 1000),
      );
    };
    current.onerror = (event) => {
      if (!detachRecognition(current)) return;
      abortRecognition(current);
      setListening(false);
      const errors: Record<string, string> = {
        "not-allowed":
          "Micro chưa được cấp quyền. Hãy cho phép micro trong trình duyệt rồi thử lại.",
        "service-not-allowed":
          "Dịch vụ nhận giọng nói chưa được trình duyệt cho phép.",
        "audio-capture":
          "Chưa tìm thấy micro hoạt động. Hãy kiểm tra thiết bị.",
        "no-speech": "Mình chưa nghe rõ. Bấm micro để nói lại nhé.",
        network:
          "Dịch vụ nhận giọng nói chưa kết nối được. Bạn có thể nhập tin nhắn.",
        "language-not-supported":
          "Trình duyệt chưa hỗ trợ nhận giọng nói tiếng Việt.",
      };
      setStatus(
        errors[event.error] ??
          "Nhận giọng nói đã dừng. Bạn có thể nhập tin nhắn hoặc thử lại.",
      );
    };
    current.onend = () => {
      if (!detachRecognition(current)) return;
      setListening(false);
      setStatus(receivedWords ? "Đã điền lời nói. Bạn có thể sửa lại rồi bấm gửi." : stoppedMessage);
    };
    setListening(true);
    setStatus(
      "Đang nghe tiếng Việt… Nhận dạng có thể dùng dịch vụ của trình duyệt.",
    );
    try {
      current.start();
    } catch {
      if (detachRecognition(current)) {
        setListening(false);
        setStatus("Chưa bật được micro. Kiểm tra quyền micro rồi thử lại.");
      }
    }
  };
  return { listening, status, toggle };
}
