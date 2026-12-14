
"use client";

import { useEffect, useState } from "react";
import axiosInstance from "@/lib/axiosinstance";

interface VideoPlayerProps {
  video: {
    _id: string;
    videotitle: string;
    filepath: string;
  };
}

export default function VideoPlayer({ video }: VideoPlayerProps) {
  const [videoUrl, setVideoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let objectUrl = "";

    const fetchVideo = async () => {
      try {
        setLoading(true);
        setError("");
        setVideoUrl("");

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
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [video?._id]);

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
    <div className="aspect-video overflow-hidden rounded-lg bg-black">
      <video
        key={video._id}
        src={videoUrl}
        className="h-full w-full"
        controls
        playsInline
      >
        Your browser does not support the video tag.
      </video>
    </div>
  );
}