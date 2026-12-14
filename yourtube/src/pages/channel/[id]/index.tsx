import ChannelHeader from "@/components/ChannelHeader";
import Channeltabs from "@/components/Channeltabs";
import ChannelVideos from "@/components/ChannelVideos";
import VideoUploader from "@/components/VideoUploader";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";

const Index = () => {
  const router = useRouter();
  const { id } = router.query;
  const { user } = useUser();

  const [videos, setVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!router.isReady || typeof id !== "string") return;

    let cancelled = false;

    const fetchVideos = async () => {
      setLoading(true);

      try {
        const res = await axiosInstance.get("/video/getall");

        const allVideos = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.files)
            ? res.data.files
            : [];

        // Show only videos uploaded to this channel.
        const channelVideos = allVideos.filter(
          (video: any) => String(video.uploader) === String(id)
        );

        if (!cancelled) {
          setVideos(channelVideos);
        }
      } catch (error) {
        console.error("Error fetching channel videos:", error);

        if (!cancelled) {
          setVideos([]);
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
  }, [router.isReady, id]);

  const channel = user;

  if (!router.isReady || !user) {
    return <div className="p-6">Loading channel...</div>;
  }

  return (
    <div className="flex-1 min-h-screen bg-white">
      <div className="max-w-full mx-auto">
        <ChannelHeader channel={channel} user={user} />

        <Channeltabs />

        <div className="px-4 pb-8">
          <VideoUploader
            channelId={id}
            channelName={channel?.channelname}
          />
        </div>

        <div className="px-4 pb-8">
          {loading ? (
            <p className="text-center py-8">Loading videos...</p>
          ) : (
            <ChannelVideos videos={videos} />
          )}
        </div>
      </div>
    </div>
  );
};

export default Index;
