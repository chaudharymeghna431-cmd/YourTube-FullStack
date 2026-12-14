import CategoryTabs from "@/components/category-tabs";
import Videogrid from "@/components/Videogrid";
import { Suspense } from "react";
import VideoCall from "../video_call/videoCall";
export default function Home() {
  return (
    <main className="flex-1 p-4">
      <CategoryTabs />
      <VideoCall />
      <Suspense fallback={<div>Loading videos...</div>}>
        <Videogrid />
      </Suspense>
    </main>
  );
}
