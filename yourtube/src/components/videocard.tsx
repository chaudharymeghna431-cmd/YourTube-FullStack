
"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback } from "./ui/avatar";

export default function VideoCard({ video }: any) {
  const requiredPlan = video?.requiredPlan || "Free";

  return (
    <Link href={`/watch/${video?._id}`} className="group">
      <div className="space-y-3">
        <div className="relative aspect-video rounded-lg overflow-hidden bg-gray-100">
          {video?.thumbnail ? (
            <img
              src={video.thumbnail}
              alt={`${video?.videotitle || "Video"} thumbnail`}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-gray-500">
              No thumbnail available
            </div>
          )}

          {/* Video Duration */}
          <div className="absolute bottom-2 right-2 bg-black/80 text-white text-xs px-1 rounded">
            10:24
          </div>

          {/* Premium Badge */}
          {video?.isPremium && (
            <div className="absolute top-2 left-2 rounded-md bg-yellow-500 px-3 py-1 text-xs font-bold text-black shadow">
              ★ {requiredPlan.toUpperCase()} PREMIUM
            </div>
          )}

          {/* Free Badge */}
          {!video?.isPremium && (
            <div className="absolute top-2 left-2 rounded-md bg-green-600 px-3 py-1 text-xs font-semibold text-white">
              FREE
            </div>
          )}

          {/* Priority Content Badge */}
          {video?.isPriorityContent && (
            <div className="absolute bottom-2 left-2 rounded-md bg-purple-600 px-2 py-1 text-xs font-semibold text-white">
              PRIORITY CONTENT
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <Avatar className="w-9 h-9 flex-shrink-0">
            <AvatarFallback>
              {video?.videochanel?.[0] || "V"}
            </AvatarFallback>
          </Avatar>

          <div className="flex-1 min-w-0">
            <h3 className="font-medium text-sm line-clamp-2 group-hover:text-blue-600">
              {video?.videotitle}
            </h3>

            <p className="text-sm text-gray-600 mt-1">
              {video?.videochanel}
            </p>

            <p className="text-sm text-gray-600">
              {(video?.views || 0).toLocaleString()} views •{" "}
              {video?.createdAt &&
              !isNaN(new Date(video.createdAt).getTime())
                ? `${formatDistanceToNow(new Date(video.createdAt))} ago`
                : "Recently uploaded"}
            </p>
          </div>
        </div>
      </div>
    </Link>
  );
}