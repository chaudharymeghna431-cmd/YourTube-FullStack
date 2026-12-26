import React, { useEffect, useState } from "react";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import { Download,Video,Loader2,RefreshCw,} from "lucide-react";

const Downloads = () => {
  const { user, authLoading } = useUser();

  const [downloads, setDownloads] = useState<any[]>([]);
  const [subscription, setSubscription] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [subscriptionError, setSubscriptionError] = useState("");

  // Fetch download history
  const fetchHistory = async () => {
    try {
      const response = await axiosInstance.get("/download/history");
      setDownloads(response.data.downloads || []);
      setError("");
    } catch (err: any) {
      console.error("Download history error:", err);

      setError(
        err.response?.data?.message ||
          "Unable to load download history."
      );
    }
  };

  // Fetch subscription details
  const fetchSubscription = async () => {
    try {
      const response = await axiosInstance.get(
        "/subscription/details"
      );

      setSubscription(response.data);
      setSubscriptionError("");
    } catch (err: any) {
      console.error("Subscription fetch error:", err);

      setSubscriptionError(
        err.response?.data?.message ||
          "Unable to load subscription details."
      );
    }
  };

  // Load data after authentication
  useEffect(() => {
    if (authLoading) return;

    if (!user?._id) {
      setLoading(false);
      return;
    }

    const fetchData = async () => {
      setLoading(true);
      setError("");

      await Promise.allSettled([
        fetchHistory(),
        fetchSubscription(),
      ]);

      setLoading(false);
    };

    fetchData();
  }, [user?._id, authLoading]);

  // Format file size
  const formatSize = (bytes: number) => {
    if (!bytes || bytes <= 0) return "Unknown size";

    const kb = bytes / 1024;
    const mb = kb / 1024;
    const gb = mb / 1024;

    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    if (mb >= 1) return `${mb.toFixed(2)} MB`;

    return `${kb.toFixed(2)} KB`;
  };

  // Extract error message from blob
  const getBlobError = async (blob: Blob) => {
    try {
      const text = await blob.text();
      const data = JSON.parse(text);

      return data.message || "Download failed.";
    } catch {
      return "Unable to download video.";
    }
  };

  // Retry failed download
  const handleRetry = async (item: any) => {
    const videoId = item.videoId?._id;

    if (!videoId) {
      setError("Video is no longer available.");
      return;
    }

    try {
      setRetryingId(item._id);
      setError("");

      const response = await axiosInstance.get(
        `/download/${videoId}`,
        {
          responseType: "blob",
          params: {
            downloadRecordId: item._id,
          },
        }
      );

      // Handle JSON error responses
      if (
        response.data.type?.includes("application/json")
      ) {
        const message = await getBlobError(response.data);
        throw new Error(message);
      }

      // Create downloadable file
      const blobUrl = window.URL.createObjectURL(
        response.data
      );

      const link = document.createElement("a");

      link.href = blobUrl;
      link.download =
        item.videoId?.filename ||
        item.fileName ||
        "video.mp4";

      document.body.appendChild(link);
      link.click();
      link.remove();

      // Revoke URL after browser starts downloading
      setTimeout(() => {
        window.URL.revokeObjectURL(blobUrl);
      }, 1500);

      // Refresh history and quota
      setTimeout(async () => {
        await Promise.allSettled([
          fetchHistory(),
          fetchSubscription(),
        ]);
      }, 1500);

    } catch (err: any) {
      console.error("Retry download error:", err);

      let message =
        err.message || "Download could not be completed.";

      if (err.response?.data instanceof Blob) {
        message = await getBlobError(err.response.data);
      }

      setError(message);
    } finally {
      setRetryingId(null);
    }
  };

  // Loading screen
  if (authLoading || loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loader2 className="animate-spin w-8 h-8" />
        <span className="ml-2">Loading downloads...</span>
      </div>
    );
  }

  // Login check
  if (!user) {
    return (
      <div className="p-8 text-center">
        <Download className="mx-auto w-12 h-12 mb-3" />

        <h2 className="text-xl font-semibold">
          Please login to view downloads
        </h2>
      </div>
    );
  }

  return (
    <div className="p-6 w-full">

      {/* Page Heading */}
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <Download />
        My Downloads
      </h1>

      {/* Subscription Quota */}
      {subscription?.quota && (
        <div className="bg-white border rounded-lg p-5 mb-6">

          <h2 className="text-lg font-semibold mb-4">
            Subscription & Download Quota
          </h2>

          <p className="mb-3">
            Plan:{" "}
            <span className="font-semibold">
              {subscription.subscription?.plan || "Free"}
            </span>
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            {/* Daily Quota */}
            <div className="bg-gray-50 p-4 rounded-lg">
              <p className="font-medium">
                Daily Downloads
              </p>

              <p className="text-xl font-bold">
                {subscription.quota.dailyUsed} /{" "}
                {subscription.quota.dailyLimit}
              </p>

              <p className="text-sm text-gray-600">
                Remaining:{" "}
                {subscription.quota.dailyRemaining}
              </p>
            </div>

            {/* Monthly Quota */}
            <div className="bg-gray-50 p-4 rounded-lg">
              <p className="font-medium">
                Monthly Downloads
              </p>

              <p className="text-xl font-bold">
                {subscription.quota.monthlyUsed} /{" "}
                {subscription.quota.monthlyLimit}
              </p>

              <p className="text-sm text-gray-600">
                Remaining:{" "}
                {subscription.quota.monthlyRemaining}
              </p>
            </div>

          </div>
        </div>
      )}

      {/* Subscription Error */}
      {subscriptionError && (
        <p className="text-orange-600 mb-4">
          {subscriptionError}
        </p>
      )}

      {/* General Error */}
      {error && (
        <div className="bg-red-50 text-red-600 p-3 rounded-lg mb-4">
          {error}
        </div>
      )}

      {/* Download History */}
      <h2 className="text-lg font-semibold mb-4">
        Download History
      </h2>

      {downloads.length === 0 ? (
        <div className="text-center py-12 border rounded-lg">
          <Video className="mx-auto w-12 h-12 text-gray-400 mb-3" />

          <p className="text-gray-600">
            You haven't downloaded any videos yet.
          </p>
        </div>
      ) : (
        <div className="space-y-4">

          {downloads.map((item) => {
            const video = item.videoId;

            return (
              <div
                key={item._id}
                className="border rounded-lg p-4 flex flex-col md:flex-row gap-4"
              >

               {/* Video Thumbnail */}
<div className="w-full md:w-48 h-28 bg-gray-100 rounded-lg overflow-hidden flex items-center justify-center">
  {video?.thumbnail ? (
    <img
      src={video.thumbnail}
      alt={video.videotitle || "Video thumbnail"}
      className="w-full h-full object-cover"
    />
  ) : (
    <Video className="w-10 h-10 text-gray-400" />
  )}
</div>

                {/* Video Information */}
                <div className="flex-1">

                  <h3 className="font-semibold text-lg">
                    {video?.videotitle ||
                      "Video unavailable"}
                  </h3>

                  <p className="text-sm text-gray-600 mt-1">
                    Downloaded:{" "}
                    {item.downloadDate
                      ? new Date(
                          item.downloadDate
                        ).toLocaleString()
                      : "Unknown"}
                  </p>

                  <p className="text-sm text-gray-600">
                    File Size: {formatSize(item.fileSize)}
                  </p>

                  <p className="text-sm text-gray-600">
                    Plan Used: {item.subscriptionPlan}
                  </p>

                  {/* Download Status */}
                  <p className="text-sm mt-2">
                    Status:{" "}
                    <span
                      className={
                        item.status === "completed"
                          ? "text-green-600 font-semibold"
                          : item.status === "failed"
                          ? "text-red-600 font-semibold"
                          : "text-yellow-600 font-semibold"
                      }
                    >
                      {item.status}
                    </span>
                  </p>

                  {/* Retry Button */}
                  {item.status === "failed" && (
                    <button
                      onClick={() => handleRetry(item)}
                      disabled={retryingId === item._id}
                      className="mt-3 flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-sm"
                    >
                      {retryingId === item._id ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Retrying...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="w-4 h-4" />
                          Retry Download
                        </>
                      )}
                    </button>
                  )}

                </div>
              </div>
            );
          })}

        </div>
      )}

    </div>
  );
};

export default Downloads;