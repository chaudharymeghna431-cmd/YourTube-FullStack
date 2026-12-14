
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
  const { user } = useUser();

  const [videos, setvideo] = useState<any>(null);
  const [video, setvide] = useState<any>(null);
  const [loading, setloading] = useState(true);

  const [downloadLoading, setDownloadLoading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState("");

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
    const fetchSubscription = async () => {
      if (!user?._id) {
        setUserPlan("Free");
        setSubscriptionLoading(false);
        return;
      }

      try {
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
  }, [user?._id]);

  // Check video access
  const requiredPlan = videos?.requiredPlan || "Free";

  const hasVideoAccess =
    !videos?.isPremium ||
    (planRanks[userPlan] !== undefined &&
      planRanks[userPlan] >=
        (planRanks[requiredPlan] ?? 99));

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

  if (loading || subscriptionLoading) {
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
            ) : (
              <Videopplayer video={videos} />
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
                <Comments videoId={id} />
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
