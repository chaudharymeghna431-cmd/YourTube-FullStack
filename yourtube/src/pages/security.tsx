import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import { toast } from "sonner";

const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleString() : "Unknown";

const locationLabel = (record: any) =>
  [record.city, record.country].filter(Boolean).join(", ") ||
  "Location unavailable";

const errorMessage = (error: any) =>
  error?.response?.data?.message || "Security information request failed.";

export default function SecurityPage() {
  const router = useRouter();
  const { user, authLoading, logoutLocally } = useUser();
  const [sessions, setSessions] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");

  const loadSecurityData = async () => {
    try {
      const response = await axiosInstance.get("/user/security");
      setSessions(response.data.sessions || []);
      setDevices(response.data.devices || []);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    loadSecurityData();
  }, [authLoading, user?._id]);

  const revokeOtherSessions = async () => {
    setBusy("sessions");
    try {
      const response = await axiosInstance.post(
        "/user/security/sessions/revoke-others"
      );
      toast.success(`${response.data.revokedCount} other session(s) revoked.`);
      await loadSecurityData();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  const revokeDevice = async (deviceId: string, isCurrent: boolean) => {
    setBusy(deviceId);
    try {
      await axiosInstance.delete(`/user/security/devices/${deviceId}`);
      toast.success("Trusted device revoked.");
      if (isCurrent) {
        await logoutLocally();
        await router.push("/");
        return;
      }
      await loadSecurityData();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  if (authLoading || loading) {
    return <main className="w-full p-6">Loading security information...</main>;
  }

  if (!user) {
    return (
      <main className="w-full p-6">
        Sign in and verify this device to manage account security.
      </main>
    );
  }

  return (
    <main className="w-full space-y-8 p-6 text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Security</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review sign-ins, sessions, and trusted devices.
          </p>
        </div>
        <button
          type="button"
          onClick={revokeOtherSessions}
          disabled={busy !== ""}
          className="rounded-md bg-red-600 px-4 py-2 font-medium text-white disabled:opacity-50"
        >
          {busy === "sessions" ? "Revoking..." : "Sign out other sessions"}
        </button>
      </header>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Login and session history</h2>
        {sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No login history is available.
          </p>
        ) : (
          <div className="space-y-3">
            {sessions.map((session) => (
              <article
                key={session._id}
                className="rounded-lg border bg-background p-4"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>
                    {session.browser} {session.browserVersion} ·{" "}
                    {session.operatingSystem} · {session.device}
                  </strong>
                  <span className="text-sm">
                    {session.isCurrent
                      ? "Current session"
                      : session.isActive
                        ? "Active"
                        : session.revokedAt
                          ? "Revoked"
                          : "Expired"}
                  </span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Signed in: {formatDate(session.loginAt)} · Last active:{" "}
                  {formatDate(session.lastSeenAt)}
                </p>
                <p className="text-sm text-muted-foreground">
                  IP: {session.ipAddress || "Unavailable"} ·{" "}
                  {locationLabel(session)}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Trusted devices</h2>
        {devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No trusted devices are registered.
          </p>
        ) : (
          <div className="space-y-3">
            {devices.map((device) => (
              <article
                key={device._id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-4"
              >
                <div>
                  <strong>
                    {device.browser} {device.browserVersion} ·{" "}
                    {device.operatingSystem} · {device.device}
                  </strong>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Last seen: {formatDate(device.lastSeenAt)} · IP:{" "}
                    {device.ipAddress || "Unavailable"} ·{" "}
                    {locationLabel(device)}
                  </p>
                  {device.revokedAt && (
                    <p className="text-sm text-red-600">
                      Revoked {formatDate(device.revokedAt)}
                    </p>
                  )}
                  {device.isCurrent && (
                    <p className="text-sm text-muted-foreground">
                      This device
                    </p>
                  )}
                </div>
                {device.isTrusted && (
                  <button
                    type="button"
                    onClick={() =>
                      revokeDevice(device._id, device.isCurrent)
                    }
                    disabled={busy !== ""}
                    className="rounded-md border border-red-500 px-3 py-2 text-sm text-red-600 disabled:opacity-50"
                  >
                    {busy === device._id
                      ? "Revoking..."
                      : "Revoke device"}
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
