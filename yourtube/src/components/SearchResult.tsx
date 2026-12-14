import React, { useEffect, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import axiosInstance from "@/lib/axiosinstance";

const SearchResult = ({ query }: { query: string }) => {
  const [videos, setVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const fetchVideos = async () => {
      setLoading(true);
      setError(false);

      try {
        const res = await axiosInstance.get("/video/getall");

        const allVideos = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.files)
            ? res.data.files
            : [];

        const searchQuery = query.trim().toLowerCase();

        const results = allVideos.filter((video: any) => {
          const title = (video.videotitle || "").toLowerCase();
          const channel = (video.videochanel || "").toLowerCase();

          return (
            !searchQuery ||
            title.includes(searchQuery) ||
            channel.includes(searchQuery)
          );
        });

        if (!cancelled) {
          setVideos(results);
        }
      } catch (err) {
        console.error("Failed to fetch videos:", err);

        if (!cancelled) {
          setVideos([]);
          setError(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchVideos();

    return () => {
      cancelled = true;
    };
  }, [query]);

  if (!query.trim()) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600">
          Enter a search term to find videos and channels.
        </p>
      </div>
    );
  }

  if (loading) {
    return <div className="text-center py-12">Loading videos...</div>;
  }

  if (error) {
    return (
      <div className="text-center py-12">
        Unable to load videos. Please try again.
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-semibold mb-2">No results found</h2>
        <p className="text-gray-600">
          Try different keywords or remove search filters.
        </p>
      </div>
    );
  }

  const backendUrl =
    process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        {videos.map((video: any) => {
          const filePath = (video.filepath || "").replace(/\\/g, "/");
          const videoUrl = filePath
            ? `${backendUrl.replace(/\/$/, "")}/${filePath.replace(/^\/+/, "")}`
            : "";

          const createdAt = video.createdAt
            ? new Date(video.createdAt)
            : null;

          return (
            <div key={video._id} className="flex gap-4 group">
              <Link
                href={`/watch/${video._id}`}
                className="flex-shrink-0"
              >
                <div className="relative w-80 aspect-video bg-gray-100 rounded-lg overflow-hidden">
                  {videoUrl ? (
                    <video
                      src={videoUrl}
                      className="w-full h-full object-cover"
                      preload="metadata"
                      muted
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-500">
                      No preview available
                    </div>
                  )}
                </div>
              </Link>

              <div className="flex-1 min-w-0 py-1">
                <Link href={`/watch/${video._id}`}>
                  <h3 className="font-medium text-lg line-clamp-2 group-hover:text-blue-600 mb-2">
                    {video.videotitle || "Untitled video"}
                  </h3>
                </Link>

                <div className="flex items-center gap-2 text-sm text-gray-600 mb-2">
                  <span>{(video.views ?? 0).toLocaleString()} views</span>

                  {createdAt && !Number.isNaN(createdAt.getTime()) && (
                    <>
                      <span>•</span>
                      <span>
                        {formatDistanceToNow(createdAt, {
                          addSuffix: true,
                        })}
                      </span>
                    </>
                  )}
                </div>

                <Link
                  href={`/channel/${video.uploader || ""}`}
                  className="flex items-center gap-2 mb-2 hover:text-blue-600"
                >
                  <Avatar className="w-6 h-6">
                    <AvatarImage src="/placeholder.svg?height=24&width=24" />
                    <AvatarFallback className="text-xs">
                      {(video.videochanel || "C")[0].toUpperCase()}
                    </AvatarFallback>
                  </Avatar>

                  <span className="text-sm text-gray-600">
                    {video.videochanel || "Unknown channel"}
                  </span>
                </Link>

                {video.description && (
                  <p className="text-sm text-gray-700 line-clamp-2">
                    {video.description}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-center py-8">
        <p className="text-gray-600">
          Showing {videos.length} results for "{query}"
        </p>
      </div>
    </div>
  );
};

export default SearchResult;
