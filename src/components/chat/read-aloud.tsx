"use client";
import { useEffect, useRef, useState } from "react";

interface Playback {
  utterance: SpeechSynthesisUtterance;
  finish(): boolean;
}

let activePlayback: Playback | null = null;

function detachPlayback(playback: Playback) {
  if (activePlayback !== playback) return false;
  activePlayback = null;
  playback.utterance.onend = null;
  playback.utterance.onerror = null;
  return true;
}

export function ReadAloud({ content }: { content: string }) {
  const playback = useRef<Playback | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  useEffect(
    () => () => {
      const current = playback.current;
      if (current && detachPlayback(current)) {
        window.speechSynthesis?.cancel();
      }
    },
    [],
  );
  const toggle = () => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || typeof SpeechSynthesisUtterance !== "function") {
      setError("Trình duyệt chưa hỗ trợ đọc câu trả lời.");
      return;
    }
    const previous = activePlayback;
    if (previous) {
      const stoppingThisReply = previous === playback.current;
      // Update the old button immediately, even if cancellation events are delayed.
      previous.finish();
      synthesis.cancel();
      if (stoppingThisReply) return;
    }
    const utterance = new SpeechSynthesisUtterance(
      content.replace(/https:\/\/\S+/g, "liên kết").slice(0, 2000),
    );
    utterance.lang = "vi-VN";
    utterance.rate = 1;
    const voice = synthesis
      .getVoices()
      .find((voice) => voice.lang.toLowerCase().startsWith("vi"));
    if (voice) utterance.voice = voice;
    const next: Playback = {
      utterance,
      finish() {
        if (!detachPlayback(next)) return false;
        playback.current = null;
        setSpeaking(false);
        return true;
      },
    };
    utterance.onend = next.finish;
    utterance.onerror = (event) => {
      if (!next.finish()) return;
      if (!["canceled", "interrupted"].includes(event.error))
        setError(
          "Chưa đọc được câu trả lời. Giọng Việt phụ thuộc trình duyệt và thiết bị.",
        );
    };
    playback.current = next;
    activePlayback = next;
    setError("");
    setSpeaking(true);
    try {
      synthesis.speak(utterance);
    } catch {
      if (next.finish()) {
        setError("Chưa bật được giọng đọc trên thiết bị này.");
      }
    }
  };
  return (
    <div className="chat-audio">
      <button
        type="button"
        aria-label={speaking ? "Dừng đọc câu trả lời" : "Đọc câu trả lời"}
        aria-pressed={speaking}
        onClick={toggle}
      >
        {speaking ? "■ Dừng đọc" : "♫ Nghe trả lời"}
      </button>
      {error && <span role="status">{error}</span>}
    </div>
  );
}
