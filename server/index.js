import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import dotenv from "dotenv";
import bodyParser from "body-parser";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";

import Payment from "./Modals/Payment.js";
import PaymentNotification from "./Modals/PaymentNotification.js";
import Subscription from "./Modals/Subscription.js";
import userroutes from "./routes/auth.js";
import videoroutes from "./routes/video.js";
import likeroutes from "./routes/like.js";
import watchlaterroutes from "./routes/watchlater.js";
import historyrroutes from "./routes/history.js";
import commentroutes from "./routes/comment.js";
import downloadRoutes from "./routes/Download.js";
import { cleanupStaleDownloadReservations } from "./controllers/Download.js";
import subscriptionRoutes from "./routes/Subscription.js";
import streamRoutes from "./routes/Stream.js";
import paymentRoutes from "./routes/Payment.js";
import { startSubscriptionExpiryScheduler } from "./services/subscriptionLifecycle.js";
dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)) });
const app = express();
const httpServer = http.createServer(app);
const allowedOrigins = (
  process.env.CLIENT_ORIGINS || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (process.env.TRUST_PROXY_HOPS) {
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS);
  if (Number.isInteger(trustProxyHops) && trustProxyHops >= 0) {
    app.set("trust proxy", trustProxyHops);
  }
}

const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
  maxHttpBufferSize: 2e6,
});

// ========================================
// MEETING STATE
// ========================================

const roomHosts = new Map();
const roomLocks = new Map();
const socketRooms = new Map();
const roomParticipants = new Map();
const roomNames = new Map();
const roomStates = new Map();
const roomPermissions = new Map();
const pendingRequests = new Map();

// Room settings
const MAX_PARTICIPANTS = 10;
const MAX_CHAT_LENGTH = 2000;
const MAX_FILE_MESSAGE_LENGTH = 1_500_000;
const MEETING_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ========================================
// ROOM HELPERS
// ========================================

function getRoomUsers(roomId) {
  const participants = roomParticipants.get(roomId) || new Set();
  const names = roomNames.get(roomId) || new Map();
  const states = roomStates.get(roomId) || new Map();

  return [...participants].map((id) => ({
    id,
    name: names.get(id) || `Participant ${id.slice(0, 5)}`,
    ...(states.get(id) || {
      micOn: false,
      cameraOn: false,
      handRaised: false,
    }),
  }));
}

function broadcastParticipantList(roomId) {
  if (!roomParticipants.has(roomId)) return;

  io.to(roomId).emit("participant-list", getRoomUsers(roomId));
}

function getRoomSettings(roomId) {
  if (!roomPermissions.has(roomId)) {
    roomPermissions.set(roomId, {
      requireApproval: true,
      canChat: true,
      canShare: true,
    });
  }

  return roomPermissions.get(roomId);
}

function isHost(socket, roomId) {
  return roomHosts.get(roomId) === socket.id;
}

function isParticipant(socket, roomId) {
  return (
    socketRooms.get(socket.id) === roomId &&
    roomParticipants.get(roomId)?.has(socket.id)
  );
}

function cleanupRoom(roomId) {
  roomHosts.delete(roomId);
  roomLocks.delete(roomId);
  roomParticipants.delete(roomId);
  roomNames.delete(roomId);
  roomStates.delete(roomId);
  roomPermissions.delete(roomId);
  pendingRequests.delete(roomId);
}

function leaveRoom(socket, roomId) {
  if (!roomId) return;

  const participants = roomParticipants.get(roomId);

  if (!participants?.has(socket.id)) return;

  participants.delete(socket.id);

  roomNames.get(roomId)?.delete(socket.id);
  roomStates.get(roomId)?.delete(socket.id);
  socketRooms.delete(socket.id);

  socket.leave(roomId);

  socket.emit("room-left", {
    meetingId: roomId,
  });

  socket.to(roomId).emit("user-left", socket.id);

  // If the host leaves, transfer host privileges.
  if (roomHosts.get(roomId) === socket.id) {
    const nextHost = participants.values().next().value;

    if (nextHost) {
      roomHosts.set(roomId, nextHost);

      io.to(nextHost).emit("host-status", true);

      io.to(roomId).emit("host-changed", {
        hostId: nextHost,
      });
    }
  }

  // Remove pending admission requests from disconnected sockets.
  const pending = pendingRequests.get(roomId);

  if (pending) {
    pending.delete(socket.id);
  }

  if (participants.size === 0) {
    cleanupRoom(roomId);
  } else {
    broadcastParticipantList(roomId);
  }

  console.log(`User ${socket.id} left room ${roomId}`);
}

// ========================================
// SOCKET CONNECTION
// ========================================

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // ======================================
  // JOIN MEETING
  // ======================================

  socket.on("join-room", (data = {}) => {
    const meetingId =
      typeof data === "string" ? data : data?.meetingId;

    const participantName =
      typeof data === "object" && typeof data?.name === "string"
        ? data.name.trim().slice(0, 80)
        : "";

    if (typeof meetingId !== "string" || !meetingId.trim()) {
      socket.emit("meeting-error", "Invalid meeting ID.");
      return;
    }

    const roomId = meetingId.trim();
    if (!MEETING_ID_PATTERN.test(roomId)) {
      socket.emit("meeting-error", "Invalid meeting ID.");
      return;
    }

    if (socketRooms.has(socket.id)) {
      socket.emit("meeting-error", "Leave your current meeting first.");
      return;
    }

    const isNewRoom = !roomParticipants.has(roomId);
    if (isNewRoom && data?.createRoom !== true) {
      socket.emit("meeting-error", "This meeting does not exist or has ended.");
      return;
    }

    // Do not allow a locked meeting to accept new participants.
    if (roomLocks.get(roomId)) {
      socket.emit("meeting-error", "This meeting is locked.");
      return;
    }

    // Create room state when the first user joins.
    if (isNewRoom) {
      roomParticipants.set(roomId, new Set());
      roomNames.set(roomId, new Map());
      roomStates.set(roomId, new Map());
      pendingRequests.set(roomId, new Map());

      roomPermissions.set(roomId, {
        requireApproval: data?.requireApproval !== false,
        canChat: true,
        canShare: true,
      });
    }

    const participants = roomParticipants.get(roomId);

    if (participants.size >= MAX_PARTICIPANTS) {
      socket.emit("meeting-error", "Meeting participant limit reached.");
      return;
    }

    const settings = getRoomSettings(roomId);

    // Request host approval when required.
    if (participants.size > 0 && settings.requireApproval) {
      const pending = pendingRequests.get(roomId);

      if (pending.has(socket.id)) {
        socket.emit("meeting-error", "Join request is already pending.");
        return;
      }

      pending.set(socket.id, {
        name: participantName || `Participant ${socket.id.slice(0, 5)}`,
      });

      const hostId = roomHosts.get(roomId);

      io.to(hostId).emit("join-request", {
        requestId: socket.id,
        name:
          participantName || `Participant ${socket.id.slice(0, 5)}`,
        meetingId: roomId,
      });

      socket.emit("join-pending", {
        meetingId: roomId,
        message: "Waiting for host approval.",
      });

      console.log(
        `Join request from ${socket.id} for room ${roomId}`
      );

      return;
    }

    addParticipant(socket, roomId, participantName);
  });

  // ======================================
  // ADD APPROVED PARTICIPANT
  // ======================================

  function addParticipant(socket, roomId, participantName) {
    const participants = roomParticipants.get(roomId);

    if (!participants) {
      socket.emit("meeting-error", "Meeting no longer exists.");
      return;
    }

    if (participants.size >= MAX_PARTICIPANTS) {
      socket.emit("meeting-error", "Meeting participant limit reached.");
      return;
    }

    const existingUsers = getRoomUsers(roomId);

    socket.join(roomId);

    participants.add(socket.id);
    socketRooms.set(socket.id, roomId);

    roomNames.get(roomId).set(
      socket.id,
      participantName || `Participant ${socket.id.slice(0, 5)}`
    );

    roomStates.get(roomId).set(socket.id, {
      micOn: false,
      cameraOn: false,
      handRaised: false,
    });

    const firstParticipant = !roomHosts.has(roomId);

    if (firstParticipant) {
      roomHosts.set(roomId, socket.id);
    }

    socket.emit("host-status", firstParticipant);

    // Confirm successful admission.
    socket.emit("room-joined", {
      meetingId: roomId,
      host: firstParticipant,
    });

    // Send existing participants to the new participant.
    socket.emit("participant-list", existingUsers);

    // Notify existing participants about the new user.
    socket.to(roomId).emit("user-joined", {
      id: socket.id,
      name: roomNames.get(roomId).get(socket.id),
    });

    broadcastParticipantList(roomId);

    console.log(
      `User ${socket.id} (${roomNames.get(roomId).get(socket.id)}) joined room ${roomId}`
    );
  }

  // ======================================
  // HOST APPROVES OR REJECTS JOIN REQUEST
  // ======================================

  socket.on(
    "approve-join",
    ({ meetingId, requestId, approved } = {}) => {
      const roomId = meetingId;

      if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
        socket.emit("meeting-error", "Only the host can approve users.");
        return;
      }

      const pending = pendingRequests.get(roomId);
      const request = pending?.get(requestId);

      if (!request) {
        socket.emit("meeting-error", "Join request no longer exists.");
        return;
      }

      const requestedSocket = io.sockets.sockets.get(requestId);

      pending.delete(requestId);

      if (!approved) {
        requestedSocket?.emit("join-rejected", {
          meetingId: roomId,
          message: "The host declined your join request.",
        });

        return;
      }

      if (!requestedSocket?.connected) return;

      addParticipant(requestedSocket, roomId, request.name);
    }
  );

  // ======================================
  // HOST UPDATES MEETING SETTINGS
  // ======================================

  socket.on(
    "update-meeting-settings",
    ({ meetingId, requireApproval } = {}) => {
      const roomId = meetingId;

      if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
        socket.emit("meeting-error", "Only the host can update settings.");
        return;
      }

      if (typeof requireApproval === "boolean") {
        getRoomSettings(roomId).requireApproval = requireApproval;
      }

      io.to(roomId).emit("meeting-settings-updated", {
        requireApproval: getRoomSettings(roomId).requireApproval,
      });
    }
  );

  // ======================================
  // WEBRTC SIGNALING
  // ======================================

  socket.on("signal", ({ target, signal } = {}) => {
    const roomId = socketRooms.get(socket.id);

    if (!roomId || !target || !signal) return;

    if (!roomParticipants.get(roomId)?.has(target)) return;

    io.to(target).emit("signal", {
      from: socket.id,
      signal,
    });
  });

  // ======================================
  // CAMERA AND MICROPHONE STATE
  // ======================================

  socket.on("participant-state", ({ meetingId, ...updates } = {}) => {
    const roomId = socketRooms.get(socket.id);

    if (!roomId || roomId !== meetingId) return;

    const states = roomStates.get(roomId);
    const previous = states?.get(socket.id) || {};

    const safeUpdates = {};

    if (typeof updates.micOn === "boolean") {
      safeUpdates.micOn = updates.micOn;
    }

    if (typeof updates.cameraOn === "boolean") {
      safeUpdates.cameraOn = updates.cameraOn;
    }

    if (typeof updates.handRaised === "boolean") {
      safeUpdates.handRaised = updates.handRaised;
    }

    states?.set(socket.id, {
      ...previous,
      ...safeUpdates,
    });

    socket.to(roomId).emit("participant-state", {
      userId: socket.id,
      ...safeUpdates,
    });

    broadcastParticipantList(roomId);
  });

  // ======================================
  // RAISE / LOWER HAND
  // ======================================

  socket.on("raise-hand", ({ meetingId, raised } = {}) => {
    const roomId = socketRooms.get(socket.id);

    if (!roomId || roomId !== meetingId) return;

    const states = roomStates.get(roomId);
    const current = states?.get(socket.id) || {};

    states?.set(socket.id, {
      ...current,
      handRaised: Boolean(raised),
    });

    socket.to(roomId).emit("hand-raised", {
      userId: socket.id,
      raised: Boolean(raised),
    });

    broadcastParticipantList(roomId);
  });

  // ======================================
  // CHAT AND FILE MESSAGES
  // ======================================

  socket.on("chat-message", ({ meetingId, message } = {}) => {
    const roomId = socketRooms.get(socket.id);

    if (!roomId || roomId !== meetingId || !message) return;

    const settings = getRoomSettings(roomId);

    if (!settings.canChat) {
      socket.emit("meeting-error", "The host has disabled chat.");
      return;
    }

    if (typeof message.text !== "string" || !message.text.trim()) {
      return;
    }

    if (message.text.length > MAX_CHAT_LENGTH) {
      socket.emit("meeting-error", "Message is too long.");
      return;
    }

    if (
      message.fileData &&
      (
        typeof message.fileData !== "string" ||
        message.fileData.length > MAX_FILE_MESSAGE_LENGTH
      )
    ) {
      socket.emit("meeting-error", "File is too large.");
      return;
    }

    const safeMessage = {
      id: String(message.id || ""),
      sender: socket.id,
      name:
        roomNames.get(roomId)?.get(socket.id) ||
        `Participant ${socket.id.slice(0, 5)}`,
      text: message.text.trim(),
      time: new Date().toLocaleTimeString(),
      ...(typeof message.fileName === "string"
        ? { fileName: message.fileName.slice(0, 255) }
        : {}),
      ...(typeof message.fileData === "string"
        ? { fileData: message.fileData }
        : {}),
    };

    socket.to(roomId).emit("chat-message", safeMessage);
  });

  // ======================================
  // HOST ENABLES / DISABLES CHAT AND SHARING
  // ======================================

  socket.on(
    "set-permissions",
    ({ meetingId, userId, canChat, canShare } = {}) => {
      const roomId = meetingId;

      if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
        socket.emit("meeting-error", "Only the host can change permissions.");
        return;
      }

      if (!roomParticipants.get(roomId)?.has(userId)) return;

      const current = getRoomSettings(roomId);

      const updated = {
        canChat:
          typeof canChat === "boolean" ? canChat : current.canChat,
        canShare:
          typeof canShare === "boolean" ? canShare : current.canShare,
        requireApproval: current.requireApproval,
      };

      roomPermissions.set(roomId, updated);

      io.to(userId).emit("permissions-updated", {
        canChat: updated.canChat,
        canShare: updated.canShare,
      });
    }
  );

  // ======================================
  // SCREEN-SHARING PERMISSION CHECK
  // ======================================

  socket.on("request-screen-share", ({ meetingId } = {}) => {
    const roomId = socketRooms.get(socket.id);

    if (!roomId || roomId !== meetingId) return;

    const settings = getRoomSettings(roomId);

    if (!settings.canShare) {
      socket.emit("screen-share-denied", {
        message: "The host has disabled screen sharing.",
      });

      return;
    }

    socket.emit("screen-share-allowed", {
      meetingId: roomId,
    });
  });

  // ======================================
  // LOCK / UNLOCK MEETING
  // ======================================

  socket.on("lock-meeting", ({ meetingId, locked } = {}) => {
    const roomId = meetingId;

    if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
      socket.emit("meeting-error", "Only the host can lock the meeting.");
      return;
    }

    roomLocks.set(roomId, Boolean(locked));

    io.to(roomId).emit("meeting-locked", Boolean(locked));
  });

  // ======================================
  // HOST MUTES PARTICIPANT
  // ======================================

  socket.on("mute-participant", ({ meetingId, userId } = {}) => {
    const roomId = meetingId;

    if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
      socket.emit("meeting-error", "Only the host can mute participants.");
      return;
    }

    if (!roomParticipants.get(roomId)?.has(userId)) return;

    io.to(userId).emit("participant-muted", {
      userId,
    });
  });

  // ======================================
  // HOST REMOVES PARTICIPANT
  // ======================================

  socket.on("remove-participant", ({ meetingId, userId } = {}) => {
    const roomId = meetingId;

    if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
      socket.emit("meeting-error", "Only the host can remove participants.");
      return;
    }

    if (userId === socket.id) return;

    if (!roomParticipants.get(roomId)?.has(userId)) return;

    const targetSocket = io.sockets.sockets.get(userId);

    if (targetSocket) {
      targetSocket.emit("participant-removed", {
        userId,
        meetingId: roomId,
      });

      leaveRoom(targetSocket, roomId);
    }
  });

  // ======================================
  // END MEETING FOR EVERYONE
  // ======================================

  socket.on("end-meeting", ({ meetingId } = {}) => {
    const roomId = meetingId;

    if (!isParticipant(socket, roomId) || !isHost(socket, roomId)) {
      socket.emit("meeting-error", "Only the host can end the meeting.");
      return;
    }

    const participants = [
      ...(roomParticipants.get(roomId) || new Set()),
    ];

    io.to(roomId).emit("meeting-ended", {
      meetingId: roomId,
      message: "The host ended the meeting.",
    });

    for (const participantId of participants) {
      const participantSocket =
        io.sockets.sockets.get(participantId);

      if (participantSocket) {
        participantSocket.leave(roomId);
        socketRooms.delete(participantId);
      }
    }

    cleanupRoom(roomId);

    console.log(`Meeting ${roomId} ended by host ${socket.id}`);
  });

  // ======================================
  // LEAVE MEETING
  // ======================================

  socket.on("leave-room", (meetingId) => {
    const roomId = socketRooms.get(socket.id);

    if (roomId && roomId === meetingId) {
      leaveRoom(socket, roomId);
    }
  });

  // ======================================
  // DISCONNECT
  // ======================================

  socket.on("disconnect", () => {
    const roomId = socketRooms.get(socket.id);

    if (roomId) {
      leaveRoom(socket, roomId);
    }

    // Remove this socket from any pending admission requests.
    for (const [pendingRoomId, pending] of pendingRequests.entries()) {
      pending.delete(socket.id);

      if (
        pending.size === 0 &&
        !roomParticipants.has(pendingRoomId)
      ) {
        pendingRequests.delete(pendingRoomId);
      }
    }

    console.log("User disconnected:", socket.id);
  });
});

// ========================================
// EXISTING EXPRESS ROUTES
// ========================================

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Origin is not allowed by CORS"));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "30mb" }));
app.use(express.urlencoded({ limit: "30mb", extended: true }));

app.use("/uploads", express.static(path.join("uploads")));

app.get("/", (req, res) => {
  res.send("YouTube backend is working");
});

app.use(bodyParser.json());

app.use("/user", userroutes);
app.use("/video", videoroutes);
app.use("/like", likeroutes);
app.use("/watch", watchlaterroutes);
app.use("/history", historyrroutes);
app.use("/comment", commentroutes);
app.use("/download", downloadRoutes);
app.use("/subscription", subscriptionRoutes);
app.use("/stream", streamRoutes);
app.use("/payment", paymentRoutes);
// ========================================
// SERVER AND DATABASE
// ========================================

const PORT = process.env.PORT || 5000;
const DBURL = process.env.DB_URL;

const ensureLocalReplicaSet = (connectionString) => {
  const localMongoUri =
    /^mongodb:\/\/(?:[^@/]+@)?127\.0\.0\.1:27017(?=,|\/|\?|$)/i;
  if (!localMongoUri.test(connectionString)) return connectionString;

  const hashIndex = connectionString.indexOf("#");
  const fragment = hashIndex === -1 ? "" : connectionString.slice(hashIndex);
  const withoutFragment =
    hashIndex === -1 ? connectionString : connectionString.slice(0, hashIndex);
  const queryIndex = withoutFragment.indexOf("?");
  const base = queryIndex === -1
    ? withoutFragment
    : withoutFragment.slice(0, queryIndex);
  const query = queryIndex === -1
    ? ""
    : withoutFragment.slice(queryIndex + 1);
  const options = query ? query.split("&").filter(Boolean) : [];
  const replicaSetOptions = options.filter((option) => {
    const rawKey = option.split("=", 1)[0].replace(/\+/g, " ");
    try {
      return decodeURIComponent(rawKey).toLowerCase() === "replicaset";
    } catch {
      return rawKey.toLowerCase() === "replicaset";
    }
  });
  let existingReplicaSet = "";
  if (replicaSetOptions.length === 1) {
    try {
      existingReplicaSet = decodeURIComponent(
        (replicaSetOptions[0].split("=")[1] || "").replace(/\+/g, " ")
      );
    } catch {
      existingReplicaSet = "";
    }
  }
  if (existingReplicaSet === "rs0") {
    return connectionString;
  }

  const preservedOptions = options.filter((option) => !replicaSetOptions.includes(option));
  return `${base}?${[...preservedOptions, "replicaSet=rs0"].join("&")}${fragment}`;
};

async function startServer() {
  try {
    if (!DBURL) {
      throw new Error(
        "DB_URL is missing. Please check the server/.env file."
      );
    }

    await mongoose.connect(ensureLocalReplicaSet(DBURL));
    console.log("MongoDB connected successfully");

    await Payment.createIndexes();
    console.log("Payment indexes ensured successfully");

    await PaymentNotification.createIndexes();
    console.log("Payment notification indexes ensured successfully");

    await Subscription.createIndexes();
    console.log("Subscription indexes ensured successfully");

    cleanupStaleDownloadReservations().catch((error) => {
      console.error("Initial stale download cleanup failed:", error);
    });
    startSubscriptionExpiryScheduler();

    const cleanupInterval = setInterval(() => {
      cleanupStaleDownloadReservations().catch((error) => {
        console.error("Periodic stale download cleanup failed:", error);
      });
    }, 5 * 60 * 1000);
    cleanupInterval.unref?.();

    httpServer.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error(
      "Backend startup failed:",
      error.code || error.name || "UNKNOWN"
    );
  }
}

startServer();