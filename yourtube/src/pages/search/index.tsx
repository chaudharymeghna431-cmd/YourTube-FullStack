import SearchResult from "@/components/SearchResult";
import { useRouter } from "next/router";
import React, { Suspense } from "react";

const index = () => {
  const router = useRouter();
  const { q } = router.query;
  const query = typeof q === "string" ? q : q?.[0] ?? "";
  return (
    <div className="flex-1 p-4">
      <div className="max-w-6xl">
        {query && (
          <div className="mb-6">
            <h1 className="text-xl font-medium mb-4">
              Search results for "{query}"
            </h1>
          </div>
        )}
        <Suspense fallback={<div>Loading search results...</div>}>
          <SearchResult query={query} />
        </Suspense>
      </div>
    </div>
  );
};

export default index;
