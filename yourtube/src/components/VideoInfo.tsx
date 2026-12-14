"use client";

import React, { useEffect, useState, useRef } from "react";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Button } from "./ui/button";
import {
  Clock,
  Download,
  MoreHorizontal,
  Share,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { formatDistanceToNow} from "date-fns";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";

const VideoInfo = ({ video }: any) => {
  const [likes, setlikes] = useState(video?.Like || 0);
  const [dislikes, setDislikes] = useState(video?.Dislike || 0);
  const [isLiked, setIsLiked] = useState(false);
  const [isDisliked, setIsDisliked] = useState(false);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const [isWatchLater, setIsWatchLater] = useState(false);

  const { user, authLoading } = useUser();
  const processedVideoId = useRef<string | null>(null);

  // Update Like and Dislike values
  useEffect(() => {
    setlikes(video?.Like || 0);
    setDislikes(video?.Dislike || 0);
    setIsLiked(false);
    setIsDisliked(false);
  }, [video]);

  // Handle Watch History and Views
useEffect(() => {
  if (authLoading || !video?._id) return;

  // Prevent duplicate API calls for the same video
  if (processedVideoId.current === video._id) return;

  processedVideoId.current = video._id;

  const handleviews = async () => {
    try {
      // Save history only for logged-in users
      if (user?._id) {
        await axiosInstance.post(`/history/${video._id}`, {
          userId: user._id,
        });
      }

      // Increment views for both logged-in and logged-out users
      await axiosInstance.post(`/history/views/${video._id}`);

    } catch (error) {
      console.error("Unable to update video views/history:", error);
    }
  };

  handleviews();
}, [user, video?._id, authLoading]);
  // Handle Like
  const handleLike = async () => {
    if (!user?._id) {
      alert("Please sign in to like this video.");
      return;
    }

    try {
      const res = await axiosInstance.post(`/like/${video._id}`, {
        userId: user._id,
      });

      if (res.data.liked) {
        if (isLiked) {
          setlikes((prev: number) => Math.max(0, prev - 1));
          setIsLiked(false);
        } else {
          setlikes((prev: number) => prev + 1);
          setIsLiked(true);

          if (isDisliked) {
            setDislikes((prev: number) => Math.max(0, prev - 1));
            setIsDisliked(false);
          }
        }
      }
    } catch (error) {
      console.log("Like error:", error);
    }
  };

  // Handle Dislike
  const handleDislike = async () => {
    if (!user?._id) {
      alert("Please sign in to dislike this video.");
      return;
    }

    try {
      const res = await axiosInstance.post(`/like/${video._id}`, {
        userId: user._id,
      });

      if (!res.data.liked) {
        if (isDisliked) {
          setDislikes((prev: number) => Math.max(0, prev - 1));
          setIsDisliked(false);
        } else {
          setDislikes((prev: number) => prev + 1);
          setIsDisliked(true);

          if (isLiked) {
            setlikes((prev: number) => Math.max(0, prev - 1));
            setIsLiked(false);
          }
        }
      }
    } catch (error) {
      console.log("Dislike error:", error);
    }
  };

  // Handle Watch Later
  const handleWatchLater = async () => {
    if (!user?._id) {
      alert("Please sign in to save this video.");
      return;
    }

    try {
      const res = await axiosInstance.post(`/watch/${video._id}`, {
        userId: user._id,
      });

      setIsWatchLater(Boolean(res.data.watchlater));
    } catch (error) {
      console.log("Watch Later error:", error);
    }
  };

// Handle Download
const handleDownload = async () => {
  if (!user?._id) {
    alert("Please sign in to download this video.");
    return;
  }

  try {
    const response = await axiosInstance.get(`/download/${video._id}`, {
      responseType: "blob",
    });

    const blob = new Blob([response.data]);
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = video.filename || "video.mp4";
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
      window.URL.revokeObjectURL(url);
    }, 1000);

  } catch (error: any) {
console.warn("Download blocked:", error?.response?.status);
    const status = error?.response?.status;
    const responseData = error?.response?.data;

    let message = "Download failed. Please try again.";

    if (responseData instanceof Blob) {
      try {
        const errorText = await responseData.text();
        const errorData = JSON.parse(errorText);
        message = errorData.message || message;
      } catch {
        // Keep default message
      }
    }

    if (status === 409) {
      alert(message || "You have already downloaded this video today.");
    } else if (status === 403) {
      alert(message || "Your download quota is exhausted.");
    } else if (status === 401) {
      alert("Your session has expired. Please login again.");
    } else {
      alert(message);
    }
  }
};


  // Handle Share
  const handleShare = async () => {
    try {
      const shareUrl = window.location.href;

      if (navigator.share) {
        await navigator.share({
          title: video?.videotitle || "Video",
          url: shareUrl,
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        alert("Video link copied!");
      } else {
        window.prompt("Copy this video link:", shareUrl);
      }
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        console.log("Share error:", error);
      }
    }
  };

  const createdAt = video?.createdAt
    ? new Date(video.createdAt)
    : null;

  const validCreatedAt =
    createdAt && !Number.isNaN(createdAt.getTime());

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        {video?.videotitle || "Untitled video"}
      </h1>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar className="w-10 h-10">
            <AvatarFallback>
              {video?.videochanel?.[0] || "V"}
            </AvatarFallback>
          </Avatar>

          <div>
            <h3 className="font-medium">
              {video?.videochanel || "Unknown channel"}
            </h3>
            <p className="text-sm text-gray-600">
              1.2M subscribers
            </p>
          </div>

          <Button className="ml-2">Subscribe</Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-full bg-gray-100">
            <Button
              variant="ghost"
              size="sm"
              className="rounded-l-full"
              onClick={handleLike}
            >
              <ThumbsUp
                className={`mr-2 h-5 w-5 ${
                  isLiked ? "fill-black text-black" : ""
                }`}
              />
              {likes.toLocaleString()}
            </Button>

            <div className="h-6 w-px bg-gray-300" />

            <Button
              variant="ghost"
              size="sm"
              className="rounded-r-full"
              onClick={handleDislike}
            >
              <ThumbsDown
                className={`mr-2 h-5 w-5 ${
                  isDisliked ? "fill-black text-black" : ""
                }`}
              />
              {dislikes.toLocaleString()}
            </Button>
          </div>

          <Button
            variant="ghost"
            size="sm"
            className={`rounded-full bg-gray-100 ${
              isWatchLater ? "text-primary" : ""
            }`}
            onClick={handleWatchLater}
          >
            <Clock className="mr-2 h-5 w-5" />
            {isWatchLater ? "Saved" : "Watch Later"}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className="rounded-full bg-gray-100"
            onClick={handleShare}
          >
            <Share className="mr-2 h-5 w-5" />
            Share
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className="rounded-full bg-gray-100"
            onClick={handleDownload}
          >
            <Download className="mr-2 h-5 w-5" />
            Download
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="rounded-full bg-gray-100"
            aria-label="More options"
          >
            <MoreHorizontal className="h-5 w-5" />
          </Button>
        </div>
      </div>

      <div className="rounded-lg bg-gray-100 p-4">
        <div className="mb-2 flex gap-4 text-sm font-medium">
          <span>
            {(video?.views || 0).toLocaleString()} views
          </span>

          <span>
            {validCreatedAt
              ? `${formatDistanceToNow(createdAt as Date)} ago`
              : "Recently uploaded"}
          </span>
        </div>

        <div
          className={`text-sm ${
            showFullDescription ? "" : "line-clamp-3"
          }`}
        >
          <p>
            {video?.description ||
              "No description available for this video."}
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          className="mt-2 h-auto p-0 font-medium"
          onClick={() =>
            setShowFullDescription((prev) => !prev)
          }
        >
          {showFullDescription ? "Show less" : "Show more"}
        </Button>
      </div>
    </div>
  );
};

export default VideoInfo;