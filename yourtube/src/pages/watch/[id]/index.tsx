
import Comments from "@/components/Comments";
import RelatedVideos from "@/components/RelatedVideos";
import VideoInfo from "@/components/VideoInfo";
import Videopplayer from "@/components/Videopplayer";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";

const planRanks: Record<string, number> = {
  Free: 0,
  Bronze: 1,
  Silver: 2,
  Gold: 3,
};

const Index = () => {
  const router = useRouter();
  const { id } = router.query;
  const { user, authLoading } = useUser();

  const [videos, setvideo] = useState<any>(null);
  const [video, setvide] = useState<any>(null);
  const [loading, setloading] = useState(true);

  const [downloadLoading, setDownloadLoading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState("");
  const [autoplayCountdown, setAutoplayCountdown] =
    useState<number | null>(null);

  const [userPlan, setUserPlan] = useState("Free");
  const [subscriptionLoading, setSubscriptionLoading] = useState(true);

  useEffect(() => {
    const fetchvideo = async () => {
      if (!id || typeof id !== "string") return;

      try {
        const res = await axiosInstance.get("/video/getall");

        const selectedVideo = res.data?.find(
          (vid: any) => vid._id === id
        );

        setvideo(selectedVideo || null);
        setvide(res.data);
      } catch (error) {
        console.log(error);
      } finally {
        setloading(false);
      }
    };

    fetchvideo();
  }, [id]);

  // Fetch current subscription
  useEffect(() => {
    if (authLoading) {
      setSubscriptionLoading(true);
      return;
    }

    const fetchSubscription = async () => {
      if (!user?._id) {
        setUserPlan("Free");
        setSubscriptionLoading(false);
        return;
      }

      try {
        setSubscriptionLoading(true);
        const response = await axiosInstance.get(
          "/subscription/details"
        );

        setUserPlan(
          response.data?.subscription?.plan || "Free"
        );
      } catch (error) {
        console.error("Subscription fetch error:", error);
        setUserPlan("Free");
      } finally {
        setSubscriptionLoading(false);
      }
    };

    fetchSubscription();
  }, [user?._id, authLoading]);

  // Check video access
  const requiredPlan = videos?.requiredPlan || "Free";

  const hasVideoAccess =
    !videos?.isPremium ||
    (planRanks[userPlan] !== undefined &&
      planRanks[userPlan] >=
        (planRanks[requiredPlan] ?? 99));

  const nextVideo = Array.isArray(video)
    ? video.find((candidate: any) => {
        if (candidate._id === videos?._id) return false;

        const candidatePlanRank =
          planRanks[candidate.requiredPlan || "Free"];

        return (
          candidatePlanRank !== undefined &&
          planRanks[userPlan] >= candidatePlanRank
        );
      })
    : null;
  const nextVideoId = nextVideo?._id;
  const shouldAutoPlay = router.query.autoplay === "1";

  useEffect(() => {
    setAutoplayCountdown(null);
  }, [id]);

  useEffect(() => {
    if (autoplayCountdown === null || !nextVideoId) return;

    if (autoplayCountdown === 0) {
      setAutoplayCountdown(null);
      void router.push(`/watch/${nextVideoId}?autoplay=1`);
      return;
    }

    const timer = window.setTimeout(
      () =>
        setAutoplayCountdown((countdown) =>
          countdown === null ? null : countdown - 1
        ),
      1000
    );

    return () => window.clearTimeout(timer);
  }, [autoplayCountdown, nextVideoId, router]);

  const handlePlaybackEnded = () => {
    if (nextVideoId) setAutoplayCountdown(5);
  };

  const handlePlayNow = () => {
    if (!nextVideoId) return;

    setAutoplayCountdown(null);
    void router.push(`/watch/${nextVideoId}?autoplay=1`);
  };

  // Download video
  const handleDownload = async () => {
    if (!user?._id) {
      setDownloadMessage("Please login to download videos.");
      return;
    }

    if (!videos?._id) return;

    if (!hasVideoAccess) {
      setDownloadMessage(
        `This video requires ${requiredPlan} subscription or higher.`
      );
      return;
    }

    try {
      setDownloadLoading(true);
      setDownloadMessage("");

      const response = await axiosInstance.get(
        `/download/${videos._id}`,
        {
          responseType: "blob",
        }
      );

      const blob = new Blob([response.data], {
        type: response.headers["content-type"] || "video/mp4",
      });

      if (blob.type.includes("application/json")) {
        const errorData = JSON.parse(await blob.text());
        throw new Error(errorData.message || "Download failed");
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = videos.filename || "video.mp4";

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => {
        window.URL.revokeObjectURL(url);
      }, 1000);

      setDownloadMessage("Video downloaded successfully!");
    } catch (error: any) {
      console.error("Download error:", error);

      let message = error.message || "Unable to download video.";

      if (error.response?.data instanceof Blob) {
        try {
          const errorData = JSON.parse(
            await error.response.data.text()
          );
          message = errorData.message || message;
        } catch {
          // Keep original message
        }
      } else if (error.response?.data?.message) {
        message = error.response.data.message;
      }

      setDownloadMessage(message);
    } finally {
      setDownloadLoading(false);
    }
  };

  if (authLoading || loading || subscriptionLoading) {
    return <div className="p-6">Loading...</div>;
  }

  if (!videos) {
    return <div className="p-6">Video not found</div>;
  }

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto p-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">

            {!hasVideoAccess ? (
              <div className="flex min-h-[350px] flex-col items-center justify-center rounded-xl bg-gray-900 p-8 text-center text-white">
                <div className="mb-4 text-5xl">🔒</div>

                <h2 className="text-2xl font-bold">
                  Premium Content
                </h2>

                <p className="mt-3 text-gray-300">
                  This video requires a{" "}
                  <strong>{requiredPlan}</strong> subscription
                  or higher.
                </p>

                <p className="mt-2 text-sm text-gray-400">
                  Your current plan: {userPlan}
                </p>

                <button
                  onClick={() => router.push("/subscriptions")}
                  className="mt-6 rounded-lg bg-yellow-500 px-6 py-3 font-semibold text-black hover:bg-yellow-400"
                >
                  View Subscription Plans
                </button>
              </div>
            ) : user?._id ? (
              <div className="relative">
                <Videopplayer
                  video={videos}
                  onPlaybackEnded={handlePlaybackEnded}
                  autoPlay={shouldAutoPlay}
                />
                {autoplayCountdown !== null && nextVideo && (
                  <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/70 p-3 sm:items-center sm:p-6">
                    <div className="w-full max-w-md rounded-xl bg-white p-4 text-gray-900 shadow-xl sm:p-5">
                      <p className="mb-3 text-sm font-medium text-gray-600">
                        Next video in {autoplayCountdown} seconds
                      </p>
                      <div className="flex items-center gap-3">
                        {nextVideo.thumbnail ? (
                          <img
                            src={nextVideo.thumbnail}
                            alt={`${nextVideo.videotitle} thumbnail`}
                            className="h-16 w-28 flex-shrink-0 rounded object-cover sm:h-20 sm:w-36"
                          />
                        ) : (
                          <div className="flex h-16 w-28 flex-shrink-0 items-center justify-center rounded bg-gray-200 text-xs text-gray-500 sm:h-20 sm:w-36">
                            No thumbnail
                          </div>
                        )}
                        <h2 className="line-clamp-2 font-semibold">
                          {nextVideo.videotitle}
                        </h2>
                      </div>
                      <div className="mt-4 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setAutoplayCountdown(null)}
                          className="rounded-lg border border-gray-300 px-4 py-2 font-medium hover:bg-gray-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handlePlayNow}
                          className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
                        >
                          Play Now
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex min-h-[350px] items-center justify-center rounded-xl bg-gray-900 p-8 text-center text-white">
                Please sign in to watch this video.
              </div>
            )}

            {hasVideoAccess && (
              <>
                {/* Download Button */}
                <div className="flex flex-col gap-2">
                  <button
                    onClick={handleDownload}
                    disabled={downloadLoading}
                    className="w-fit rounded-lg bg-blue-600 px-5 py-2.5 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloadLoading
                      ? "Downloading..."
                      : "Download Video"}
                  </button>

                  {downloadMessage && (
                    <p className="text-sm text-gray-600">
                      {downloadMessage}
                    </p>
                  )}
                </div>

                <VideoInfo video={videos} />
                <Comments videoId={typeof id === "string" ? id : ""} />
              </>
            )}
          </div>

          <div className="space-y-4">
            <RelatedVideos videos={video} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default Index;
