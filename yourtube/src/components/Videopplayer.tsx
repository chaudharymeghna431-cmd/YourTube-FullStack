
"use client";

import {
  Maximize,
  Minimize,
  Monitor,
  Pause,
  PictureInPicture2,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import axiosInstance from "@/lib/axiosinstance";

interface VideoPlayerProps {
  video: {
    _id: string;
    videotitle: string;
    filepath: string;
    thumbnail?: string;
    subtitles?: Array<{
      src: string;
      label: string;
      language?: string;
    }>;
  };
  onPlaybackEnded?: () => void;
  autoPlay?: boolean;
}

const PLAYBACK_CHANNEL_NAME = "yourtube:playback";
const PLAYBACK_STORAGE_KEY = "yourtube:playback-started";
const PLAYBACK_EVENT_NAME = "yourtube:playback-started";

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const formatTime = (time: number) => {
  if (!Number.isFinite(time) || time < 0) return "0:00";

  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const seconds = Math.floor(time % 60)
    .toString()
    .padStart(2, "0");

  return hours
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
};

const formatRemainingTime = (currentTime: number, duration: number) => {
  if (
    !Number.isFinite(currentTime) ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return "--:--";
  }

  const safeCurrentTime = Math.min(Math.max(0, currentTime), duration);
  const remainingTime = duration - safeCurrentTime;
  const minutes = Math.floor(remainingTime / 60)
    .toString()
    .padStart(2, "0");
  const seconds = Math.floor(remainingTime % 60)
    .toString()
    .padStart(2, "0");
  return `-${minutes}:${seconds}`;
};

export default function VideoPlayer({
  video,
  onPlaybackEnded,
  autoPlay = false,
}: VideoPlayerProps) {
  const [videoUrl, setVideoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedRanges, setBufferedRanges] = useState<
    Array<{ start: number; end: number }>
  >([]);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [isPictureInPicture, setIsPictureInPicture] = useState(false);
  const [pictureInPictureSupported, setPictureInPictureSupported] =
    useState(false);
  const [selectedSubtitle, setSelectedSubtitle] = useState("off");
  const [timelinePreview, setTimelinePreview] = useState<{
    position: number;
    time: number;
  } | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playbackInstanceIdRef = useRef("");
  const playbackChannelRef = useRef<BroadcastChannel | null>(null);
  const autoPlayAttemptedRef = useRef(false);
  const resumePositionRef = useRef(0);
  const progressPositionRef = useRef(0);
  const progressDurationRef = useRef(0);
  const progressSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const updateBufferedRanges = useCallback(() => {
    const player = videoRef.current;
    if (!player || !Number.isFinite(player.duration) || player.duration <= 0) {
      setBufferedRanges([]);
      return;
    }

    const videoDuration = player.duration;
    const buffered = player.buffered;
    const ranges: Array<{ start: number; end: number }> = [];

    for (let index = 0; index < buffered.length; index += 1) {
      const start = buffered.start(index);
      const end = buffered.end(index);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

      const safeStart = Math.max(0, Math.min(start, videoDuration));
      const safeEnd = Math.max(0, Math.min(end, videoDuration));
      if (safeEnd > safeStart) {
        ranges.push({ start: safeStart, end: safeEnd });
      }
    }

    setBufferedRanges(ranges);
  }, []);

  const savePlaybackProgress = useCallback(
    (completed = false) => {
      const durationSeconds = progressDurationRef.current;
      const positionSeconds = progressPositionRef.current;

      if (
        !Number.isFinite(positionSeconds) ||
        !Number.isFinite(durationSeconds) ||
        durationSeconds <= 0
      ) {
        return;
      }

      const progress = {
        positionSeconds: completed
          ? durationSeconds
          : Math.min(positionSeconds, durationSeconds),
        durationSeconds,
        completed,
      };

      progressSaveQueueRef.current = progressSaveQueueRef.current
        .then(() =>
          axiosInstance.put(
            `/history/${video._id}/progress`,
            progress
          )
        )
        .then(() => undefined)
        .catch((saveError) => {
          console.error("Playback progress save error:", saveError);
        });
    },
    [video._id]
  );

  useEffect(() => {
    playbackInstanceIdRef.current = `${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;

    const pauseForOtherPlayback = (message: unknown) => {
      if (
        typeof message !== "object" ||
        message === null ||
        !("playerId" in message) ||
        typeof message.playerId !== "string" ||
        message.playerId === playbackInstanceIdRef.current
      ) {
        return;
      }

      videoRef.current?.pause();
    };

    const handleLocalPlayback = (event: Event) => {
      if (event instanceof CustomEvent) {
        pauseForOtherPlayback(event.detail);
      }
    };

    const handleStoragePlayback = (event: StorageEvent) => {
      if (event.key !== PLAYBACK_STORAGE_KEY || !event.newValue) return;

      try {
        pauseForOtherPlayback(JSON.parse(event.newValue));
      } catch (parseError) {
        console.error("Unable to read playback coordination event:", parseError);
      }
    };

    window.addEventListener(PLAYBACK_EVENT_NAME, handleLocalPlayback);
    window.addEventListener("storage", handleStoragePlayback);

    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(PLAYBACK_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<unknown>) =>
        pauseForOtherPlayback(event.data);
      playbackChannelRef.current = channel;
    }

    return () => {
      window.removeEventListener(PLAYBACK_EVENT_NAME, handleLocalPlayback);
      window.removeEventListener("storage", handleStoragePlayback);
      playbackChannelRef.current?.close();
      playbackChannelRef.current = null;
    };
  }, []);

  useEffect(() => {
    let objectUrl = "";

    const fetchVideo = async () => {
      try {
        setLoading(true);
        setError("");
        setVideoUrl("");
        setIsPlaying(false);
        setIsBuffering(false);
        setCurrentTime(0);
        setDuration(0);
        setBufferedRanges([]);
        setPlaybackRate(1);
        setControlsVisible(true);
        setSelectedSubtitle("off");
        setTimelinePreview(null);
        autoPlayAttemptedRef.current = false;
        resumePositionRef.current = 0;
        progressPositionRef.current = 0;
        progressDurationRef.current = 0;

        const response = await axiosInstance.get(
          `/stream/${video._id}`,
          {
            responseType: "blob",
          }
        );

        if (response.data.type?.includes("application/json")) {
          const errorData = JSON.parse(
            await response.data.text()
          );

          throw new Error(
            errorData.message || "Unable to play video"
          );
        }

        try {
          const progressResponse = await axiosInstance.get(
            `/history/${video._id}/progress`
          );
          const progress = progressResponse.data.progress;
          const savedPosition = Number(progress?.positionSeconds);
          resumePositionRef.current =
            !progress?.completed &&
            Number.isFinite(savedPosition) &&
            savedPosition > 0
              ? savedPosition
              : 0;
        } catch (progressError) {
          console.error(
            "Playback progress fetch error:",
            progressError
          );
        }

        objectUrl = URL.createObjectURL(response.data);
        setVideoUrl(objectUrl);
      } catch (err: any) {
        console.error("Video streaming error:", err);

        let message =
          err.message || "Unable to load video.";

        if (err.response?.data instanceof Blob) {
          try {
            const errorData = JSON.parse(
              await err.response.data.text()
            );

            message = errorData.message || message;
          } catch {
            // Keep original error message
          }
        }

        setError(message);
      } finally {
        setLoading(false);
      }
    };

    if (video?._id) {
      fetchVideo();
    }

    return () => {
      savePlaybackProgress();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [video?._id, savePlaybackProgress]);

  useEffect(() => {
    if (!isPlaying) return;

    const progressInterval = window.setInterval(
      () => savePlaybackProgress(),
      15000
    );

    return () => window.clearInterval(progressInterval);
  }, [isPlaying, savePlaybackProgress]);

  useEffect(() => {
    const saveOnPageHide = () => savePlaybackProgress();
    window.addEventListener("pagehide", saveOnPageHide);

    return () =>
      window.removeEventListener("pagehide", saveOnPageHide);
  }, [savePlaybackProgress]);

  useEffect(() => {
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }

    if (!isPlaying) {
      setControlsVisible(true);
      return;
    }

    controlsTimeoutRef.current = setTimeout(
      () => setControlsVisible(false),
      3000
    );

    return () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    };
  }, [isPlaying]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(
        document.fullscreenElement === playerRef.current
      );
    };

    document.addEventListener(
      "fullscreenchange",
      handleFullscreenChange
    );

    return () => {
      document.removeEventListener(
        "fullscreenchange",
        handleFullscreenChange
      );
    };
  }, []);

  useEffect(() => {
    const player = videoRef.current;
    if (!player) {
      setPictureInPictureSupported(false);
      setIsPictureInPicture(false);
      return;
    }

    setPictureInPictureSupported(
      document.pictureInPictureEnabled &&
        typeof player.requestPictureInPicture === "function"
    );

    const syncPictureInPictureState = () => {
      setIsPictureInPicture(
        document.pictureInPictureElement === player
      );
    };

    player.addEventListener(
      "enterpictureinpicture",
      syncPictureInPictureState
    );
    player.addEventListener(
      "leavepictureinpicture",
      syncPictureInPictureState
    );
    syncPictureInPictureState();

    return () => {
      player.removeEventListener(
        "enterpictureinpicture",
        syncPictureInPictureState
      );
      player.removeEventListener(
        "leavepictureinpicture",
        syncPictureInPictureState
      );
    };
  }, [videoUrl]);

  useEffect(
    () => () => {
      if (controlsTimeoutRef.current) {
        clearTimeout(controlsTimeoutRef.current);
      }
    },
    []
  );

  const revealControls = () => {
    setControlsVisible(true);

    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }

    if (isPlaying) {
      controlsTimeoutRef.current = setTimeout(
        () => setControlsVisible(false),
        3000
      );
    }
  };

  const togglePlayback = () => {
    const player = videoRef.current;
    if (!player) return;

    if (player.paused) {
      player.play().catch((playError) => {
        console.error("Video playback error:", playError);
      });
    } else {
      player.pause();
    }
    revealControls();
  };

  const toggleMute = () => {
    const player = videoRef.current;
    if (!player) return;

    if (player.muted || player.volume === 0) {
      player.muted = false;
      if (player.volume === 0) {
        player.volume = volume > 0 ? volume : 1;
      }
    } else {
      player.muted = true;
    }

    setVolume(player.volume);
    setIsMuted(player.muted);
    revealControls();
  };

  const toggleFullscreen = async () => {
    const container = playerRef.current;
    if (!container) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container.requestFullscreen) {
        await container.requestFullscreen();
      } else {
        const player = videoRef.current as
          | (HTMLVideoElement & {
              webkitEnterFullscreen?: () => void;
            })
          | null;
        player?.webkitEnterFullscreen?.();
      }
    } catch (fullscreenError) {
      console.error("Fullscreen toggle failed:", fullscreenError);
    }
    revealControls();
  };

  const togglePictureInPicture = async () => {
    const player = videoRef.current;
    if (!player) return;

    try {
      if (document.pictureInPictureElement === player) {
        await document.exitPictureInPicture();
      } else if (
        document.pictureInPictureEnabled &&
        typeof player.requestPictureInPicture === "function"
      ) {
        await player.requestPictureInPicture();
      } else {
        setPictureInPictureSupported(false);
      }
    } catch (pictureInPictureError) {
      console.error(
        "Picture-in-Picture toggle failed:",
        pictureInPictureError
      );
    }
    revealControls();
  };

  const announcePlaybackStarted = () => {
    const message = {
      playerId: playbackInstanceIdRef.current,
      eventId: `${Date.now()}-${Math.random()}`,
    };
    window.dispatchEvent(
      new CustomEvent(PLAYBACK_EVENT_NAME, { detail: message })
    );
    playbackChannelRef.current?.postMessage(message);

    try {
      window.localStorage.setItem(
        PLAYBACK_STORAGE_KEY,
        JSON.stringify(message)
      );
    } catch (storageError) {
      console.error("Unable to coordinate playback across tabs:", storageError);
    }
  };

  const selectSubtitle = (value: string) => {
    setSelectedSubtitle(value);
    const textTracks = videoRef.current?.textTracks;
    if (!textTracks) return;

    Array.from(textTracks).forEach((track, index) => {
      track.mode = value === String(index) ? "showing" : "disabled";
    });
  };

  const handleKeyboardShortcuts = (
    event: ReactKeyboardEvent<HTMLDivElement>
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) {
      return;
    }

    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        "input, textarea, select, button, [contenteditable]"
      )
    ) {
      return;
    }

    const player = videoRef.current;
    if (!player) return;

    switch (event.code) {
      case "Space":
        event.preventDefault();
        togglePlayback();
        return;
      case "ArrowLeft":
        event.preventDefault();
        if (Number.isFinite(player.currentTime)) {
          player.currentTime = Math.max(0, player.currentTime - 10);
          progressPositionRef.current = player.currentTime;
          setCurrentTime(player.currentTime);
        }
        revealControls();
        return;
      case "ArrowRight":
        event.preventDefault();
        if (
          Number.isFinite(player.currentTime) &&
          Number.isFinite(player.duration)
        ) {
          player.currentTime = Math.min(
            player.duration,
            player.currentTime + 10
          );
          progressPositionRef.current = player.currentTime;
          setCurrentTime(player.currentTime);
        }
        revealControls();
        return;
      case "ArrowUp": {
        event.preventDefault();
        const nextVolume = Math.min(1, player.volume + 0.1);
        player.volume = nextVolume;
        player.muted = false;
        setVolume(nextVolume);
        setIsMuted(false);
        revealControls();
        return;
      }
      case "ArrowDown": {
        event.preventDefault();
        const nextVolume = Math.max(0, player.volume - 0.1);
        player.volume = nextVolume;
        player.muted = nextVolume === 0;
        setVolume(nextVolume);
        setIsMuted(player.muted);
        revealControls();
        return;
      }
    }

    const key = event.key.toLowerCase();
    if (key === "m") {
      event.preventDefault();
      toggleMute();
    } else if (key === "f") {
      event.preventDefault();
      void toggleFullscreen();
    }
  };

  if (loading) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-lg bg-black text-white">
        Loading video...
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex aspect-video flex-col items-center justify-center rounded-lg bg-gray-900 p-6 text-center text-white">
        <p className="text-lg font-semibold">
          Unable to play video
        </p>
        <p className="mt-2 text-sm text-gray-300">
          {error}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={playerRef}
      tabIndex={0}
      className={`relative overflow-hidden bg-black text-white ${
        isTheaterMode
          ? "fixed inset-0 z-50 flex h-screen w-screen items-center justify-center rounded-none p-2 sm:p-6"
          : "aspect-video rounded-lg"
      }`}
      onMouseMove={revealControls}
      onTouchStart={revealControls}
      onKeyDown={handleKeyboardShortcuts}
    >
      <video
        key={video._id}
        ref={videoRef}
        src={videoUrl}
        className="h-full w-full object-contain"
        playsInline
        onEmptied={updateBufferedRanges}
        onProgress={updateBufferedRanges}
        onWaiting={() => {
          setIsBuffering(true);
          updateBufferedRanges();
        }}
        onCanPlay={() => {
          setIsBuffering(false);
          updateBufferedRanges();
        }}
        onPlaying={() => {
          setIsBuffering(false);
          updateBufferedRanges();
        }}
        onStalled={() => {
          setIsBuffering(true);
          updateBufferedRanges();
        }}
        onLoadedMetadata={(event) => {
          const player = event.currentTarget;
          const videoDuration =
            Number.isFinite(player.duration) && player.duration > 0
              ? player.duration
              : 0;
          progressDurationRef.current = videoDuration;
          setDuration(videoDuration);
          updateBufferedRanges();

          const resumePosition = resumePositionRef.current;
          if (resumePosition > 0 && resumePosition < videoDuration) {
            player.currentTime = resumePosition;
            progressPositionRef.current = resumePosition;
            setCurrentTime(resumePosition);
          }
          resumePositionRef.current = 0;

          setVolume(event.currentTarget.volume);
          setIsMuted(event.currentTarget.muted);
          Array.from(event.currentTarget.textTracks).forEach(
            (track) => (track.mode = "disabled")
          );

          if (autoPlay && !autoPlayAttemptedRef.current) {
            autoPlayAttemptedRef.current = true;
            player.play().catch((playError) => {
              console.error("Autoplay was blocked:", playError);
            });
          }
        }}
        onDurationChange={(event) => {
          const videoDuration = event.currentTarget.duration;
          const safeDuration =
            Number.isFinite(videoDuration) && videoDuration > 0
              ? videoDuration
              : 0;
          progressDurationRef.current = safeDuration;
          setDuration(safeDuration);
          updateBufferedRanges();
        }}
        onTimeUpdate={(event) => {
          progressPositionRef.current =
            event.currentTarget.currentTime;
          progressDurationRef.current = event.currentTarget.duration;
          setCurrentTime(event.currentTarget.currentTime);
        }}
        onSeeked={(event) => {
          progressPositionRef.current =
            event.currentTarget.currentTime;
          setCurrentTime(event.currentTarget.currentTime);
          updateBufferedRanges();
        }}
        onPlay={() => {
          setIsPlaying(true);
          announcePlaybackStarted();
        }}
        onPause={(event) => {
          setIsPlaying(false);
          setIsBuffering(false);
          if (!event.currentTarget.ended) {
            progressPositionRef.current =
              event.currentTarget.currentTime;
            progressDurationRef.current =
              event.currentTarget.duration;
            savePlaybackProgress();
          }
        }}
        onEnded={(event) => {
          setIsPlaying(false);
          setIsBuffering(false);
          progressPositionRef.current = event.currentTarget.duration;
          progressDurationRef.current = event.currentTarget.duration;
          setCurrentTime(event.currentTarget.duration);
          savePlaybackProgress(true);
          onPlaybackEnded?.();
        }}
        onVolumeChange={(event) => {
          setVolume(event.currentTarget.volume);
          setIsMuted(event.currentTarget.muted);
        }}
      >
        {video.subtitles?.map((subtitle) => (
          <track
            key={subtitle.src}
            kind="subtitles"
            src={subtitle.src}
            srcLang={subtitle.language || "en"}
            label={subtitle.label}
          />
        ))}
        Your browser does not support the video tag.
      </video>
      {isBuffering && (
        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          role="status"
          aria-live="polite"
        >
          <span className="h-10 w-10 animate-spin rounded-full border-4 border-white/40 border-t-white" />
          <span className="sr-only">Buffering video</span>
        </div>
      )}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-3 pb-3 pt-8 transition-opacity sm:px-4 ${
          controlsVisible
            ? "opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <div
          className="relative mb-2"
          onPointerMove={(event) => {
            if (!video.thumbnail || !duration) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const position = Math.min(
              1,
              Math.max(0, (event.clientX - bounds.left) / bounds.width)
            );
            setTimelinePreview({ position: position * 100, time: position * duration });
          }}
          onPointerLeave={() => setTimelinePreview(null)}
        >
          {timelinePreview && video.thumbnail && (
            <div
              className="pointer-events-none absolute bottom-full z-20 mb-2 -translate-x-1/2 overflow-hidden rounded bg-black shadow-lg"
              style={{ left: `${timelinePreview.position}%` }}
            >
              <img
                src={video.thumbnail}
                alt=""
                className="h-20 w-32 object-cover"
              />
              <span className="block px-2 py-1 text-center text-xs text-white">
                {formatTime(timelinePreview.time)}
              </span>
            </div>
          )}
          <div className="relative h-1.5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-1/2 z-0 h-1 -translate-y-1/2 overflow-hidden rounded bg-white/30"
            >
              {duration > 0 &&
                bufferedRanges.map((range, index) => (
                  <span
                    key={`${range.start}-${range.end}-${index}`}
                    className="absolute inset-y-0 bg-white/60"
                    style={{
                      left: `${(range.start / duration) * 100}%`,
                      width: `${((range.end - range.start) / duration) * 100}%`,
                    }}
                  />
                ))}
            </div>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(currentTime, duration)}
              aria-label="Seek video"
              disabled={!duration}
              onChange={(event) => {
                const nextTime = Number(event.target.value);
                if (videoRef.current) {
                  videoRef.current.currentTime = nextTime;
                }
                progressPositionRef.current = nextTime;
                setCurrentTime(nextTime);
              }}
              className="relative z-10 h-1.5 w-full cursor-pointer accent-red-500 disabled:cursor-default [&::-webkit-slider-runnable-track]:bg-transparent [&::-moz-range-track]:bg-transparent"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <button
            type="button"
            onClick={togglePlayback}
            aria-label={isPlaying ? "Pause video" : "Play video"}
            title={isPlaying ? "Pause" : "Play"}
            className="rounded p-1.5 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            {isPlaying ? <Pause size={20} /> : <Play size={20} />}
          </button>

          <span className="min-w-[5.5rem] text-xs tabular-nums sm:text-sm">
            {formatTime(currentTime)} / {formatTime(duration)} ·{" "}
            {formatRemainingTime(currentTime, duration)}
          </span>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <label className="flex items-center gap-1 text-xs">
              <span className="sr-only">Subtitles</span>
              <select
                value={selectedSubtitle}
                disabled={!video.subtitles?.length}
                aria-label="Subtitles"
                onChange={(event) => selectSubtitle(event.target.value)}
                className="max-w-28 rounded bg-black/70 px-1.5 py-1 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60"
              >
                <option value="off">
                  {video.subtitles?.length ? "Subtitles off" : "No subtitles"}
                </option>
                {video.subtitles?.map((subtitle, index) => (
                  <option key={subtitle.src} value={String(index)}>
                    {subtitle.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted || volume === 0 ? "Unmute" : "Mute"}
              title={isMuted || volume === 0 ? "Unmute" : "Mute"}
              className="rounded p-1.5 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              {isMuted || volume === 0 ? (
                <VolumeX size={20} />
              ) : (
                <Volume2 size={20} />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              aria-label="Volume"
              onChange={(event) => {
                const nextVolume = Number(event.target.value);
                if (videoRef.current) {
                  videoRef.current.volume = nextVolume;
                  videoRef.current.muted = nextVolume === 0;
                }
                setVolume(nextVolume);
                setIsMuted(nextVolume === 0);
              }}
              className="h-1.5 w-16 cursor-pointer accent-white sm:w-20"
            />
            <label className="flex items-center gap-1 text-xs">
              <span className="sr-only">Playback speed</span>
              <select
                value={playbackRate}
                aria-label="Playback speed"
                onChange={(event) => {
                  const nextRate = Number(event.target.value);
                  if (videoRef.current) {
                    videoRef.current.playbackRate = nextRate;
                  }
                  setPlaybackRate(nextRate);
                }}
                className="rounded bg-black/70 px-1.5 py-1 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              >
                {playbackRates.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => setIsTheaterMode((enabled) => !enabled)}
              aria-label={isTheaterMode ? "Exit theater mode" : "Theater mode"}
              title={isTheaterMode ? "Exit theater mode" : "Theater mode"}
              className="rounded p-1.5 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <Monitor size={20} />
            </button>
            <button
              type="button"
              onClick={togglePictureInPicture}
              disabled={!pictureInPictureSupported}
              aria-label={
                !pictureInPictureSupported
                  ? "Picture-in-Picture unavailable"
                  : isPictureInPicture
                    ? "Exit Picture-in-Picture"
                    : "Enter Picture-in-Picture"
              }
              title={
                !pictureInPictureSupported
                  ? "Picture-in-Picture unavailable"
                  : isPictureInPicture
                    ? "Exit Picture-in-Picture"
                    : "Picture-in-Picture"
              }
              className="rounded p-1.5 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <PictureInPicture2 size={20} />
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={
                isFullscreen ? "Exit fullscreen" : "Enter fullscreen"
              }
              title={
                isFullscreen ? "Exit fullscreen" : "Fullscreen"
              }
              className="rounded p-1.5 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              {isFullscreen ? (
                <Minimize size={20} />
              ) : (
                <Maximize size={20} />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}