import React, { useEffect, useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Textarea } from "./ui/textarea";
import { Button } from "./ui/button";
import { formatDistanceToNow } from "date-fns";
import { useUser } from "@/lib/AuthContext";
import axiosInstance from "@/lib/axiosinstance";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback": () => void;
          "error-callback": () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface Comment {
  _id: string;
  videoid: string;
  userid: string;
  commentbody: string;
  usercommented: string;
  commentedon: string;
  editedAt?: string | null;
  originalLanguage?: string;
  moderationStatus?: "active" | "hidden";
  parentCommentId?: string | null;
  likeCount?: number;
  dislikeCount?: number;
  viewerVote?: "like" | "dislike" | null;
  deletedAt?: string | null;
  reports?: Array<{
    reason: string;
    details?: string;
    status: string;
  }>;
  author?: {
    username: string;
    image: string;
    location?: string;
  };
}

const captchaSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

const Comments = ({ videoId }: { videoId: string }) => {
  const [comments, setComments] = useState<Comment[]>([]);
  const [newComment, setNewComment] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState("spam");
  const [translations, setTranslations] = useState<
    Record<string, { text: string; language: string }>
  >({});
  const [showTranslation, setShowTranslation] = useState<Record<string, boolean>>(
    {}
  );
  const [preferredLanguage, setPreferredLanguage] = useState("en");
  const [sort, setSort] = useState("newest");
  const [loading, setLoading] = useState(true);
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [reportedComments, setReportedComments] = useState<Comment[]>([]);
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const captchaContainerRef = useRef<HTMLDivElement>(null);
  const captchaWidgetRef = useRef<string | null>(null);
  const { user, authLoading } = useUser();
  const userId = user?._id ? String(user._id) : "";

  const loadComments = async () => {
    if (!userId || !videoId) {
      setComments([]);
      setLoading(false);
      return;
    }
    try {
      const response = await axiosInstance.get(
        `/comment/${videoId}?sort=${sort}`
      );
      setComments(response.data);
      setErrorMessage("");
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || "Unable to load comments."
      );
    } finally {
      setLoading(false);
    }
  };

  const loadReports = async () => {
    try {
      const response = await axiosInstance.get("/comment/admin/reports");
      setIsAdmin(true);
      setReportedComments(response.data);
    } catch (error: any) {
      if (error.response?.status === 403) setIsAdmin(false);
    }
  };

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.language) {
      setPreferredLanguage(navigator.language);
    }
  }, [userId]);

  useEffect(() => {
    if (authLoading) return;
    setLoading(true);
    void loadComments();
  }, [videoId, userId, authLoading, sort]);

  useEffect(() => {
    if (userId) void loadReports();
    else {
      setIsAdmin(false);
      setReportedComments([]);
    }
  }, [userId]);

  useEffect(() => {
    if (!captchaSiteKey || !captchaContainerRef.current) return;
    let active = true;
    const renderChallenge = () => {
      if (!active || !window.turnstile || !captchaContainerRef.current) return;
      captchaWidgetRef.current = window.turnstile.render(
        captchaContainerRef.current,
        {
          sitekey: captchaSiteKey,
          callback: setCaptchaToken,
          "expired-callback": () => setCaptchaToken(""),
          "error-callback": () => setCaptchaToken(""),
        }
      );
    };
    let script = document.querySelector<HTMLScriptElement>(
      'script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]'
    );
    const createdScript = !script;
    if (!script) {
      script = document.createElement("script");
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", renderChallenge);
    if (window.turnstile) renderChallenge();
    return () => {
      active = false;
      script?.removeEventListener("load", renderChallenge);
      if (captchaWidgetRef.current) {
        window.turnstile?.remove(captchaWidgetRef.current);
        captchaWidgetRef.current = null;
      }
      if (createdScript) script?.remove();
    };
  }, []);

  const handleSubmitComment = async () => {
    if (!userId || !newComment.trim()) return;
    setIsSubmitting(true);
    setErrorMessage("");
    try {
      const response = await axiosInstance.post("/comment/postcomment", {
        videoid: videoId,
        commentbody: newComment,
        ...(captchaSiteKey ? { captchaToken } : {}),
      });
      setNewComment("");
      setCaptchaToken("");
      if (captchaWidgetRef.current) {
        window.turnstile?.reset(captchaWidgetRef.current);
      }
      await loadComments();
      if (response.data.languageDetectionStatus !== "detected") {
        setErrorMessage(
          response.data.languageDetectionStatus === "not_configured"
            ? "Comment saved; set GOOGLE_TRANSLATE_API_KEY on the server to enable language detection."
            : "Comment saved; language detection is currently unavailable."
        );
      }
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || "Unable to post comment."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEdit = (comment: Comment) => {
    setEditingCommentId(comment._id);
    setEditText(comment.commentbody);
    setErrorMessage("");
  };

  const handleUpdateComment = async () => {
    if (!editingCommentId || !editText.trim()) return;
    try {
      await axiosInstance.post(`/comment/editcomment/${editingCommentId}`, {
        commentbody: editText,
      });
      setEditingCommentId(null);
      setEditText("");
      await loadComments();
    } catch (error: any) {
      setErrorMessage(error.response?.data?.message || "Unable to edit comment.");
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this comment?")) return;
    try {
      await axiosInstance.delete(`/comment/deletecomment/${id}`);
      await loadComments();
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || "Unable to delete comment."
      );
    }
  };

  const handleReply = async (id: string) => {
    if (!replyText.trim()) return;
    setIsSubmittingReply(true);
    try {
      await axiosInstance.post(`/comment/${id}/replies`, {
        commentbody: replyText,
        ...(captchaSiteKey ? { captchaToken } : {}),
      });
      setReplyingToId(null);
      setReplyText("");
      setCaptchaToken("");
      if (captchaWidgetRef.current) {
        window.turnstile?.reset(captchaWidgetRef.current);
      }
      await loadComments();
    } catch (error: any) {
      setErrorMessage(error.response?.data?.message || "Unable to post reply.");
    } finally {
      setIsSubmittingReply(false);
    }
  };

  const handleVote = async (id: string, action: "like" | "dislike" | "none") => {
    try {
      await axiosInstance.post(`/comment/${id}/vote`, { action });
      await loadComments();
    } catch (error: any) {
      setErrorMessage(error.response?.data?.message || "Unable to save vote.");
    }
  };

  const handleTranslate = async (item: Comment) => {
    if (translations[item._id]?.language === preferredLanguage) {
      setShowTranslation((current) => ({
        ...current,
        [item._id]: !current[item._id],
      }));
      return;
    }
    try {
      const response = await axiosInstance.post(
        `/comment/${item._id}/translate`,
        { targetLanguage: preferredLanguage }
      );
      setTranslations((current) => ({
        ...current,
        [item._id]: {
          text: response.data.translation,
          language: response.data.targetLanguage,
        },
      }));
      setShowTranslation((current) => ({ ...current, [item._id]: true }));
      setErrorMessage("");
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || "Unable to translate this comment."
      );
    }
  };

  const handleReport = async (id: string) => {
    try {
      await axiosInstance.post(`/comment/${id}/report`, {
        reason: reportReason,
      });
      setReportingId(null);
      setErrorMessage("Report submitted for review.");
    } catch (error: any) {
      setErrorMessage(error.response?.data?.message || "Unable to report comment.");
    }
  };

  const handleModeration = async (id: string, action: "hide" | "restore" | "dismiss-reports") => {
    setModeratingId(id);
    try {
      await axiosInstance.patch(`/comment/admin/${id}/moderation`, { action });
      await Promise.all([loadReports(), loadComments()]);
    } catch (error: any) {
      setErrorMessage(
        error.response?.data?.message || "Unable to moderate comment."
      );
    } finally {
      setModeratingId(null);
    }
  };

  if (authLoading || loading) {
    return <div className="py-4 text-sm text-gray-500">Loading comments...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{comments.length} Comments</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor="comment-sort">Sort:</label>
          <select
            id="comment-sort"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="rounded border bg-background px-2 py-1"
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="mostLiked">Most liked</option>
          </select>
          <label htmlFor="comment-language">Translate to:</label>
          <input
            id="comment-language"
            value={preferredLanguage}
            onChange={(event) => setPreferredLanguage(event.target.value)}
            aria-label="Preferred translation language"
            className="w-24 rounded border bg-background px-2 py-1"
            placeholder="en"
          />
        </div>
      </div>

      {errorMessage && (
        <p role="status" className="text-sm text-red-600">
          {errorMessage}
        </p>
      )}

      {user ? (
        <div className="flex gap-4">
          <Avatar className="h-10 w-10">
            <AvatarImage src={user.image || ""} />
            <AvatarFallback>{user.name?.[0] || "U"}</AvatarFallback>
          </Avatar>
          <div className="flex-1 space-y-2">
            <Textarea
              placeholder="Add a comment... Use @name to mention someone."
              value={newComment}
              onChange={(event) => setNewComment(event.target.value)}
              className="min-h-[80px] resize-none border-0 border-b-2 rounded-none focus-visible:ring-0"
            />
            {captchaSiteKey && <div ref={captchaContainerRef} />}
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => setNewComment("")}
                disabled={!newComment.trim()}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSubmitComment}
                disabled={
                  !newComment.trim() ||
                  isSubmitting ||
                  (Boolean(captchaSiteKey) && !captchaToken)
                }
              >
                {isSubmitting ? "Posting..." : "Comment"}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-gray-500">Sign in to view and post comments.</p>
      )}

      <div className="space-y-4">
        {comments.length === 0 ? (
          <p className="text-sm italic text-gray-500">
            No comments yet. Be the first to comment!
          </p>
        ) : (
          comments.map((item) => {
            const ownComment = item.userid === userId;
            const liked = item.viewerVote === "like";
            const disliked = item.viewerVote === "dislike";
            const translated = showTranslation[item._id]
              ? translations[item._id]?.text
              : null;
            const authorName =
              item.author?.username || item.usercommented || "User";
            return (
              <div
                key={item._id}
                className={`flex gap-4 ${item.parentCommentId ? "ml-8 border-l pl-4" : ""}`}
              >
                <Avatar className="h-10 w-10 shrink-0">
                  <AvatarImage src={item.author?.image || ""} />
                  <AvatarFallback>{authorName[0] || "U"}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{authorName}</span>
                    {item.author?.location && (
                      <span className="text-xs text-gray-500">
                        {item.author.location}
                      </span>
                    )}
                    <time
                      className="text-xs text-gray-600"
                      dateTime={item.commentedon}
                      title={new Date(item.commentedon).toLocaleString()}
                    >
                      {new Date(item.commentedon).toLocaleString()} (
                      {formatDistanceToNow(new Date(item.commentedon), {
                        addSuffix: true,
                      })}
                      )
                    </time>
                    {item.editedAt && (
                      <span className="text-xs text-gray-500">(edited)</span>
                    )}
                  </div>

                  {editingCommentId === item._id ? (
                    <div className="space-y-2">
                      <Textarea
                        value={editText}
                        onChange={(event) => setEditText(event.target.value)}
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          onClick={handleUpdateComment}
                          disabled={!editText.trim()}
                        >
                          Save
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setEditingCommentId(null);
                            setEditText("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap break-words text-sm">
                        {translated || item.commentbody}
                      </p>
                      {!item.deletedAt && (
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-gray-500">
                          <button
                            type="button"
                            onClick={() =>
                              handleVote(item._id, liked ? "none" : "like")
                            }
                          >
                            Like ({item.likeCount || 0})
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleVote(item._id, disliked ? "none" : "dislike")
                            }
                          >
                            Dislike ({item.dislikeCount || 0})
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTranslate(item)}
                          >
                            {translated ? "Show Original" : "Translate"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setReplyingToId(item._id)}
                          >
                            Reply
                          </button>
                          {!ownComment && (
                            <button
                              type="button"
                              onClick={() => setReportingId(item._id)}
                            >
                              Report
                            </button>
                          )}
                          {ownComment && (
                            <>
                              <button type="button" onClick={() => handleEdit(item)}>
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(item._id)}
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      )}
                      {replyingToId === item._id && (
                        <div className="mt-3 space-y-2">
                          <Textarea
                            value={replyText}
                            onChange={(event) => setReplyText(event.target.value)}
                            placeholder="Write a reply... Use @name to mention someone."
                          />
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="ghost"
                              onClick={() => setReplyingToId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              onClick={() => void handleReply(item._id)}
                              disabled={!replyText.trim() || isSubmittingReply}
                            >
                              Reply
                            </Button>
                          </div>
                        </div>
                      )}
                      {reportingId === item._id && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <label htmlFor={`report-reason-${item._id}`}>
                            Reason
                          </label>
                          <select
                            id={`report-reason-${item._id}`}
                            value={reportReason}
                            onChange={(event) => setReportReason(event.target.value)}
                            className="rounded border bg-background px-2 py-1"
                          >
                            {[
                              "spam",
                              "harassment",
                              "hate",
                              "misinformation",
                              "sexual",
                              "violence",
                              "other",
                            ].map((reason) => (
                              <option key={reason} value={reason}>
                                {reason}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            onClick={() => void handleReport(item._id)}
                          >
                            Submit report
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setReportingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {isAdmin && (
        <section className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">Comment review ({reportedComments.length})</h3>
          {reportedComments.map((reported) => (
            <div key={reported._id} className="rounded border p-3 text-sm">
              <p className="whitespace-pre-wrap">{reported.commentbody}</p>
              <ul className="mt-2 list-inside list-disc text-gray-500">
                {reported.reports
                  ?.filter((report) => report.status === "pending")
                  .map((report, index) => (
                    <li key={`${report.reason}-${index}`}>
                      {report.reason}
                      {report.details ? `: ${report.details}` : ""}
                    </li>
                  ))}
              </ul>
              <div className="mt-2 flex gap-2">
                {reported.moderationStatus === "hidden" ? (
                  <Button
                    size="sm"
                    disabled={moderatingId === reported._id}
                    onClick={() => void handleModeration(reported._id, "restore")}
                  >
                    Restore
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={moderatingId === reported._id}
                    onClick={() => void handleModeration(reported._id, "hide")}
                  >
                    Hide
                  </Button>
                )}
                {reported.reports?.some(
                  (report) => report.status === "pending"
                ) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={moderatingId === reported._id}
                    onClick={() =>
                      void handleModeration(reported._id, "dismiss-reports")
                    }
                  >
                    Dismiss reports
                  </Button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};

export default Comments;
