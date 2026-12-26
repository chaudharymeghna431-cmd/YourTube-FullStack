import { FormEvent, useEffect, useState } from "react";
import { useUser } from "@/lib/AuthContext";

const getApiError = (error: any) =>
  error?.response?.data?.message ||
  error?.message ||
  "Security verification failed.";

export default function LoginVerification() {
  const {
    pendingLoginChallenge,
    verifyLoginOtp,
    resendLoginOtp,
    logout,
  } = useUser();
  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [currentTime, setCurrentTime] = useState(Date.now());

  useEffect(() => {
    if (!pendingLoginChallenge) return;
    const timer = window.setInterval(
      () => setCurrentTime(Date.now()),
      1000
    );
    return () => window.clearInterval(timer);
  }, [pendingLoginChallenge]);

  useEffect(() => {
    setCode("");
    setErrorMessage("");
  }, [pendingLoginChallenge?.challengeId]);

  if (!pendingLoginChallenge) return null;

  const resendAt = new Date(
    pendingLoginChallenge.resendAfter
  ).getTime();
  const secondsUntilResend = Math.max(
    0,
    Math.ceil((resendAt - currentTime) / 1000)
  );

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setErrorMessage("Enter the 6-digit code.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage("");
    try {
      await verifyLoginOtp(code);
    } catch (error) {
      setErrorMessage(getApiError(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendCode = async () => {
    setIsResending(true);
    setErrorMessage("");
    try {
      await resendLoginOtp();
    } catch (error) {
      setErrorMessage(getApiError(error));
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-verification-title"
        className="w-full max-w-md rounded-xl bg-background p-6 text-foreground shadow-2xl"
      >
        <h2
          id="login-verification-title"
          className="text-xl font-semibold"
        >
          Verify this sign-in
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Enter the code sent to{" "}
          <strong>{pendingLoginChallenge.email}</strong>. The code expires
          in 10 minutes.
        </p>

        <form onSubmit={submitCode} className="mt-5 space-y-4">
          <label htmlFor="login-otp" className="block text-sm font-medium">
            Email verification code
          </label>
          <input
            id="login-otp"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) =>
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
            }
            className="w-full rounded-md border bg-background px-3 py-2 text-lg tracking-[0.3em]"
            aria-describedby={errorMessage ? "login-otp-error" : undefined}
          />

          {errorMessage && (
            <p
              id="login-otp-error"
              role="alert"
              className="text-sm text-red-600"
            >
              {errorMessage}
            </p>
          )}

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={resendCode}
              disabled={isResending || secondsUntilResend > 0}
              className="text-sm underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isResending
                ? "Sending..."
                : secondsUntilResend > 0
                  ? `Resend in ${secondsUntilResend}s`
                  : "Resend code"}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={logout}
                className="rounded-md border px-3 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || code.length !== 6}
                className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {isSubmitting ? "Verifying..." : "Verify"}
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
