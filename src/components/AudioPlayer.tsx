import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";

export interface PlayerTrack {
  slug: string;
  title: string;
  description?: string;
  date?: string;
  bpm?: number;
  key?: string;
  mp3?: string;
  flac?: string;
  href?: string;
}

interface AudioPlayerProps {
  initialTrack: PlayerTrack;
  playlist?: PlayerTrack[];
  prevHref?: string;
  nextHref?: string;
  seekStep?: number;
  children?: React.ReactNode;
}

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

export default function AudioPlayer({
  initialTrack,
  playlist = [],
  prevHref,
  nextHref,
  seekStep = 10,
  children,
}: AudioPlayerProps) {
  const tracks = useMemo(
    () => (playlist.length > 0 ? playlist : [initialTrack]),
    [playlist, initialTrack],
  );

  const [currentIndex, setCurrentIndex] = useState(() => {
    const idx = tracks.findIndex((t) => t.slug === initialTrack.slug);
    return idx >= 0 ? idx : 0;
  });

  useEffect(() => {
    const idx = tracks.findIndex((t) => t.slug === initialTrack.slug);
    if (idx >= 0) setCurrentIndex(idx);
  }, [initialTrack.slug, tracks]);

  const currentTrack = tracks[currentIndex] ?? initialTrack;
  const audioSrc = currentTrack.mp3?.trim() || undefined;
  const flacSrc = currentTrack.flac?.trim() || undefined;
  const hasAudio = Boolean(audioSrc);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoop, setIsLoop] = useState(false);
  const [vizMode, setVizMode] = useState<"bars" | "wave">("bars");
  const [showQueue, setShowQueue] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceCreatedRef = useRef(false);

  const ensureAudioGraph = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!sourceCreatedRef.current) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;

        const source = ctx.createMediaElementSource(audio);
        source.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        sourceCreatedRef.current = true;
      } catch {
        // CORS制限等で失敗しても通常再生は継続する
      }
    }

    if (audioCtxRef.current?.state === "suspended") {
      await audioCtxRef.current.resume().catch(() => {});
    }
  }, []);

  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      const audio = audioRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }

        const ctx = canvas.getContext("2d");
        const analyser = analyserRef.current;

        if (ctx) {
          ctx.clearRect(0, 0, w, h);

          if (analyser && audio && !audio.paused && !audio.ended) {
            if (vizMode === "bars") {
              const data = new Uint8Array(analyser.frequencyBinCount);
              analyser.getByteFrequencyData(data);
              const count = Math.min(data.length, 64);
              const gap = w * 0.0045;
              const barW = Math.max(2, (w - gap * (count - 1)) / count);

              for (let i = 0; i < count; i++) {
                const barH = Math.max(3, (data[i] / 255) * h * 0.9);
                const x = i * (barW + gap);
                const y = h - barH;

                const grad = ctx.createLinearGradient(0, y, 0, h);
                grad.addColorStop(0, "#ff2e55");
                grad.addColorStop(1, "#ff7847");
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.roundRect(x, y, barW, barH, 999);
                ctx.fill();
              }
            } else {
              const data = new Uint8Array(analyser.fftSize);
              analyser.getByteTimeDomainData(data);
              ctx.lineWidth = Math.max(2, w * 0.0024);
              ctx.strokeStyle = "#ff3b5c";
              ctx.beginPath();

              const slice = w / data.length;
              for (let i = 0; i < data.length; i++) {
                const y = ((data[i] / 128) * h) / 2;
                const x = i * slice;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
          } else {
            // アイドル時は YouTube らしい落ち着いたフラットライン
            const count = 48;
            const gap = w * 0.006;
            const barW = Math.max(2, (w - gap * (count - 1)) / count);
            ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
            for (let i = 0; i < count; i++) {
              const barH = 3;
              const x = i * (barW + gap);
              const y = (h - barH) / 2;
              ctx.beginPath();
              ctx.roundRect(x, y, barW, barH, 999);
              ctx.fill();
            }
          }
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [vizMode]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = isMuted;
    audio.loop = isLoop;
  }, [volume, isMuted, isLoop]);

  useEffect(() => {
    const audio = audioRef.current;
    setCurrentTime(0);
    setDuration(0);
    if (!audio || !audioSrc) {
      setIsPlaying(false);
      return;
    }
    audio.load();
    if (isPlaying) {
      ensureAudioGraph().then(() =>
        audio.play().catch(() => setIsPlaying(false)),
      );
    }
  }, [currentTrack.slug, audioSrc]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !hasAudio) return;
    await ensureAudioGraph();

    if (audio.paused) {
      await audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [ensureAudioGraph, hasAudio]);

  const skip = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio || !hasAudio) return;
      const max = Number.isFinite(audio.duration)
        ? audio.duration
        : audio.currentTime + delta;
      audio.currentTime = Math.min(Math.max(0, audio.currentTime + delta), max);
      setCurrentTime(audio.currentTime);
    },
    [hasAudio],
  );

  const handlePrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (tracks.length > 1) {
      const prevIdx = (currentIndex - 1 + tracks.length) % tracks.length;
      if (tracks[prevIdx]?.href) {
        window.location.href = tracks[prevIdx].href;
        return;
      }
      setCurrentIndex(prevIdx);
      setIsPlaying(true);
    } else if (prevHref) {
      window.location.href = prevHref;
    }
  }, [currentIndex, tracks, prevHref]);

  const handleNext = useCallback(() => {
    if (tracks.length > 1) {
      const nextIdx = (currentIndex + 1) % tracks.length;
      if (tracks[nextIdx]?.href) {
        window.location.href = tracks[nextIdx].href;
        return;
      }
      setCurrentIndex(nextIdx);
      setIsPlaying(true);
    } else if (nextHref) {
      window.location.href = nextHref;
    }
  }, [currentIndex, tracks, nextHref]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        skip(-seekStep);
      } else if (e.code === "ArrowRight") {
        skip(seekStep);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, skip, seekStep]);

  const canGoPrev = tracks.length > 1 || Boolean(prevHref);
  const canGoNext = tracks.length > 1 || Boolean(nextHref);
  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-3xl border border-white/10 bg-[#0f0f11]/95 text-white shadow-[0_24px_80px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
      {/* Main Stage */}
      <div className="p-6 sm:p-8">
        <div className="flex flex-col items-center gap-7 sm:flex-row sm:items-end">
          <div className="relative aspect-square w-48 shrink-0 overflow-hidden rounded-2xl bg-neutral-900 shadow-2xl ring-1 ring-white/15 sm:w-56">
            {children}
            {!hasAudio && (
              <div className="absolute inset-x-0 bottom-0 bg-black/75 px-3 py-1.5 text-center text-[11px] font-medium text-neutral-300 backdrop-blur">
                Audio Unavailable
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#ff2e55]/30 bg-[#ff2e55]/10 px-3 py-1 text-[11px] font-medium tracking-wide text-[#ff6b86]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#ff2e55]" />
              <span>NOW PLAYING</span>
            </div>

            <h1 className="mt-3 truncate text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {currentTrack.title}
            </h1>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-neutral-400 sm:justify-start">
              {currentTrack.date && <time className="font-mono">{currentTrack.date}</time>}
              {currentTrack.bpm && (
                <>
                  <span>•</span>
                  <span className="rounded bg-white/8 px-2 py-0.5 font-mono text-neutral-200">
                    {currentTrack.bpm} BPM
                  </span>
                </>
              )}
              {currentTrack.key && (
                <>
                  <span>•</span>
                  <span className="rounded bg-white/8 px-2 py-0.5 font-mono text-neutral-200">
                    {currentTrack.key}
                  </span>
                </>
              )}
            </div>

            {currentTrack.description && (
              <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-neutral-400">
                {currentTrack.description}
              </p>
            )}

            {/* Compact Download Pills */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              {audioSrc ? (
                <a
                  href={audioSrc}
                  download={`${currentTrack.slug}.mp3`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-neutral-200 no-underline transition hover:border-white/30 hover:bg-white/12"
                >
                  <span>↓</span>
                  <span>MP3 320k</span>
                </a>
              ) : (
                <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-neutral-500">
                  MP3 なし
                </span>
              )}

              {flacSrc && (
                <a
                  href={flacSrc}
                  download={`${currentTrack.slug}.flac`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#ff2e55]/35 bg-[#ff2e55]/10 px-3.5 py-1.5 text-xs font-medium text-[#ff8da1] no-underline transition hover:bg-[#ff2e55]/20"
                >
                  <span>↓</span>
                  <span>FLAC Lossless</span>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Visualizer */}
        <div className="mt-7 overflow-hidden rounded-2xl border border-white/8 bg-black/50 px-3 py-2.5">
          <canvas ref={canvasRef} className="h-16 w-full" />
        </div>
      </div>

      {audioSrc ? (
        <audio
          ref={audioRef}
          src={audioSrc}
          crossOrigin="anonymous"
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onLoadedMetadata={() => {
            if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
              setDuration(audioRef.current.duration);
            }
          }}
          onTimeUpdate={() => {
            if (!isSeeking && audioRef.current) {
              setCurrentTime(audioRef.current.currentTime);
            }
          }}
          onEnded={() => {
            if (isLoop) return;
            setIsPlaying(false);
            if (tracks.length > 1) {
              handleNext();
            }
          }}
        />
      ) : null}

      {/* YouTube-style Scrubber + Transport Bar */}
      <div className="border-t border-white/10 bg-[#161619]/95 px-4 pb-5 pt-0 sm:px-6">
        {/* Hover-expandable Seek Bar */}
        <div className="group relative flex h-5 items-center">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/15 transition-all group-hover:h-1.5">
            <div
              className="h-full bg-[#ff2e55] transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.05}
            value={currentTime}
            disabled={!hasAudio}
            aria-label="Seek"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            onChange={(e) => {
              setIsSeeking(true);
              setCurrentTime(Number(e.target.value));
            }}
            onMouseUp={(e) => {
              if (audioRef.current) {
                audioRef.current.currentTime = Number(
                  (e.target as HTMLInputElement).value,
                );
              }
              setIsSeeking(false);
            }}
            onTouchEnd={(e) => {
              if (audioRef.current) {
                audioRef.current.currentTime = Number(
                  (e.target as HTMLInputElement).value,
                );
              }
              setIsSeeking(false);
            }}
          />
          <div
            className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-[#ff2e55] opacity-0 shadow transition-opacity group-hover:opacity-100"
            style={{ left: `${progressPct}%` }}
          />
        </div>

        {/* 3-Column Controls */}
        <div className="mt-2 grid grid-cols-1 items-center gap-4 sm:grid-cols-3">
          {/* Left: Transport + Time */}
          <div className="flex items-center justify-center gap-1.5 sm:justify-start">
            <button
              type="button"
              onClick={handlePrev}
              disabled={!canGoPrev}
              aria-label="Previous"
              className="rounded-full p-2 text-neutral-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => skip(-seekStep)}
              disabled={!hasAudio}
              title={`-${seekStep}s`}
              className="rounded-full px-2 py-1 font-mono text-[11px] text-neutral-300 transition hover:bg-white/10 disabled:opacity-35"
            >
              -{seekStep}s
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={!hasAudio}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#0f0f11] shadow-md transition hover:scale-105 hover:bg-neutral-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isPlaying ? (
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                  <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5 translate-x-0.5 fill-current"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={() => skip(seekStep)}
              disabled={!hasAudio}
              title={`+${seekStep}s`}
              className="rounded-full px-2 py-1 font-mono text-[11px] text-neutral-300 transition hover:bg-white/10 disabled:opacity-35"
            >
              +{seekStep}s
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={!canGoNext}
              aria-label="Next"
              className="rounded-full p-2 text-neutral-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
              </svg>
            </button>

            <span className="ml-2 font-mono text-xs text-neutral-400">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          {/* Center: Subtle Status */}
          <div className="hidden truncate text-center text-xs text-neutral-400 sm:block">
            {currentTrack.title}
          </div>

          {/* Right: Loop / Viz / Volume / Queue */}
          <div className="flex items-center justify-center gap-1.5 sm:justify-end">
            <button
              type="button"
              onClick={() => setIsLoop((v) => !v)}
              title="Loop"
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                isLoop
                  ? "bg-[#ff2e55]/20 text-[#ff6b86] ring-1 ring-[#ff2e55]/40"
                  : "text-neutral-400 hover:bg-white/10 hover:text-neutral-200"
              }`}
            >
              Loop
            </button>

            <button
              type="button"
              onClick={() => setVizMode((m) => (m === "bars" ? "wave" : "bars"))}
              title="Visualizer Mode"
              className="rounded-full px-2.5 py-1 font-mono text-[11px] text-neutral-400 transition hover:bg-white/10 hover:text-neutral-200"
            >
              {vizMode.toUpperCase()}
            </button>

            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label="Mute"
              className="rounded-full p-2 text-neutral-300 transition hover:bg-white/10 hover:text-white"
            >
              {isMuted || volume === 0 ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
                  <path d="M16.5 12l2.5 2.5-1.4 1.4-2.5-2.5-2.5 2.5-1.4-1.4 2.5-2.5-2.5-2.5 1.4-1.4 2.5 2.5 2.5-2.5 1.4 1.4L16.5 12zM4 9h4l5-5v16l-5-5H4V9z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                </svg>
              )}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              aria-label="Volume"
              className="h-1 w-20 cursor-pointer accent-[#ff2e55]"
              onChange={(e) => {
                setIsMuted(false);
                setVolume(Number(e.target.value));
              }}
            />

            {tracks.length > 1 && (
              <button
                type="button"
                onClick={() => setShowQueue((q) => !q)}
                aria-expanded={showQueue}
                className={`ml-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  showQueue
                    ? "bg-white/15 text-white"
                    : "text-neutral-400 hover:bg-white/10 hover:text-neutral-200"
                }`}
              >
                Queue ({tracks.length})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Queue */}
      {showQueue && tracks.length > 1 && (
        <div className="border-t border-white/10 bg-[#0b0b0d] px-4 py-3 sm:px-6">
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {tracks.map((t, idx) => {
              const active = idx === currentIndex;
              return (
                <button
                  key={t.slug}
                  type="button"
                  onClick={() => {
                    if (t.href) {
                      window.location.href = t.href;
                      return;
                    }
                    setCurrentIndex(idx);
                    setIsPlaying(true);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition ${
                    active
                      ? "bg-[#ff2e55]/15 text-white ring-1 ring-[#ff2e55]/30"
                      : "text-neutral-300 hover:bg-white/8"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-5 font-mono text-[11px] text-neutral-500">
                      {active ? "▶" : idx + 1}
                    </span>
                    <span className="truncate font-medium">{t.title}</span>
                  </div>
                  {t.bpm && (
                    <span className="ml-3 shrink-0 font-mono text-[11px] text-neutral-400">
                      {t.bpm} BPM
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
