import mongoose from "mongoose";

const commentSchema = new mongoose.Schema(
  {
    userid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
    },
    videoid: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: true,
    },
    commentbody: { type: String, required: true, maxlength: 2000 },
    usercommented: { type: String },
    authorImage: { type: String },
    authorLocation: { type: String },
    commentedon: { type: Date, default: Date.now },
    originalLanguage: { type: String, default: "und" },
    parentCommentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "comment",
      default: null,
    },
    mentions: [{ type: String }],
    likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "user" }],
    dislikes: [{ type: mongoose.Schema.Types.ObjectId, ref: "user" }],
    editHistory: [
      {
        userid: { type: mongoose.Schema.Types.ObjectId, ref: "user" },
        commentbody: { type: String, maxlength: 2000 },
        editedAt: { type: Date, default: Date.now },
      },
    ],
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    moderationStatus: {
      type: String,
      enum: ["active", "hidden"],
      default: "active",
    },
    reports: [
      {
        reporterId: { type: mongoose.Schema.Types.ObjectId, ref: "user" },
        reason: {
          type: String,
          enum: [
            "spam",
            "harassment",
            "hate",
            "misinformation",
            "sexual",
            "violence",
            "other",
          ],
        },
        details: { type: String, maxlength: 500 },
        status: {
          type: String,
          enum: ["pending", "reviewed", "dismissed"],
          default: "pending",
        },
        createdAt: { type: Date, default: Date.now },
        reviewedAt: { type: Date, default: null },
      },
    ],
    moderationLogs: [
      {
        moderatorId: { type: mongoose.Schema.Types.ObjectId, ref: "user" },
        action: { type: String, required: true },
        reason: { type: String, maxlength: 500 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

export default mongoose.model("comment", commentSchema);
