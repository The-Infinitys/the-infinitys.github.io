import React, { useEffect, useRef, useState, useCallback } from "react";

export interface PlayerTrack {
  slug: string;
  title: string;
  description?: string;
  date?: string;
  bpm?: number;
  key?: string;
  mp3: string;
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
  const tracks = playlist.length > 0 ? playlist : [initialTrack];
  const [currentIndex, setCurrentIndex] = useState(() => {
    const idx = tracks.findIndex((t) => t.slug === initialTrack.slug);
    return idx >= 0 ? idx : 0;
  });

  const currentTrack = tracks[currentIndex] ?? initialTrack;

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoop, setIsLoop] = useState(false);
  const [vizMode, setVizMode] = useState<"bars" | "wave">("bars");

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
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
              const gap = w * 0.004;
              const barW = Math.max(2, (w - gap * (count - 1)) / count);

              for (let i = 0; i < count; i++) {
                const barH = Math.max(2, (data[i] / 255) * h * 0.92);
                const x = i * (barW + gap);
                const y = h - barH;

                const grad = ctx.createLinearGradient(0, y, 0, h);
                grad.addColorStop(0, "#22d3ee");
                grad.addColorStop(1, "#3b82f6");
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.roundRect(x, y, barW, barH, 3);
                ctx.fill();
              }
            } else {
              const data = new Uint8Array(analyser.fftSize);
              analyser.getByteTimeDomainData(data);
              ctx.lineWidth = Math.max(2, w * 0.0025);
              ctx.strokeStyle = "#22d3ee";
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
            ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();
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
    if (!audio) return;
    setCurrentTime(0);
    setDuration(0);
    audio.load();
    if (isPlaying) {
      ensureAudioGraph().then(() => audio.play().catch(() => setIsPlaying(false)));
    }
  }, [currentTrack.slug]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    await ensureAudioGraph();

    if (audio.paused) {
      await audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [ensureAudioGraph]);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    setCurrentTime(0);
  }, []);

  const skip = useCallback((delta: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const max = Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + delta;
    audio.currentTime = Math.min(Math.max(0, audio.currentTime + delta), max);
    setCurrentTime(audio.currentTime);
  }, []);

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

  return (
    <div className="mx-auto w-full max-w-2xl rounded-2xl border border-white/15 bg-neutral-950/90 p-6 text-neutral-100 shadow-2xl backdrop-blur">
      <div className="flex flex-col items-center gap-6 sm:flex-row">
        <div className="aspect-square w-36 shrink-0 overflow-hidden rounded-xl bg-neutral-900 ring-1 ring-white/10">
          {children}
        </div>

        <div className="min-w-0 flex-1 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-neutral-400 sm:justify-start">
            {currentTrack.date && <time>{currentTrack.date}</time>}
            {currentTrack.bpm && (
              <>
                <span>•</span>
                <span className="font-mono">{currentTrack.bpm} BPM</span>
              </>
            )}
            {currentTrack.key && (
              <>
                <span>•</span>
                <span className="font-mono">Key: {currentTrack.key}</span>
              </>
            )}
          </div>

          <h1 className="mt-1.5 truncate text-2xl font-bold tracking-tight">
            {currentTrack.title}
          </h1>

          {currentTrack.description && (
            <p className="mt-2 line-clamp-2 text-sm text-neutral-400">{currentTrack.description}</p>
          )}
        </div>
      </div>

      <div className="mt-6 overflow-hidden rounded-xl border border-white/10 bg-neutral-900/80 p-2">
        <canvas ref={canvasRef} className="h-24 w-full" />
      </div>

      <audio
        ref={audioRef}
        src={currentTrack.mp3}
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

      <div className="mt-5">
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.05}
          value={currentTime}
          aria-label="Seek"
          className="h-1.5 w-full cursor-pointer accent-cyan-400"
          onChange={(e) => {
            setIsSeeking(true);
            setCurrentTime(Number(e.target.value));
          }}
          onMouseUp={(e) => {
            if (audioRef.current) {
              audioRef.current.currentTime = Number((e.target as HTMLInputElement).value);
            }
            setIsSeeking(false);
          }}
          onTouchEnd={(e) => {
            if (audioRef.current) {
              audioRef.current.currentTime = Number((e.target as HTMLInputElement).value);
            }
            setIsSeeking(false);
          }}
        />
        <div className="mt-1 flex justify-between font-mono text-xs text-neutral-400">
          <span>{formatTime(currentTime)}</span>
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrev}
            disabled={!canGoPrev}
            aria-label="Previous"
            className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-neutral-200 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
              <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
            </svg>
          </button>

          <button
            type="button"
            onClick={() => skip(-seekStep)}
            title={`-${seekStep}s`}
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 font-mono text-xs text-neutral-200 transition hover:bg-white/15"
          >
            -{seekStep}s
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-cyan-400 text-neutral-950 shadow-lg transition hover:bg-cyan-300 active:scale-95"
          >
            {isPlaying ? (
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5 translate-x-0.5 fill-current">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            onClick={stop}
            aria-label="Stop"
            className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-neutral-200 transition hover:bg-white/15"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
              <path d="M6 6h12v12H6z" />
            </svg>
          </button>

          <button
            type="button"
            onClick={() => skip(seekStep)}
            title={`+${seekStep}s`}
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 font-mono text-xs text-neutral-200 transition hover:bg-white/15"
          >
            +{seekStep}s
          </button>

          <button
            type="button"
            onClick={handleNext}
            disabled={!canGoNext}
            aria-label="Next"
            className="rounded-lg border border-white/10 bg-white/5 p-2.5 text-neutral-200 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
              <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
            </svg>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsLoop((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs transition ${
              isLoop
                ? "border-cyan-400 bg-cyan-400/10 text-cyan-300"
                : "border-white/10 bg-white/5 text-neutral-400 hover:bg-white/15"
            }`}
          >
            Loop
          </button>

          <button
            type="button"
            onClick={() => setVizMode((m) => (m === "bars" ? "wave" : "bars"))}
            className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-xs text-neutral-300 transition hover:bg-white/15"
          >
            {vizMode.toUpperCase()}
          </button>

          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            aria-label="Mute"
            className="p-1 text-neutral-300 hover:text-white"
          >
            {isMuted || volume === 0 ? (
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
                <path d="M16.5 12l2.5 2.5-1.4 1.4-2.5-2.5-2.5 2.5-1.4-1.4 2.5-2.5-2.5-2.5 1.4-1.4 2.5 2.5 2.5-2.5 1.4 1.4L16.5 12zM4 9h4l5-5v16l-5-5H4V9z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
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
            className="h-1.5 w-20 cursor-pointer accent-cyan-400"
            onChange={(e) => {
              setIsMuted(false);
              setVolume(Number(e.target.value));
            }}
          />
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4 text-xs">
        <span className="text-neutral-400">Download:</span>
        <a
          href={currentTrack.mp3}
          download={`${currentTrack.slug}.mp3`}
          className="rounded-md border border-white/15 px-3 py-1.5 text-neutral-200 no-underline transition hover:bg-white/10"
        >
          MP3 (320kbps)
        </a>
        {currentTrack.flac && (
          <a
            href={currentTrack.flac}
            download={`${currentTrack.slug}.flac`}
            className="rounded-md border border-white/15 px-3 py-1.5 text-neutral-200 no-underline transition hover:bg-white/10"
          >
            FLAC (Lossless)
          </a>
        )}
      </div>
    </div>
  );
}
