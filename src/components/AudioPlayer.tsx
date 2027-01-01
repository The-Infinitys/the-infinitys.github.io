import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import styles from "./AudioPlayer.module.css";
import {
  PlayButton,
  StopButton,
  PreviousMusic,
  NextMusic,
  SkipToBack,
  SkipToForward,
} from "./AudioImages";

export interface PlayerTrack {
  slug: string;
  title: string;
  artist?: string;
  description?: string;
  date?: string;
  bpm?: number;
  key?: string;
  mp3?: string;
  flac?: string;
  wav?: string;
  href?: string;
  coverUrl?: string;
}

interface AudioPlayerProps {
  initialTrack: PlayerTrack;
  playlist?: PlayerTrack[];
  prevHref?: string;
  nextHref?: string;
  seekStep?: number;
  defaultShowQueue?: boolean;
  /** メインジャケット用スロット（Astro の <Image /> など） */
  children?: React.ReactNode;
  /** キュー各曲のサムネイル用スロット（slug -> 描画済みノード） */
  coverSlots?: Record<string, React.ReactNode>;
}

interface AudioCandidate {
  format: "flac" | "mp3" | "wav";
  src: string;
  type: string;
}

const RATES = [0.5, 1, 1.5, 2] as const;

const RAINBOW_STOPS: [number, string][] = [
  [0, "#ff0000"],
  [0.17, "#ff7f00"],
  [0.33, "#ffff00"],
  [0.5, "#00ff00"],
  [0.67, "#00bfff"],
  [0.83, "#4b0082"],
  [1, "#ff00ff"],
];

const RAINBOW_LINEAR_CSS =
  "linear-gradient(90deg, #ff0000, #ff7f00, #ffff00, #00ff00, #00bfff, #4b0082, #ff00ff)";

const RAINBOW_CONIC_CSS =
  "conic-gradient(#ff0000, #ff7f00, #ffff00, #00ff00, #00bfff, #4b0082, #ff00ff)";

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

const applyRainbowStops = (grad: CanvasGradient) => {
  for (const [offset, color] of RAINBOW_STOPS) {
    grad.addColorStop(offset, color);
  }
};

export default function AudioPlayer({
  initialTrack,
  playlist = [],
  prevHref,
  nextHref,
  seekStep = 10,
  defaultShowQueue = true,
  children,
  coverSlots,
}: AudioPlayerProps) {
  const tracks = useMemo(
    () => (playlist.length > 0 ? playlist : [initialTrack]),
    [playlist, initialTrack],
  );

  const [currentIndex, setCurrentIndex] = useState(() => {
    const idx = tracks.findIndex((t) => t.slug === initialTrack.slug);
    return idx >= 0 ? idx : 0;
  });
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [prevInitialSlug, setPrevInitialSlug] = useState(initialTrack.slug);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [displayTime, setDisplayTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoop, setIsLoop] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [vizMode, setVizMode] = useState<"circular" | "bars" | "wave">("circular");
  const [showQueue, setShowQueue] = useState(defaultShowQueue);

  if (initialTrack.slug !== prevInitialSlug) {
    setPrevInitialSlug(initialTrack.slug);
    const idx = tracks.findIndex((t) => t.slug === initialTrack.slug);
    if (idx >= 0) setCurrentIndex(idx);
    setCandidateIndex(0);
    setCurrentTime(0);
    setDisplayTime(0);
    setDuration(0);
  }

  const currentTrack = tracks[currentIndex] ?? initialTrack;

  // 最優先: FLAC -> MP3 -> WAV
  const audioCandidates = useMemo<AudioCandidate[]>(() => {
    const list: AudioCandidate[] = [];
    const flac = currentTrack.flac?.trim();
    const mp3 = currentTrack.mp3?.trim();
    const wav = currentTrack.wav?.trim();
    if (flac) list.push({ format: "flac", src: flac, type: "audio/flac" });
    if (mp3) list.push({ format: "mp3", src: mp3, type: "audio/mpeg" });
    if (wav) list.push({ format: "wav", src: wav, type: "audio/wav" });
    return list;
  }, [currentTrack.flac, currentTrack.mp3, currentTrack.wav]);

  const activeCandidate = audioCandidates[candidateIndex] ?? audioCandidates[0];
  const activeSrc = activeCandidate?.src;
  const hasAudio = audioCandidates.length > 0;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceCreatedRef = useRef(false);
  const wasPlayingRef = useRef(false);

  const selectTrackIndex = useCallback((nextIdx: number) => {
    setCurrentIndex(nextIdx);
    setCandidateIndex(0);
    setCurrentTime(0);
    setDisplayTime(0);
    setDuration(0);
  }, []);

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
        // CORS等で失敗しても通常再生は継続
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
          const active = Boolean(analyser && audio && !audio.paused && !audio.ended);

          if (vizMode === "circular") {
            const cx = w / 2;
            const cy = h / 2;
            const radius = Math.min(w, h) * 0.34;
            const maxBar = Math.min(w, h) * 0.16;
            const count = 96;
            const data = active && analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
            if (active && analyser && data) analyser.getByteFrequencyData(data);

            const ringGrad = ctx.createConicGradient(-Math.PI / 2, cx, cy);
            applyRainbowStops(ringGrad);

            ctx.save();
            ctx.globalAlpha = active ? 0.34 : 0.16;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.strokeStyle = ringGrad;
            ctx.lineWidth = Math.max(2, dpr * 2.5);
            ctx.stroke();

            for (let i = 0; i < count; i++) {
              const ratio = i / count;
              const angle = ratio * Math.PI * 2 - Math.PI / 2;
              const bin = data ? data[i % data.length] / 255 : 0;
              const len = active ? Math.max(3 * dpr, bin * maxBar) : 4 * dpr;
              const hue = Math.round(ratio * 360);

              const x1 = cx + Math.cos(angle) * (radius + 2 * dpr);
              const y1 = cy + Math.sin(angle) * (radius + 2 * dpr);
              const x2 = cx + Math.cos(angle) * (radius + 2 * dpr + len);
              const y2 = cy + Math.sin(angle) * (radius + 2 * dpr + len);

              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.strokeStyle = `hsla(${hue}, 95%, 56%, ${active ? 0.42 : 0.18})`;
              ctx.lineWidth = Math.max(2, radius * 0.045);
              ctx.lineCap = "round";
              ctx.stroke();
            }
            ctx.restore();
          } else if (vizMode === "bars") {
            const count = 64;
            const data = active && analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
            if (active && analyser && data) analyser.getByteFrequencyData(data);
            const gap = w * 0.005;
            const barW = Math.max(2, (w - gap * (count - 1)) / count);

            ctx.save();
            ctx.globalAlpha = active ? 0.55 : 0.22;
            for (let i = 0; i < count; i++) {
              const ratio = i / count;
              const v = data ? data[i % data.length] / 255 : 0.05;
              const barH = active ? Math.max(4 * dpr, v * h * 0.72) : 4 * dpr;
              const x = i * (barW + gap);
              const y = (h - barH) / 2;
              const hue = Math.round(ratio * 360);
              ctx.fillStyle = `hsl(${hue}, 95%, 56%)`;
              ctx.beginPath();
              ctx.roundRect(x, y, barW, barH, 999);
              ctx.fill();
            }
            ctx.restore();
          } else {
            const data = active && analyser ? new Uint8Array(analyser.fftSize) : null;
            if (active && analyser && data) analyser.getByteTimeDomainData(data);
            const grad = ctx.createLinearGradient(0, 0, w, 0);
            applyRainbowStops(grad);
            ctx.save();
            ctx.globalAlpha = active ? 0.55 : 0.25;
            ctx.strokeStyle = grad;
            ctx.lineWidth = Math.max(2, dpr * 2.5);
            ctx.beginPath();
            const len = data ? data.length : 64;
            for (let i = 0; i < len; i++) {
              const x = (i / (len - 1)) * w;
              const y = data ? ((data[i] / 128) * h) / 2 : h / 2;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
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
    audio.playbackRate = playbackRate;
  }, [volume, isMuted, isLoop, playbackRate]);

  // 外部システム（HTMLAudioElement）のロード・自動再生のみを担当
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activeSrc) return;
    audio.load();
    if (wasPlayingRef.current) {
      ensureAudioGraph().then(() => audio.play().catch(() => setIsPlaying(false)));
    }
  }, [currentTrack.slug, activeSrc, ensureAudioGraph]);

  // 再生中は rAF で滑らかに現在位置を更新（ドラッグ中は停止）
  useEffect(() => {
    if (!isPlaying || isSeeking) return;
    let rafId = 0;
    const tick = () => {
      if (audioRef.current) {
        setDisplayTime(audioRef.current.currentTime);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isSeeking]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !hasAudio) return;
    await ensureAudioGraph();
    if (audio.paused) {
      wasPlayingRef.current = true;
      await audio.play().catch(() => {
        wasPlayingRef.current = false;
      });
    } else {
      wasPlayingRef.current = false;
      audio.pause();
    }
  }, [ensureAudioGraph, hasAudio]);

  const skip = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio || !hasAudio) return;
      const max = Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + delta;
      const next = Math.min(Math.max(0, audio.currentTime + delta), max);
      audio.currentTime = next;
      setCurrentTime(next);
      setDisplayTime(next);
    },
    [hasAudio],
  );

  const navigateTrack = useCallback(
    (dir: -1 | 1) => {
      if (tracks.length > 1) {
        const nextIdx = (currentIndex + dir + tracks.length) % tracks.length;
        const target = tracks[nextIdx];
        if (target?.href) {
          window.location.href = target.href;
          return;
        }
        wasPlayingRef.current = true;
        selectTrackIndex(nextIdx);
        return;
      }
      const fallbackHref = dir === -1 ? prevHref : nextHref;
      if (fallbackHref) window.location.href = fallbackHref;
    },
    [currentIndex, tracks, prevHref, nextHref, selectTrackIndex],
  );

  const handlePrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      setDisplayTime(0);
      return;
    }
    navigateTrack(-1);
  }, [navigateTrack]);

  const handleNext = useCallback(() => navigateTrack(1), [navigateTrack]);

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
  const activeTime = isSeeking ? displayTime : isPlaying ? displayTime : currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (activeTime / duration) * 100)) : 0;

  const downloads = [
    currentTrack.flac && { label: "FLAC", href: currentTrack.flac, ext: "flac" },
    currentTrack.mp3 && { label: "MP3", href: currentTrack.mp3, ext: "mp3" },
    currentTrack.wav && { label: "WAV", href: currentTrack.wav, ext: "wav" },
  ].filter(Boolean) as { label: string; href: string; ext: string }[];

  const cycleVizMode = () =>
    setVizMode((m) => (m === "circular" ? "bars" : m === "bars" ? "wave" : "circular"));

  return (
    <div
      className={`${styles.audioRoot} grid h-full min-h-0 w-full gap-4 ${
        showQueue && tracks.length > 1 ? "lg:grid-cols-[minmax(0,1fr)_310px]" : "grid-cols-1"
      }`}
    >
      {/* メインプレイヤー（背景に薄くビジュアライザを敷く） */}
      <section
        className={`${styles.audioSurface} relative flex min-h-0 flex-col justify-between overflow-hidden rounded-3xl p-5 shadow-2xl backdrop-blur-2xl sm:p-7`}
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 h-full w-full opacity-80"
        />

        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-5 sm:flex-row sm:items-center sm:gap-7">
          <div
            className={`${styles.audioCoverShell} relative aspect-square w-36 shrink-0 overflow-hidden rounded-2xl sm:w-48 md:w-56`}
          >
            {children}
            {!hasAudio && (
              <div
                className={`${styles.audioUnavailableBanner} absolute inset-x-0 bottom-0 px-2 py-1 text-center text-[11px] backdrop-blur`}
              >
                Audio Unavailable
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <span
                className={`${styles.audioPillMuted} inline-flex items-center gap-2 rounded-full px-3 py-0.5 text-[11px] font-medium tracking-wider backdrop-blur`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: RAINBOW_CONIC_CSS }}
                />
                NOW PLAYING
              </span>
              {activeCandidate && (
                <span
                  className={`${styles.audioAccentPill} rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase`}
                >
                  SRC: {activeCandidate.format}
                </span>
              )}
            </div>

            <h1
              className={`${styles.audioFg} mt-2 truncate text-2xl font-bold tracking-tight sm:text-3xl`}
            >
              {currentTrack.title}
            </h1>

            <div
              className={`${styles.audioFgMuted} mt-1.5 flex flex-wrap items-center justify-center gap-2 text-xs sm:justify-start`}
            >
              {currentTrack.date && <time className="font-mono">{currentTrack.date}</time>}
              {currentTrack.bpm && (
                <>
                  <span>•</span>
                  <span className={`${styles.audioFg} font-mono`}>{currentTrack.bpm} BPM</span>
                </>
              )}
              {currentTrack.key && (
                <>
                  <span>•</span>
                  <span className={`${styles.audioFg} font-mono`}>{currentTrack.key}</span>
                </>
              )}
            </div>

            {currentTrack.description && (
              <p className={`${styles.audioFgMuted} mt-2 line-clamp-2 text-sm`}>
                {currentTrack.description}
              </p>
            )}

            {downloads.length > 0 && (
              <div className="mt-3.5 flex flex-wrap justify-center gap-2 sm:justify-start">
                {downloads.map((dl) => (
                  <a
                    key={dl.ext}
                    href={dl.href}
                    download={`${currentTrack.slug}.${dl.ext}`}
                    className={`${styles.audioDlLink} inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium no-underline backdrop-blur transition`}
                  >
                    <span>↓</span>
                    <span>{dl.label}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        {hasAudio && activeCandidate && (
          <audio
            key={activeCandidate.src}
            ref={audioRef}
            crossOrigin="anonymous"
            preload="metadata"
            onPlay={() => {
              wasPlayingRef.current = true;
              setIsPlaying(true);
            }}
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
            onError={() => {
              if (candidateIndex + 1 < audioCandidates.length) {
                setCandidateIndex((i) => i + 1);
              } else {
                setIsPlaying(false);
              }
            }}
            onEnded={() => {
              if (isLoop) return;
              setIsPlaying(false);
              if (tracks.length > 1) handleNext();
            }}
          >
            {audioCandidates.map((c) => (
              <source key={c.format} src={c.src} type={c.type} />
            ))}
            <track kind="captions" label="Captions" />
          </audio>
        )}

        {/* 固定レインボー + 未再生マスク（滑らか追従） */}
        <div className={`${styles.audioDivider} relative z-10 mt-4 border-t pt-3`}>
          <div className="group relative flex h-6 items-center select-none">
            <div className="relative h-1.5 w-full overflow-hidden rounded-full transition-[height] duration-150 group-hover:h-2">
              <div className="h-full w-full" style={{ background: RAINBOW_LINEAR_CSS }} />
              <div
                className={`${styles.audioSeekMask} pointer-events-none absolute inset-y-0 right-0`}
                style={{ width: `${100 - progressPct}%` }}
              />
            </div>

            <div
              className={`${styles.audioThumb} pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full shadow`}
              style={{ left: `${progressPct}%` }}
            />

            <input
              type="range"
              min={0}
              max={1000}
              step={1}
              value={duration > 0 ? Math.round((activeTime / duration) * 1000) : 0}
              disabled={!hasAudio || duration <= 0}
              aria-label="Seek"
              className="absolute inset-0 z-20 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              onPointerDown={() => {
                setIsSeeking(true);
                setDisplayTime(activeTime);
              }}
              onChange={(e) => {
                const nextTime = (Number(e.target.value) / 1000) * duration;
                setDisplayTime(nextTime);
              }}
              onPointerUp={(e) => {
                const nextTime = (Number((e.target as HTMLInputElement).value) / 1000) * duration;
                if (audioRef.current && Number.isFinite(nextTime)) {
                  audioRef.current.currentTime = nextTime;
                }
                setCurrentTime(nextTime);
                setDisplayTime(nextTime);
                setIsSeeking(false);
              }}
              onPointerCancel={() => {
                setDisplayTime(currentTime);
                setIsSeeking(false);
              }}
              onKeyUp={() => {
                setIsSeeking(false);
              }}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrev}
                disabled={!canGoPrev}
                aria-label="Previous"
                className={`${styles.audioIconBtn} rounded-full p-2 transition disabled:opacity-35`}
              >
                <PreviousMusic />
              </button>
              <button
                type="button"
                onClick={() => skip(-seekStep)}
                disabled={!hasAudio}
                aria-label={`-${seekStep}s`}
                className={`${styles.audioIconBtn} ${styles.audioFgMuted} rounded-full p-2 transition disabled:opacity-35`}
              >
                <SkipToBack />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                disabled={!hasAudio}
                aria-label={isPlaying ? "Pause" : "Play"}
                className={`${styles.audioPlayBtn} flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition hover:scale-105 disabled:opacity-40`}
              >
                {isPlaying ? <StopButton /> : <PlayButton />}
              </button>
              <button
                type="button"
                onClick={() => skip(seekStep)}
                disabled={!hasAudio}
                aria-label={`+${seekStep}s`}
                className={`${styles.audioIconBtn} ${styles.audioFgMuted} rounded-full p-2 transition disabled:opacity-35`}
              >
                <SkipToForward />
              </button>
              <button
                type="button"
                onClick={handleNext}
                disabled={!canGoNext}
                aria-label="Next"
                className={`${styles.audioIconBtn} rounded-full p-2 transition disabled:opacity-35`}
              >
                <NextMusic />
              </button>

              <span className={`${styles.audioFgMuted} ml-2 font-mono text-xs`}>
                {formatTime(activeTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`${styles.audioPillMuted} hidden items-center gap-1 rounded-full p-1 sm:flex`}
              >
                {RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setPlaybackRate(rate)}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ${
                      playbackRate === rate
                        ? `${styles.audioRateActive} font-semibold`
                        : `${styles.audioFgMuted} ${styles.audioIconBtn}`
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={cycleVizMode}
                className={`${styles.audioPillMuted} rounded-full px-3 py-1 font-mono text-[11px] transition`}
              >
                {vizMode.toUpperCase()}
              </button>

              <button
                type="button"
                onClick={() => setIsLoop((v) => !v)}
                className={`${styles.audioLoopBtn} rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  isLoop ? styles.isActive : `${styles.audioFgMuted} ${styles.audioIconBtn}`
                }`}
              >
                Loop
              </button>

              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label="Mute"
                className={`${styles.audioIconBtn} ${styles.audioFgMuted} rounded-full px-2.5 py-1 font-mono text-[11px] transition`}
              >
                {isMuted || volume === 0 ? "MUTE" : `${Math.round(volume * 100)}%`}
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={isMuted ? 0 : volume}
                aria-label="Volume"
                className={`${styles.audioVolume} h-1.5 w-20 cursor-pointer`}
                onChange={(e) => {
                  setIsMuted(false);
                  setVolume(Number(e.target.value));
                }}
              />

              {tracks.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowQueue((q) => !q)}
                  className={`${styles.audioPillMuted} rounded-full px-3 py-1 text-[11px] transition`}
                >
                  List ({tracks.length})
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 他曲リスト */}
      {showQueue && tracks.length > 1 && (
        <aside
          className={`${styles.audioSurface} flex min-h-0 flex-col overflow-hidden rounded-3xl p-4 backdrop-blur-2xl`}
        >
          <div className="mb-3 flex items-center justify-between px-1">
            <h2
              className={`${styles.audioAccentText} text-xs font-semibold uppercase tracking-[0.18em]`}
            >
              Other Tracks
            </h2>
            <span className={`${styles.audioFgMuted} font-mono text-[11px]`}>{tracks.length}</span>
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
            {tracks.map((t, idx) => {
              const active = t.slug === currentTrack.slug;
              const customThumb = coverSlots?.[t.slug];
              return (
                <button
                  key={t.slug}
                  type="button"
                  onClick={() => {
                    if (t.href) {
                      window.location.href = t.href;
                      return;
                    }
                    wasPlayingRef.current = true;
                    selectTrackIndex(idx);
                  }}
                  className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${
                    active
                      ? `${styles.audioQueueActive} ${styles.audioFg}`
                      : `${styles.audioFgMuted} ${styles.audioQueueItem}`
                  }`}
                >
                  {customThumb ? (
                    <div
                      className={`${styles.audioQueueThumb} h-11 w-11 shrink-0 overflow-hidden rounded-xl`}
                    >
                      {customThumb}
                    </div>
                  ) : (
                    <div
                      className={`${styles.audioPillMuted} flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-mono text-[11px]`}
                    >
                      {idx + 1}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className={`${styles.audioFg} truncate text-sm font-semibold`}>{t.title}</p>
                    <p className={`${styles.audioFgMuted} truncate font-mono text-[11px]`}>
                      {t.bpm ? `${t.bpm} BPM` : ""}
                      {t.bpm && t.key ? " · " : ""}
                      {t.key ?? ""}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
