import assert from "node:assert/strict";
import fs from "node:fs";
import { once } from "node:events";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import Download from "../Modals/Download.js";
import Subscription from "../Modals/Subscription.js";
import video from "../Modals/video.js";
import { downloadVideo } from "../controllers/Download.js";
import { streamVideo } from "../controllers/Stream.js";

const videoId = "507f1f77bcf86cd799439011";
const mediaFilePath = "uploads/media-access-test.mp4";
const entitledVideo = {
  _id: videoId,
  filepath: mediaFilePath,
  filename: "media-access-test.mp4",
  requiredPlan: "Bronze",
};

const activeSubscription = (plan) => ({
  _id: "subscription-1",
  plan,
  status: "active",
  expiryDate: null,
});

const createResponse = () => ({
  statusCode: 200,
  headers: {},
  headersSent: false,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
  setHeader(name, value) {
    this.headers[name] = value;
    return this;
  },
  download(filePath, filename, callback) {
    this.downloaded = { filePath, filename };
    this.downloadCompletion = Promise.resolve().then(() => callback(null));
    return this;
  },
});

const withPatchedMethods = async (patches, run) => {
  const restorers = [];

  for (const [target, methods] of patches) {
    for (const [name, replacement] of Object.entries(methods)) {
      const original = Object.getOwnPropertyDescriptor(target, name);
      target[name] = replacement;
      restorers.push(() => {
        if (original) {
          Object.defineProperty(target, name, original);
        } else {
          delete target[name];
        }
      });
    }
  }

  try {
    await run();
  } finally {
    for (const restore of restorers.reverse()) {
      restore();
    }
  }
};

const mockMediaFile = {
  existsSync: () => true,
  statSync: () => ({
    isFile: () => true,
    size: 15,
  }),
  createReadStream: () => Readable.from([Buffer.from("protected-media")]),
};

test("stream and download controllers reject requests without an authenticated user", async () => {
  const streamResponse = createResponse();
  await streamVideo({ params: { videoId } }, streamResponse);

  const downloadResponse = createResponse();
  await downloadVideo(
    { params: { videoId }, query: {} },
    downloadResponse
  );

  assert.equal(streamResponse.statusCode, 401);
  assert.equal(downloadResponse.statusCode, 401);
});

test("users below a video's required plan cannot stream or download it", async () => {
  await withPatchedMethods(
    [
      [fs, mockMediaFile],
      [video, { findById: async () => entitledVideo }],
      [Subscription, { findOne: async () => activeSubscription("Free") }],
    ],
    async () => {
      const request = {
        params: { videoId },
        query: {},
        user: { _id: "user-1" },
        headers: {},
        socket: { remoteAddress: "127.0.0.1" },
      };

      const streamResponse = createResponse();
      await streamVideo(request, streamResponse);

      const downloadResponse = createResponse();
      await downloadVideo(request, downloadResponse);

      assert.equal(streamResponse.statusCode, 403);
      assert.equal(downloadResponse.statusCode, 403);
      assert.equal(downloadResponse.downloaded, undefined);
    }
  );
});

test("an entitled user can stream and download a protected video", async () => {
  const downloadRecord = { _id: "download-1" };

  await withPatchedMethods(
    [
      [fs, mockMediaFile],
      [video, { findById: async () => entitledVideo }],
      [
        Subscription,
        {
          findOne: async () => activeSubscription("Bronze"),
          findOneAndUpdate: async () => activeSubscription("Bronze"),
          updateOne: async () => ({ modifiedCount: 1 }),
        },
      ],
      [
        Download,
        {
          findOne: async () => null,
          exists: async () => null,
          create: async () => downloadRecord,
          updateOne: async () => ({ modifiedCount: 1 }),
        },
      ],
    ],
    async () => {
      const request = {
        params: { videoId },
        query: {},
        user: { _id: "user-1" },
        headers: {},
        socket: { remoteAddress: "127.0.0.1" },
      };

      const streamResponse = new PassThrough();
      streamResponse.headers = {};
      streamResponse.setHeader = function (name, value) {
        this.headers[name] = value;
        return this;
      };
      streamResponse.status = function (statusCode) {
        this.statusCode = statusCode;
        return this;
      };
      const chunks = [];
      streamResponse.on("data", (chunk) => chunks.push(chunk));
      const streamFinished = once(streamResponse, "finish");

      await streamVideo(request, streamResponse);
      await streamFinished;

      const downloadResponse = createResponse();
      await downloadVideo(request, downloadResponse);
      await downloadResponse.downloadCompletion;

      assert.equal(Buffer.concat(chunks).toString(), "protected-media");
      assert.equal(downloadResponse.downloaded.filename, entitledVideo.filename);
      assert.match(downloadResponse.downloaded.filePath, /media-access-test\.mp4$/);
    }
  );
});
