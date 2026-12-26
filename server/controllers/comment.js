import mongoose from "mongoose";
import comment from "../Modals/comment.js";
import { consumeSecurityRateLimit } from "../services/authSecurity.js";

const MAX_COMMENT_LENGTH = 2000;
const GOOGLE_TRANSLATE_API_KEY_ENV = "GOOGLE_TRANSLATE_API_KEY";
const GOOGLE_TRANSLATE_API_URL =
  "https://translation.googleapis.com/language/translate/v2";
const REPORT_REASONS = new Set([
  "spam",
  "harassment",
  "hate",
  "misinformation",
  "sexual",
  "violence",
  "other",
]);
const DEFAULT_BLOCKED_LINK_HOSTS = [
  "bit.ly",
  "tinyurl.com",
  "t.co",
  "cutt.ly",
  "is.gd",
  "rb.gy",
];

const normalizeContent = (value) => {
  if (typeof value !== "string") return null;

  const normalized = value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();

  if (!normalized || [...normalized].length > MAX_COMMENT_LENGTH) return null;
  return normalized;
};

const validateContent = (body) => {
  const content = normalizeContent(body);
  if (!content) {
    return {
      error: `Comment must contain 1 to ${MAX_COMMENT_LENGTH} characters.`,
    };
  }
  if (/(?:javascript|data|vbscript)\s*:/i.test(content)) {
    return { error: "Unsafe link schemes are not allowed." };
  }
  if (/(.)\1{11,}/su.test(content) || /\b(\w+)\b(?:\s+\1){5,}/iu.test(content)) {
    return { error: "Comment looks like repetitive spam." };
  }

  const blockedTerms = (process.env.COMMENT_BLOCKED_TERMS || "")
    .split(",")
    .map((term) => term.trim())
    .filter(Boolean);
  if (
    blockedTerms.some((term) =>
      new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(term)}($|[^\\p{L}\\p{N}])`, "iu").test(content)
    )
  ) {
    return { error: "Comment contains a prohibited term." };
  }

  const blockedHosts = new Set([
    ...DEFAULT_BLOCKED_LINK_HOSTS,
    ...(process.env.COMMENT_BLOCKED_LINK_HOSTS || "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  ]);
  const links = content.match(/https?:\/\/[^\s<>"']+/giu) || [];
  if (links.length > 5) {
    return { error: "Too many links in one comment." };
  }
  for (const link of links) {
    try {
      const hostname = new URL(link.replace(/[),.!?]+$/, "")).hostname.toLowerCase();
      if (
        blockedHosts.has(hostname) ||
        [...blockedHosts].some((host) => hostname.endsWith(`.${host}`))
      ) {
        return { error: "This link host is not allowed." };
      }
    } catch {
      return { error: "Comment contains an invalid link." };
    }
  }

  return { content };
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const extractMentions = (content) =>
  [...new Set(content.match(/@[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,29}/gu) || [])];

const rateLimit = async (userId, operation, limit, windowMs) =>
  consumeSecurityRateLimit(`comment:${userId}:${operation}`, limit, windowMs);

export const translateWithGoogle = async (payload, operation = "translate") => {
  const apiKey = process.env[GOOGLE_TRANSLATE_API_KEY_ENV];
  if (!apiKey) {
    throw new Error(
      `Missing required environment variable ${GOOGLE_TRANSLATE_API_KEY_ENV}.`
    );
  }

  const endpoint = operation === "detect" ? "/detect" : "";
  let response;
  try {
    response = await fetch(`${GOOGLE_TRANSLATE_API_URL}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("Unable to reach Google Cloud Translation.");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      `Google Cloud Translation returned invalid JSON (HTTP ${response.status}).`
    );
  }

  const providerError =
    result && typeof result === "object" ? result.error : null;
  if (!response.ok || providerError) {
    const providerMessage =
      typeof providerError?.message === "string"
        ? providerError.message
        : `HTTP ${response.status}`;
    throw new Error(`Google Cloud Translation request failed: ${providerMessage}`);
  }
  if (
    !result ||
    typeof result !== "object" ||
    !result.data ||
    typeof result.data !== "object"
  ) {
    throw new Error("Google Cloud Translation response is missing data.");
  }
  return result.data;
};

export const detectLanguage = async (content) => {
  if (!process.env[GOOGLE_TRANSLATE_API_KEY_ENV]) {
    return { language: "und", status: "not_configured" };
  }
  try {
    const data = await translateWithGoogle({ q: content }, "detect");
    const language = data?.detections?.[0]?.[0]?.language;
    return {
      language: typeof language === "string" ? language : "und",
      status: language ? "detected" : "unavailable",
    };
  } catch (error) {
    console.error("Comment language detection failed:", error.message);
    return { language: "und", status: "unavailable" };
  }
};

const serializeComment = (doc, includeReports = false, viewerId = null) => {
  const result = doc.toObject ? doc.toObject() : doc;
  const author =
    result.userid && typeof result.userid === "object" ? result.userid : null;
  const userId = author?._id || result.userid;
  const likes = result.likes || [];
  const dislikes = result.dislikes || [];
  const { editHistory, moderationLogs, reports, likes: _likes, dislikes: _dislikes, ...publicFields } = result;
  const viewer = viewerId?.toString();
  return {
    ...publicFields,
    userid: userId?.toString?.() || userId,
    likeCount: likes.length,
    dislikeCount: dislikes.length,
    viewerVote: viewer
      ? likes.some((id) => id.toString() === viewer)
        ? "like"
        : dislikes.some((id) => id.toString() === viewer)
          ? "dislike"
          : null
      : null,
    author: {
      username: author?.name || result.usercommented || "User",
      image: author?.image || result.authorImage || "",
      location: author?.location || result.authorLocation || "",
    },
    commentbody: result.deletedAt ? "[deleted]" : result.commentbody,
    ...(includeReports ? { reports, moderationLogs, editHistory } : {}),
  };
};

const findComment = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  return comment.findById(id);
};

const createComment = async (req, res, videoid, parent = null) => {
  if (!mongoose.Types.ObjectId.isValid(videoid)) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  const validation = validateContent(req.body?.commentbody);
  if (validation.error) {
    return res.status(400).json({ message: validation.error });
  }
  if (/(?:https?:\/\/|www\.)/iu.test(validation.content) && validation.content.length < 20) {
    return res.status(422).json({ message: "Comment looks like link spam." });
  }
  if (!(await rateLimit(req.user._id, "write", 5, 60 * 1000))) {
    return res.status(429).json({ message: "Please wait before posting again." });
  }
  const duplicate = await comment.exists({
    userid: req.user._id,
    videoid,
    commentbody: validation.content,
    createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
  });
  if (duplicate) {
    return res.status(409).json({ message: "You already posted this comment recently." });
  }

  if (process.env.TURNSTILE_SECRET_KEY) {
    const token = req.body?.captchaToken;
    if (typeof token !== "string" || !token) {
      return res.status(400).json({ message: "Complete the CAPTCHA challenge." });
    }
    const form = new URLSearchParams({
      secret: process.env.TURNSTILE_SECRET_KEY,
      response: token,
    });
    const captchaResponse = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body: form }
    );
    const captchaResult = await captchaResponse.json();
    if (!captchaResponse.ok || captchaResult.success !== true) {
      return res.status(400).json({ message: "CAPTCHA verification failed." });
    }
  }

  const language = await detectLanguage(validation.content);
  const newComment = await comment.create({
    userid: req.user._id,
    videoid,
    commentbody: validation.content,
    usercommented: req.user.name || req.user.channelname || req.user.email,
    authorImage: req.user.image || "",
    authorLocation: req.user.location || "",
    originalLanguage: language.language,
    parentCommentId: parent?._id || null,
    mentions: extractMentions(validation.content),
  });
  return res.status(201).json({
    comment: true,
    data: serializeComment(newComment, false, req.user._id),
    languageDetectionStatus: language.status,
  });
};

export const postcomment = async (req, res) => {
  try {
    return await createComment(req, res, req.body?.videoid);
  } catch (error) {
    console.error("Unable to post comment:", error);
    return res.status(500).json({ message: "Unable to post comment." });
  }
};

export const getallcomment = async (req, res) => {
  const { videoid } = req.params;
  if (!mongoose.Types.ObjectId.isValid(videoid)) {
    return res.status(400).json({ message: "Invalid video ID." });
  }
  try {
    const comments = await comment
      .find({
        videoid,
        deletedAt: null,
        moderationStatus: { $ne: "hidden" },
      })
      .populate("userid", "name channelname image location");
    const sort = req.query.sort;
    comments.sort((first, second) => {
      if (sort === "oldest") {
        return new Date(first.commentedon) - new Date(second.commentedon);
      }
      if (sort === "mostLiked") {
        return (second.likes?.length || 0) - (first.likes?.length || 0);
      }
      return new Date(second.commentedon) - new Date(first.commentedon);
    });
    return res
      .status(200)
      .json(comments.map((item) => serializeComment(item, false, req.user._id)));
  } catch (error) {
    console.error("Unable to load comments:", error);
    return res.status(500).json({ message: "Unable to load comments." });
  }
};

export const deletecomment = async (req, res) => {
  try {
    const existing = await findComment(req.params.id);
    if (!existing || existing.deletedAt) {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    if (!existing.userid.equals(req.user._id)) {
      return res.status(403).json({ message: "You can only delete your own comments." });
    }
    existing.editHistory.push({
      userid: req.user._id,
      commentbody: existing.commentbody,
      editedAt: new Date(),
    });
    existing.deletedAt = new Date();
    await existing.save();
    return res.status(200).json({ comment: true });
  } catch (error) {
    console.error("Unable to delete comment:", error);
    return res.status(500).json({ message: "Unable to delete comment." });
  }
};

export const editcomment = async (req, res) => {
  try {
    const existing = await findComment(req.params.id);
    if (!existing || existing.deletedAt) {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    if (!existing.userid.equals(req.user._id)) {
      return res.status(403).json({ message: "You can only edit your own comments." });
    }
    const validation = validateContent(req.body?.commentbody);
    if (validation.error) {
      return res.status(400).json({ message: validation.error });
    }
    if (!(await rateLimit(req.user._id, "write", 5, 60 * 1000))) {
      return res.status(429).json({ message: "Please wait before editing again." });
    }
    existing.editHistory.push({
      userid: req.user._id,
      commentbody: existing.commentbody,
      editedAt: new Date(),
    });
    existing.commentbody = validation.content;
    existing.mentions = extractMentions(validation.content);
    existing.editedAt = new Date();
    await existing.save();
    return res.status(200).json(serializeComment(existing, false, req.user._id));
  } catch (error) {
    console.error("Unable to edit comment:", error);
    return res.status(500).json({ message: "Unable to edit comment." });
  }
};

export const replyToComment = async (req, res) => {
  try {
    const parent = await findComment(req.params.id);
    if (!parent || parent.deletedAt || parent.moderationStatus === "hidden") {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    return await createComment(req, res, parent.videoid.toString(), parent);
  } catch (error) {
    console.error("Unable to reply to comment:", error);
    return res.status(500).json({ message: "Unable to reply to comment." });
  }
};

export const voteOnComment = async (req, res) => {
  const { action } = req.body || {};
  if (!["like", "dislike", "none"].includes(action)) {
    return res.status(400).json({ message: "Vote must be like, dislike, or none." });
  }
  if (!(await rateLimit(req.user._id, "vote", 30, 60 * 1000))) {
    return res.status(429).json({ message: "Please wait before voting again." });
  }
  try {
    const existing = await findComment(req.params.id);
    if (!existing || existing.deletedAt || existing.moderationStatus === "hidden") {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    const voterId = req.user._id.toString();
    existing.likes = existing.likes.filter((id) => id.toString() !== voterId);
    existing.dislikes = existing.dislikes.filter((id) => id.toString() !== voterId);
    if (action === "like") existing.likes.push(req.user._id);
    if (action === "dislike") existing.dislikes.push(req.user._id);
    await existing.save();
    return res.status(200).json({
      likes: existing.likes.length,
      dislikes: existing.dislikes.length,
      vote: action,
    });
  } catch (error) {
    console.error("Unable to vote on comment:", error);
    return res.status(500).json({ message: "Unable to save vote." });
  }
};

export const reportComment = async (req, res) => {
  const { reason, details = "" } = req.body || {};
  if (!REPORT_REASONS.has(reason)) {
    return res.status(400).json({ message: "Select a valid report reason." });
  }
  if (typeof details !== "string" || details.length > 500) {
    return res.status(400).json({ message: "Report details must be 500 characters or fewer." });
  }
  if (!(await rateLimit(req.user._id, "report", 10, 60 * 60 * 1000))) {
    return res.status(429).json({ message: "Report limit reached. Try again later." });
  }
  try {
    const existing = await findComment(req.params.id);
    if (!existing || existing.deletedAt) {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    if (existing.userid.equals(req.user._id)) {
      return res.status(400).json({ message: "You cannot report your own comment." });
    }
    if (existing.reports.some((report) => report.reporterId.equals(req.user._id))) {
      return res.status(409).json({ message: "You have already reported this comment." });
    }
    existing.reports.push({
      reporterId: req.user._id,
      reason,
      details: details.normalize("NFC").trim(),
    });
    await existing.save();
    return res.status(201).json({ reported: true });
  } catch (error) {
    console.error("Unable to report comment:", error);
    return res.status(500).json({ message: "Unable to report comment." });
  }
};

export const translateComment = async (req, res) => {
  const target = req.body?.targetLanguage;
  if (
    typeof target !== "string" ||
    !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(target)
  ) {
    return res.status(400).json({ message: "A valid target language is required." });
  }
  if (!process.env[GOOGLE_TRANSLATE_API_KEY_ENV]) {
    return res.status(503).json({
      message: `Translation is not configured. Set ${GOOGLE_TRANSLATE_API_KEY_ENV} in the server environment.`,
    });
  }
  if (!(await rateLimit(req.user._id, "translate", 30, 60 * 60 * 1000))) {
    return res.status(429).json({ message: "Translation limit reached. Try again later." });
  }
  try {
    const existing = await findComment(req.params.id);
    if (!existing || existing.deletedAt || existing.moderationStatus === "hidden") {
      return res.status(404).json({ message: "Comment unavailable." });
    }
    const data = await translateWithGoogle({
      q: existing.commentbody,
      target,
      format: "text",
    });
    const translation = data?.translations?.[0]?.translatedText;
    if (typeof translation !== "string") {
      return res.status(502).json({ message: "Translation provider returned no translation." });
    }
    return res.status(200).json({
      translation,
      sourceLanguage:
        data.translations[0].detectedSourceLanguage ||
        existing.originalLanguage ||
        "und",
      targetLanguage: target,
    });
  } catch (error) {
    console.error("Comment translation failed:", error);
    return res.status(502).json({ message: "Translation provider is unavailable." });
  }
};

const isCommentAdmin = (user) => {
  const admins = (process.env.COMMENT_ADMIN_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(user.email?.toLowerCase());
};

export const getReportedComments = async (req, res) => {
  if (!isCommentAdmin(req.user)) {
    return res.status(403).json({ message: "Administrator access required." });
  }
  try {
    const results = await comment
      .find({
        $or: [
          { "reports.status": "pending" },
          { moderationStatus: "hidden" },
        ],
      })
      .sort({ updatedAt: -1 })
      .populate("userid", "name channelname image location")
      .limit(200);
    return res
      .status(200)
      .json(results.map((result) => serializeComment(result, true, req.user._id)));
  } catch (error) {
    console.error("Unable to load reported comments:", error);
    return res.status(500).json({ message: "Unable to load reports." });
  }
};

export const moderateComment = async (req, res) => {
  if (!isCommentAdmin(req.user)) {
    return res.status(403).json({ message: "Administrator access required." });
  }
  const { action, reason = "" } = req.body || {};
  if (!["hide", "restore", "dismiss-reports"].includes(action)) {
    return res.status(400).json({ message: "Invalid moderation action." });
  }
  if (typeof reason !== "string" || reason.length > 500) {
    return res.status(400).json({ message: "Moderation reason must be 500 characters or fewer." });
  }
  try {
    const existing = await findComment(req.params.id);
    if (!existing) return res.status(404).json({ message: "Comment unavailable." });
    if (action === "hide") existing.moderationStatus = "hidden";
    if (action === "restore") existing.moderationStatus = "active";
    existing.moderationLogs.push({
      moderatorId: req.user._id,
      action,
      reason: reason.normalize("NFC").trim(),
    });
    if (action === "dismiss-reports") {
      existing.reports.forEach((report) => {
        if (report.status === "pending") {
          report.status = "dismissed";
          report.reviewedAt = new Date();
        }
      });
    } else {
      existing.reports.forEach((report) => {
        if (report.status === "pending") {
          report.status = "reviewed";
          report.reviewedAt = new Date();
        }
      });
    }
    await existing.save();
    return res.status(200).json({ moderated: true });
  } catch (error) {
    console.error("Unable to moderate comment:", error);
    return res.status(500).json({ message: "Unable to moderate comment." });
  }
};
