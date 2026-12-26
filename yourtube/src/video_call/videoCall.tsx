"use client";

import Peer from "simple-peer";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type Participant = { id: string; name: string; stream?: MediaStream; handRaised?: boolean; micOn?: boolean; cameraOn?: boolean; speaking?: boolean; quality?: string; };
type ChatMessage = { id: string; sender: string; name: string; text: string; time: string; fileName?: string; fileData?: string };
type SignalData = { from: string; signal: Peer.SignalData };
type VideoCallProps = { initialMeetingId?: string };
const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";
const MEETING_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function VideoCall({ initialMeetingId = "" }: VideoCallProps) {
  const [name, setName] = useState("");
  const [meetingId, setMeetingId] = useState("");
  const [joinId, setJoinId] = useState(initialMeetingId);
  const [myId, setMyId] = useState("");
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [status, setStatus] = useState("Not connected");
  const [connected, setConnected] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [joinRequests, setJoinRequests] = useState<
  { requestId: string; name: string }[]
>([]);
  const [meetingLocked, setMeetingLocked] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [canChat, setCanChat] = useState(true);
  const [canShare, setCanShare] = useState(true);
  const [audioOnly, setAudioOnly] = useState(false);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const peersRef = useRef<Map<string, Peer.Instance>>(new Map());
  const roomRef = useRef("");
  const createdMeetingIdRef = useRef("");
  const hostRef = useRef(false);
  const nameRef = useRef("");
  const joinedAtRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const screenSharingRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => { nameRef.current = name; }, [name]);
  useEffect(() => {
    if (!connected || joinedAtRef.current === null) return;
    const timer = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - (joinedAtRef.current || Date.now())) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [connected]);
  useEffect(() => {
    const saved = sessionStorage.getItem("video-call-session");
    if (saved) {
      try {
        const session = JSON.parse(saved);
        if (!initialMeetingId) setJoinId(session.roomId || "");
        setName(session.name || "");
      } catch {}
    }
    if (initialMeetingId) setJoinId(initialMeetingId);
  }, [initialMeetingId]);
  const formatTime = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map(v => String(v).padStart(2, "0")).join(":");
  const updateParticipant = useCallback((id: string, updates: Partial<Participant>) => setParticipants(prev => {
    const old = prev.find(p => p.id === id);
    return old ? prev.map(p => p.id === id ? { ...p, ...updates } : p) : [...prev, { id, name: id.slice(0, 8), ...updates }];
  }), []);
  const removeParticipant = useCallback((id: string) => {
    const p = peersRef.current.get(id); if (p) { p.destroy(); peersRef.current.delete(id); }
    setParticipants(prev => prev.filter(x => x.id !== id));
  }, []);

  const createPeer = useCallback((remoteId: string, initiator: boolean) => {
    const existing = peersRef.current.get(remoteId); if (existing && !existing.destroyed) return existing;
    const stream = localStreamRef.current;
    if (!stream) { setStatus("Start microphone/camera (or audio-only) before joining."); return null; }
    const peer = new Peer({ initiator, trickle: true, stream, config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] } });
    peersRef.current.set(remoteId, peer);
    peer.on("signal", signal => socketRef.current?.emit("signal", { target: remoteId, signal }));
    peer.on("stream", remoteStream => updateParticipant(remoteId, { stream: remoteStream }));
    peer.on("connect", () => setStatus("Connected to participant."));
    peer.on("data", raw => { try { const data = JSON.parse(raw.toString()); if (data.type === "chat") setMessages(prev => [...prev, data.message]); } catch {} });
    peer.on("error", e => { console.error("Peer error", e); setStatus("Connection issue; trying to reconnect may help."); });
    peer.on("close", () => { peersRef.current.delete(remoteId); setParticipants(prev => prev.filter(p => p.id !== remoteId)); });
    updateParticipant(remoteId, {}); return peer;
  }, [updateParticipant]);

  const connectSocket = () => {
    if (socketRef.current) { if (socketRef.current.connected) { setStatus("Already connected to server."); return; } socketRef.current.connect(); return; }
    const socket = io(BACKEND_URL, { reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000 }); socketRef.current = socket;
    socket.on("connect", () => { setMyId(socket.id || ""); setStatus("Connected to server."); if (roomRef.current) socket.emit("join-room", { meetingId: roomRef.current, name: nameRef.current, createRoom: roomRef.current === createdMeetingIdRef.current }); });
    socket.on("connect_error", e => { console.error(e); setStatus("Server connection failed. Check backend URL/server."); });
    socket.on("host-status", (value: boolean) => { setIsHost(value); hostRef.current = value; });
    socket.on("join-request", (request: { requestId: string; name: string }) => {
  setJoinRequests((prev) => {
    if (prev.some((r) => r.requestId === request.requestId)) return prev;
    return [...prev, request];
  });
});

socket.on("join-pending", () => {
  setStatus("Join request sent. Please wait for the host to approve.");
});

socket.on("join-rejected", () => {
  setStatus("Your request to join was rejected by the host.");
  roomRef.current = "";
  setConnected(false);
});
    socket.on("meeting-error", (message: string) => { setStatus(message); roomRef.current = ""; joinedAtRef.current = null; setConnected(false); });
    socket.on("room-joined", ({ meetingId: room }: { meetingId: string }) => { roomRef.current = room; createdMeetingIdRef.current = ""; setMeetingId(room); setJoinId(room); joinedAtRef.current = Date.now(); setConnected(true); setJoinRequests([]); setStatus("Joined meeting."); sessionStorage.setItem("video-call-session", JSON.stringify({ roomId: room, name: nameRef.current })); });
    socket.on("user-joined", ({ id, name: participantName }: { id: string; name: string }) => { if (id === socket.id) return; updateParticipant(id, { name: participantName || id.slice(0, 8) }); createPeer(id, true); });
    socket.on(
  "participant-list",
  (
    users: Array<{
      id: string;
      name: string;
      micOn?: boolean;
      cameraOn?: boolean;
      handRaised?: boolean;
    }>
  ) => {
    const remoteUsers = users.filter((u) => u.id !== socket.id);
    const remoteIds = new Set(remoteUsers.map((u) => u.id));

    // Close peer connections for users no longer in this room.
    for (const [peerId, peer] of peersRef.current.entries()) {
      if (!remoteIds.has(peerId)) {
        peer.destroy();
        peersRef.current.delete(peerId);
      }
    }

    setParticipants((prev) =>
      prev
        .filter((p) => remoteIds.has(p.id))
        .map((p) => {
          const user = remoteUsers.find((u) => u.id === p.id)!;
          return {
            ...p,
            name: user.name,
            micOn: user.micOn,
            cameraOn: user.cameraOn,
            handRaised: user.handRaised,
          };
        })
        .concat(
          remoteUsers
            .filter((u) => !prev.some((p) => p.id === u.id))
            .map((u) => ({
              id: u.id,
              name: u.name,
              micOn: u.micOn,
              cameraOn: u.cameraOn,
              handRaised: u.handRaised,
            }))
        )
    );

  
  }
);
    socket.on("signal", ({ from, signal }: SignalData) => { let peer = peersRef.current.get(from); if (!peer || peer.destroyed) peer = createPeer(from, false) || undefined; if (peer && !peer.destroyed) { try { peer.signal(signal); } catch (e) { console.error(e); } } });
    socket.on("user-left", (id: string) => removeParticipant(id));
    socket.on("chat-message", (message: ChatMessage) => setMessages(prev => prev.some(m => m.id === message.id) ? prev : [...prev, message]));
    socket.on("participant-state", ({ userId, ...state }) => updateParticipant(userId, state));
    socket.on(
  "hand-raised",
  ({ userId, raised }: { userId: string; raised: boolean }) => {
    updateParticipant(userId, { handRaised: raised });
  }
);
    socket.on("meeting-locked", (locked: boolean) => setMeetingLocked(locked));
    socket.on("participant-muted", ({ userId }) => { if (userId === socket.id) { localStreamRef.current?.getAudioTracks().forEach(t => t.enabled = false); setMicOn(false); } });
    socket.on("participant-removed", ({ userId }) => { if (userId === socket.id) leaveMeeting(); });
    socket.on("meeting-ended", () => { leaveMeeting(); setStatus("Host ended the meeting."); });
    socket.on("permissions-updated", ({ canChat: c, canShare: s }) => { if (typeof c === "boolean") setCanChat(c); if (typeof s === "boolean") setCanShare(s); });
  };

  const startCamera = async (audioOnlyMode = false) => {
    try {
      if (localStreamRef.current) return;
      setAudioOnly(audioOnlyMode);
      const stream = await navigator.mediaDevices.getUserMedia({ video: audioOnlyMode ? false : { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      localStreamRef.current = stream; cameraTrackRef.current = stream.getVideoTracks()[0] || null;
      setCameraOn(!!cameraTrackRef.current); setMicOn(!!stream.getAudioTracks().length);
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      setStatus(audioOnlyMode ? "Microphone ready (audio-only)." : "Camera and microphone ready.");
    } catch (e) { console.error(e); setStatus("Permission/device error. Allow camera/mic, or try Audio-only mode."); }
  };
  const createMeeting = () => {
    if (connected || roomRef.current) {
      setStatus("Leave the current meeting before creating another.");
      return;
    }
    const id = crypto.randomUUID();
    createdMeetingIdRef.current = id;
    setMeetingId(id);
    setJoinId(id);
    setStatus("Meeting ID created. Connect, enable media, then join.");
  };
  const copyMeetingLink = async () => { if (!meetingId || !connected || !isHost) { setStatus("Join the meeting as host before sharing an invite link."); return; } const url = `${location.origin}/meet/${encodeURIComponent(meetingId)}`; try { await navigator.clipboard.writeText(url); setStatus("Meeting link copied."); } catch { setStatus(`Share this meeting ID: ${meetingId}`); } };
  const joinMeeting = () => {
    const id = joinId.trim(); if (!name.trim()) { setStatus("Enter your display name first."); return; }
    if (!id) { setStatus("Enter or create a meeting ID."); return; }
    if (!MEETING_ID_PATTERN.test(id)) { setStatus("Enter a valid meeting ID."); return; }
    if (!socketRef.current?.connected) { setStatus("Connect to server first."); return; }
    if (!localStreamRef.current) { setStatus("Start camera/mic or choose Audio-only first."); return; }
    if (roomRef.current) { setStatus("Leave your current meeting first."); return; }
    socketRef.current.emit("join-room", { meetingId: id, name: name.trim(), createRoom: id === createdMeetingIdRef.current }); setStatus("Requesting to join meeting...");
  };
  const broadcastState = (updates: { micOn?: boolean; cameraOn?: boolean; handRaised?: boolean }) => socketRef.current?.emit("participant-state", { meetingId: roomRef.current, ...updates });
  const toggleMic = () => { const next = !micOn; localStreamRef.current?.getAudioTracks().forEach(t => t.enabled = next); setMicOn(next); broadcastState({ micOn: next }); };
  const toggleCamera = () => { const next = !cameraOn; localStreamRef.current?.getVideoTracks().forEach(t => t.enabled = next); setCameraOn(next); broadcastState({ cameraOn: next }); };
  const stopScreenShare = () => { const screen = screenTrackRef.current; const camera = cameraTrackRef.current; const stream = localStreamRef.current; if (screen && camera && stream) peersRef.current.forEach(p => { if (!p.destroyed) p.replaceTrack(screen, camera, stream); }); screenStreamRef.current?.getTracks().forEach(t => t.stop()); screenStreamRef.current = null; screenTrackRef.current = null; screenSharingRef.current = false; setScreenSharing(false); if (localVideoRef.current && stream) localVideoRef.current.srcObject = stream; };
  const toggleScreenShare = async () => {
    if (!canShare) { setStatus("Host has disabled screen sharing."); return; }
    if (screenSharingRef.current) { stopScreenShare(); return; }
    const stream = localStreamRef.current; if (!stream) { setStatus("Start media before sharing screen."); return; }
    try { const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); const track = display.getVideoTracks()[0]; if (!track) return; const camera = cameraTrackRef.current; if (camera) peersRef.current.forEach(p => { if (!p.destroyed) p.replaceTrack(camera, track, stream); }); screenStreamRef.current = display; screenTrackRef.current = track; screenSharingRef.current = true; setScreenSharing(true); if (localVideoRef.current) localVideoRef.current.srcObject = display; track.onended = stopScreenShare; } catch (e) { console.error(e); setStatus("Screen sharing cancelled or unavailable."); }
  };
  const toggleHand = () => { const next = !handRaised; setHandRaised(next); broadcastState({ handRaised: next }); socketRef.current?.emit("raise-hand", { meetingId: roomRef.current, raised: next }); };
  const sendMessage = (event: React.FormEvent) => { event.preventDefault(); const text = chatInput.trim(); if (!text || !connected) return; if (!canChat) { setStatus("Host has disabled chat."); return; } const message: ChatMessage = { id: crypto.randomUUID(), sender: myId, name: name || "Guest", text, time: new Date().toLocaleTimeString() }; setMessages(prev => [...prev, message]); socketRef.current?.emit("chat-message", { meetingId: roomRef.current, message }); setChatInput(""); };
  const sendFile = async (file?: File) => { if (!file || !connected || !canChat) return; if (file.size > 1024 * 1024) { setStatus("For this prototype, chat files must be 1 MB or smaller."); return; } const reader = new FileReader(); reader.onload = () => { const message: ChatMessage = { id: crypto.randomUUID(), sender: myId, name: name || "Guest", text: `Shared file: ${file.name}`, time: new Date().toLocaleTimeString(), fileName: file.name, fileData: String(reader.result) }; setMessages(prev => [...prev, message]); socketRef.current?.emit("chat-message", { meetingId: roomRef.current, message }); }; reader.readAsDataURL(file); };
  const muteParticipant = (userId: string) => { if (hostRef.current) socketRef.current?.emit("mute-participant", { meetingId: roomRef.current, userId }); };
  const removeUser = (userId: string) => { if (hostRef.current && confirm("Remove this participant?")) socketRef.current?.emit("remove-participant", { meetingId: roomRef.current, userId }); };
  const toggleMeetingLock = () => { if (hostRef.current) socketRef.current?.emit("lock-meeting", { meetingId: roomRef.current, locked: !meetingLocked }); };
  const updatePermissions = (userId: string, c: boolean, s: boolean) => { if (hostRef.current) socketRef.current?.emit("set-permissions", { meetingId: roomRef.current, userId, canChat: c, canShare: s }); };
  const endMeeting = () => { if (hostRef.current && confirm("End the meeting for everyone?")) socketRef.current?.emit("end-meeting", { meetingId: roomRef.current }); };
  const startRecording = () => { const stream = localStreamRef.current; if (!stream) { setStatus("Start media before recording."); return; } try { const recorder = new MediaRecorder(stream); recordingChunksRef.current = []; recorder.ondataavailable = e => { if (e.data.size) recordingChunksRef.current.push(e.data); }; recorder.onstop = () => { const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "video/webm" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `meeting-${meetingId || "recording"}.webm`; a.click(); URL.revokeObjectURL(url); }; recorder.start(); mediaRecorderRef.current = recorder; setRecording(true); } catch (e) { console.error(e); setStatus("Recording is not supported in this browser."); } };
  const stopRecording = () => { mediaRecorderRef.current?.stop(); mediaRecorderRef.current = null; setRecording(false); };
  const leaveMeeting = () => { peersRef.current.forEach(p => p.destroy()); peersRef.current.clear(); if (roomRef.current) socketRef.current?.emit("leave-room", roomRef.current); roomRef.current = ""; joinedAtRef.current = null; sessionStorage.removeItem("video-call-session"); setConnected(false); setParticipants([]); setMessages([]); setJoinRequests([]); setElapsedSeconds(0); setHandRaised(false); setMeetingLocked(false); setIsHost(false); hostRef.current = false; setStatus("You left the meeting."); if (screenSharingRef.current) stopScreenShare(); };
  const stopMedia = () => { leaveMeeting(); if (recording) stopRecording(); screenStreamRef.current?.getTracks().forEach(t => t.stop()); localStreamRef.current?.getTracks().forEach(t => t.stop()); localStreamRef.current = null; screenStreamRef.current = null; cameraTrackRef.current = null; screenTrackRef.current = null; if (localVideoRef.current) localVideoRef.current.srcObject = null; setCameraOn(false); setMicOn(false); setScreenSharing(false); };
  const switchCamera = async () => { if (screenSharingRef.current) { setStatus("Stop screen sharing before switching camera."); return; } const stream = localStreamRef.current; const old = cameraTrackRef.current; if (!stream || !old) { setStatus("Camera is not active."); return; } try { const facing = old.getSettings().facingMode === "environment" ? "user" : "environment"; const nextStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false }); const next = nextStream.getVideoTracks()[0]; if (!next) return; peersRef.current.forEach(p => { if (!p.destroyed) p.replaceTrack(old, next, stream); }); stream.removeTrack(old); old.stop(); stream.addTrack(next); cameraTrackRef.current = next; if (localVideoRef.current) localVideoRef.current.srcObject = stream; } catch (e) { console.error(e); setStatus("Camera switching is not supported on this device."); } };
  const checkQuality = async (id: string) => { const p = peersRef.current.get(id) as (Peer.Instance & { _pc?: RTCPeerConnection }) | undefined; if (!p?._pc) return "Unknown"; try { const stats = await p._pc.getStats(); let rtt = 0; stats.forEach(s => { if (s.type === "candidate-pair" && s.state === "succeeded" && s.currentRoundTripTime) rtt = s.currentRoundTripTime * 1000; }); return rtt && rtt < 150 ? "Good" : rtt ? "Fair" : "Unknown"; } catch { return "Unknown"; } };
  useEffect(() => { const timer = window.setInterval(() => { peersRef.current.forEach(async (_p, id) => updateParticipant(id, { quality: await checkQuality(id) })); }, 8000); return () => window.clearInterval(timer); }, [updateParticipant]);
  useEffect(() => () => { peersRef.current.forEach(p => p.destroy()); socketRef.current?.disconnect(); localStreamRef.current?.getTracks().forEach(t => t.stop()); screenStreamRef.current?.getTracks().forEach(t => t.stop()); audioContextRef.current?.close(); }, []);

  return <main className="vc-shell" style={{ maxWidth: 1200, margin: "24px auto", padding: 20, color: "#182230", fontFamily: "Arial,sans-serif" }}>
    <style jsx global>{`
      .vc-shell { box-sizing: border-box; width: calc(100% - 24px); }
      .vc-shell *, .vc-shell *::before, .vc-shell *::after { box-sizing: border-box; }
      .vc-shell h1 { font-size: clamp(1.6rem, 3vw, 2.2rem); font-weight: 750; letter-spacing: -0.035em; margin: 0 0 8px; color: #101828; }
      .vc-shell h2 { font-size: 1.1rem; font-weight: 700; margin: 0 0 14px; color: #101828; }
      .vc-shell h3 { font-size: 1rem; font-weight: 650; margin: 0 0 10px; }
      .vc-shell p { line-height: 1.5; }
      .vc-shell button {
        appearance: none;
        border: 1px solid #2563eb;
        border-radius: 9px;
        background: #2563eb;
        color: #ffffff;
        padding: 10px 14px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color .15s, border-color .15s, transform .15s;
      }
      .vc-shell button:hover:not(:disabled) { background: #1d4ed8; border-color: #1d4ed8; }
      .vc-shell button:active:not(:disabled) { transform: translateY(1px); }
      .vc-shell button:disabled { background: #e5e7eb; border-color: #d1d5db; color: #6b7280; cursor: not-allowed; opacity: 1; }
      .vc-shell input:not([type="file"]) { background: #fff; color: #101828; min-height: 42px; width: auto; max-width: 100%; }
      .vc-shell input::placeholder { color: #98a2b3; }
      .vc-shell input[type="file"] { max-width: 100%; font-size: 13px; }
      .vc-shell section { box-shadow: 0 2px 8px rgba(16,24,40,.035); }
      .vc-shell video { display: block; }
      .vc-shell ul { padding-left: 20px; }
      .vc-shell li { margin: 6px 0; }
      @media (max-width: 640px) {
        .vc-shell { width: 100%; margin: 10px auto !important; padding: 12px !important; }
        .vc-shell input:not([type="file"]) { width: 100%; flex: 1 1 100%; }
        .vc-shell button { flex: 1 1 auto; }
      }
    `}</style>
    <h1>Real-time Video Meeting</h1><p role="status">{status}</p><p>{connected ? `Duration: ${formatTime(elapsedSeconds)}${isHost ? " · Host" : ""}` : "Not in a meeting"}</p>
    <section style={panel}><h2>Meeting setup</h2><div style={row}><input style={input} value={name} onChange={e => setName(e.target.value)} placeholder="Your display name" aria-label="Display name"/><button onClick={createMeeting} disabled={connected}>Create meeting</button><input style={input} value={joinId} onChange={e => setJoinId(e.target.value)} placeholder="Meeting ID" aria-label="Meeting ID"/><button onClick={copyMeetingLink} disabled={!meetingId || !connected || !isHost}>Copy meeting link</button><button onClick={connectSocket}>Connect to server</button></div><p>Meeting ID: <b>{meetingId || "Not created"}</b></p><div style={row}><button onClick={() => startCamera(false)} disabled={!!localStreamRef.current}>Enable camera + mic</button><button onClick={() => startCamera(true)} disabled={!!localStreamRef.current}>Audio-only mode</button><button onClick={joinMeeting} disabled={connected || meetingLocked}>Join meeting</button></div></section>
    {isHost && joinRequests.length > 0 && (
  <section style={panel}>
    <h2>Join Requests ({joinRequests.length})</h2>

    {joinRequests.map((request) => (
      <div key={request.requestId} style={row}>
        <span>
          <b>{request.name}</b> wants to join the meeting.
        </span>

        <button
          onClick={() => {
            socketRef.current?.emit("approve-join", {
              meetingId: roomRef.current,
              requestId: request.requestId,
              approved: true,
            });

            setJoinRequests((prev) =>
              prev.filter((r) => r.requestId !== request.requestId)
            );
          }}
        >
          Approve
        </button>

        <button
          onClick={() => {
            socketRef.current?.emit("approve-join", {
              meetingId: roomRef.current,
              requestId: request.requestId,
              approved: false,
            });

            setJoinRequests((prev) =>
              prev.filter((r) => r.requestId !== request.requestId)
            );
          }}
        >
          Reject
        </button>
      </div>
    ))}
  </section>
)}
    <section style={tiles}><article style={tile}><h3>{name || "You"} (You)</h3><video ref={localVideoRef} autoPlay playsInline muted style={video}/><p>Camera: {cameraOn ? "On" : "Off"} · Mic: {micOn ? "On" : "Off"}</p></article>{participants.map(p => <article key={p.id} style={tile}><h3>{p.name}{p.handRaised ? " ✋" : ""}</h3><video autoPlay playsInline ref={el => { if (el && p.stream && el.srcObject !== p.stream) el.srcObject = p.stream; }} style={video}/><p>Mic: {p.micOn === false ? "Off" : "On/unknown"} · Camera: {p.cameraOn === false ? "Off" : "On/unknown"} · Speaking: {p.speaking ? "Yes" : "—"}</p><p>Connection quality: {p.quality || "Checking…"}</p>{isHost && <div style={row}><button onClick={() => muteParticipant(p.id)}>Mute</button><button onClick={() => removeUser(p.id)}>Remove</button><button onClick={() => updatePermissions(p.id, true, true)}>Allow chat/share</button><button onClick={() => updatePermissions(p.id, false, false)}>Disable chat/share</button></div>}</article>)}</section>
    <section style={panel}><h2>Controls</h2><div style={row}><button onClick={toggleMic} disabled={!localStreamRef.current}>{micOn ? "Mute mic" : "Unmute mic"}</button><button onClick={toggleCamera} disabled={!localStreamRef.current || audioOnly}>{cameraOn ? "Turn camera off" : "Turn camera on"}</button><button onClick={switchCamera}>Switch front/rear camera</button><button onClick={toggleScreenShare} disabled={!connected}>{screenSharing ? "Stop sharing" : "Share screen"}</button><button onClick={toggleHand} disabled={!connected}>{handRaised ? "Lower hand" : "Raise hand"}</button><button onClick={toggleMeetingLock} disabled={!connected || !isHost}>{meetingLocked ? "Unlock meeting" : "Lock meeting"}</button><button onClick={leaveMeeting} disabled={!connected}>Leave</button><button onClick={stopMedia}>Stop media</button>{isHost && <button onClick={endMeeting} disabled={!connected}>End for everyone</button>}{!recording ? <button onClick={startRecording}>Record locally</button> : <button onClick={stopRecording}>Stop & save recording</button>}</div></section>
    <section style={panel}><h2>Participants ({participants.length + (connected ? 1 : 0)})</h2><ul>{connected && <li>{name || "You"} {isHost ? "(Host)" : ""}</li>}{participants.map(p => <li key={p.id}>{p.name} {p.handRaised ? "— Hand raised" : ""}</li>)}</ul></section>
    <section style={panel}><h2>Chat</h2><div style={{ border: "1px solid #d0d5dd", borderRadius: 8, padding: 12, maxHeight: 260, overflowY: "auto" }}>{messages.map(m => <p key={m.id}><b>{m.name || m.sender}</b> ({m.time}): {m.text} {m.fileData && <a href={m.fileData} download={m.fileName || "shared-file"}>Download {m.fileName}</a>}</p>)}</div><form onSubmit={sendMessage} style={row}><input style={{ ...input, flex: 1 }} value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Message… emojis supported 🙂"/><button disabled={!connected || !canChat}>Send</button><label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>Attach file<input type="file" onChange={e => { void sendFile(e.target.files?.[0]); e.currentTarget.value = ""; }} disabled={!connected || !canChat}/></label></form></section>
  </main>;
}
const panel: React.CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 12, padding: 16, marginTop: 16, background: "#fff" };
const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", margin: "8px 0" };
const input: React.CSSProperties = { padding: "10px 12px", border: "1px solid #98a2b3", borderRadius: 8, minWidth: 180 };
const tiles: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 14, marginTop: 16 };
const tile: React.CSSProperties = { border: "1px solid #d0d5dd", borderRadius: 12, padding: 12, minWidth: 0, overflowWrap: "anywhere" };
const video: React.CSSProperties = { width: "100%", aspectRatio: "16/9", objectFit: "cover", background: "#101828", borderRadius: 8 };
