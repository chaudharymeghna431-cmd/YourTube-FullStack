import { useEffect, useRef, useState } from "react";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";
import Script from "next/script";

type BillingCycle = "monthly" | "quarterly" | "yearly";

type PaymentProof = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type CheckoutAttempt = {
  idempotencyKey: string;
  plan: string;
  billingCycle: BillingCycle;
};

type SubscriptionHistoryRecord = {
  _id: string;
  plan: string;
  startDate?: string | null;
  expiryDate?: string | null;
  status?: string | null;
  billingCycle?: BillingCycle | null;
  cancelAtPeriodEnd?: boolean;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
};

type SubscriptionHistoryPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

type RazorpaySuccess = PaymentProof;

type RazorpayFailure = {
  error?: {
    code?: string;
    description?: string;
  };
};

type RazorpayCheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name?: string; email?: string };
  theme: { color: string };
  handler: (response: RazorpaySuccess) => void;
  modal: { ondismiss: () => void };
};

declare global {
  interface Window {
    Razorpay?: new (
      options: RazorpayCheckoutOptions
    ) => {
      open: () => void;
      on: (event: "payment.failed", handler: (response: RazorpayFailure) => void) => void;
    };
  }
}

const billingCycleMonths: Record<BillingCycle, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const billingCycleLabels: Record<BillingCycle, string> = {
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
};

const plans = [
  {
    name: "Free",
    price: 0,
    daily: 1,
    monthly: 30,
    features: [
      "Limited video access",
      "Standard streaming quality",
      "Limited downloads",
      "Basic features",
    ],
  },
  {
    name: "Bronze",
    price: 99,
    daily: 3,
    monthly: 60,
    features: [
      "More video access",
      "HD streaming",
      "Offline downloads",
      "Ad-supported experience",
    ],
  },
  {
    name: "Silver",
    price: 199,
    daily: 5,
    monthly: 120,
    features: [
      "Premium video access",
      "Full HD streaming",
      "Offline downloads",
      "Priority content",
      "Ad-free experience",
    ],
  },
  {
    name: "Gold",
    price: 299,
    daily: 10,
    monthly: 300,
    features: [
      "Unlimited video access",
      "High-quality streaming",
      "Offline downloads",
      "Exclusive premium courses",
      "Priority content",
      "Ad-free experience",
    ],
  },
];

const formatDate = (date: string | null | undefined) => {
  if (date === null) return "Not applicable";
  if (!date) return "Not available";

  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) return "Not available";

  return parsedDate.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

const getSubscriptionHistoryStatus = (
  subscription: SubscriptionHistoryRecord
) => {
  if (subscription.status === "cancelled") {
    return {
      label: "Cancelled",
      className: "bg-gray-100 text-gray-700",
    };
  }

  if (
    subscription.status === "expired" ||
    (subscription.expiryDate &&
      new Date(subscription.expiryDate).getTime() <= Date.now())
  ) {
    return {
      label: "Expired",
      className: "bg-gray-100 text-gray-700",
    };
  }

  if (subscription.cancelAtPeriodEnd) {
    return {
      label: "Scheduled for Cancellation",
      className: "bg-yellow-100 text-yellow-800",
    };
  }

  if (subscription.status === "scheduled") {
    return {
      label: "Scheduled Downgrade",
      className: "bg-blue-100 text-blue-800",
    };
  }

  if (subscription.status === "active") {
    return {
      label: "Active",
      className: "bg-green-100 text-green-700",
    };
  }

  return {
    label: "Unknown",
    className: "bg-gray-100 text-gray-700",
  };
};

const getQuotaUsage = (
  usedValue: unknown,
  remainingValue: unknown,
  totalValue: unknown
) => {
  const asNonNegativeCount = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, value)
      : null;
  const used = asNonNegativeCount(usedValue) ?? 0;
  const total = asNonNegativeCount(totalValue) ?? 0;
  const remaining =
    asNonNegativeCount(remainingValue) ?? Math.max(0, total - used);

  return {
    used,
    remaining,
    total,
    percentage:
      total > 0
        ? Math.min(100, Math.max(0, (used / total) * 100))
        : 0,
  };
};

const verificationPollIntervalMs = 2000;
const verificationPollRequestTimeoutMs = 5000;
const maxVerificationPollAttempts = 15;
const checkoutAttemptStoragePrefix = "yourtube.checkout-attempt";

const isCheckoutAttempt = (value: unknown): value is CheckoutAttempt => {
  if (!value || typeof value !== "object") return false;
  const attempt = value as Partial<CheckoutAttempt>;
  return (
    typeof attempt.idempotencyKey === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      attempt.idempotencyKey
    ) &&
    ["Bronze", "Silver", "Gold"].includes(attempt.plan || "") &&
    (attempt.billingCycle === "monthly" ||
      attempt.billingCycle === "quarterly" ||
      attempt.billingCycle === "yearly")
  );
};

export default function Subscriptions() {
  const { user, authLoading } = useUser();

  const [billingCycle, setBillingCycle] =
    useState<BillingCycle>("monthly");
  const [subscription, setSubscription] = useState<any>(null);
  const [quota, setQuota] = useState<any>(null);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [subscriptionHistory, setSubscriptionHistory] = useState<
    SubscriptionHistoryRecord[]
  >([]);
  const [subscriptionHistoryPagination, setSubscriptionHistoryPagination] =
    useState<SubscriptionHistoryPagination | null>(null);
  const [subscriptionHistoryPage, setSubscriptionHistoryPage] = useState(1);
  const [subscriptionHistoryRefresh, setSubscriptionHistoryRefresh] =
    useState(0);
  const [subscriptionHistoryLoading, setSubscriptionHistoryLoading] =
    useState(true);
  const [subscriptionHistoryError, setSubscriptionHistoryError] = useState("");
  const [cancelLoading, setCancelLoading] = useState(false);
  const [creatingOrderPlan, setCreatingOrderPlan] =
    useState<string | null>(null);
  const [orderMessage, setOrderMessage] = useState<{
    type: "error" | "success" | "info";
    message: string;
  } | null>(null);
  const [paymentProof, setPaymentProof] = useState<PaymentProof | null>(null);
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false);
  const [checkoutReady, setCheckoutReady] = useState(false);
  const [checkoutAttempt, setCheckoutAttempt] =
    useState<CheckoutAttempt | null>(null);
  const [checkoutAttemptReady, setCheckoutAttemptReady] = useState(false);
  const orderRequestInFlight = useRef(false);
  const verificationRequestInFlight = useRef(false);
  const verificationPolling = useRef(false);
  const verificationPollGeneration = useRef(0);
  const verificationPollTimer = useRef<number | null>(null);
  const verificationPollResolver = useRef<(() => void) | null>(null);
  const componentMounted = useRef(false);
  const checkoutAttemptRef = useRef<CheckoutAttempt | null>(null);
  const checkoutStorageAvailable = useRef(true);
  const checkoutHandled = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const dailyUsage = getQuotaUsage(
    quota?.dailyUsed,
    quota?.dailyRemaining,
    quota?.dailyLimit
  );
  const monthlyUsage = getQuotaUsage(
    quota?.monthlyUsed,
    quota?.monthlyRemaining,
    quota?.monthlyLimit
  );

  useEffect(() => {
    componentMounted.current = true;

    return () => {
      componentMounted.current = false;
      verificationPollGeneration.current += 1;
      verificationPolling.current = false;
      verificationRequestInFlight.current = false;
      if (verificationPollTimer.current !== null) {
        window.clearTimeout(verificationPollTimer.current);
        verificationPollTimer.current = null;
      }
      verificationPollResolver.current?.();
      verificationPollResolver.current = null;
    };
  }, []);

  const getCheckoutAttemptStorageKey = () =>
    user?._id
      ? `${checkoutAttemptStoragePrefix}:${user._id}`
      : null;

  const persistCheckoutAttempt = (attempt: CheckoutAttempt) => {
    const storageKey = getCheckoutAttemptStorageKey();
    if (!storageKey || !checkoutStorageAvailable.current) return false;

    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      checkoutAttemptRef.current = attempt;
      setCheckoutAttempt(attempt);
      return true;
    } catch (storageError) {
      checkoutStorageAvailable.current = false;
      console.error("Unable to persist checkout request:", storageError);
      setOrderMessage({
        type: "error",
        message:
          "This browser cannot safely save the checkout request. Enable session storage and try again.",
      });
      return false;
    }
  };

  const clearCheckoutAttempt = (expectedKey?: string) => {
    const currentAttempt = checkoutAttemptRef.current;
    if (expectedKey && currentAttempt?.idempotencyKey !== expectedKey) {
      return false;
    }

    const storageKey = getCheckoutAttemptStorageKey();
    if (!storageKey) return false;
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch (storageError) {
      checkoutStorageAvailable.current = false;
      console.error("Unable to clear completed checkout request:", storageError);
      return false;
    }

    checkoutAttemptRef.current = null;
    setCheckoutAttempt(null);
    return true;
  };

  useEffect(() => {
    if (authLoading) {
      setCheckoutAttemptReady(false);
      return;
    }

    checkoutStorageAvailable.current = true;
    checkoutAttemptRef.current = null;
    setCheckoutAttempt(null);
    setCheckoutAttemptReady(false);

    if (!user?._id) {
      setCheckoutAttemptReady(true);
      return;
    }

    try {
      const storageKey = getCheckoutAttemptStorageKey();
      const storedAttempt = storageKey
        ? window.sessionStorage.getItem(storageKey)
        : null;
      if (storedAttempt) {
        const parsedAttempt: unknown = JSON.parse(storedAttempt);
        if (!isCheckoutAttempt(parsedAttempt)) {
          throw new Error("Saved checkout request is invalid.");
        }
        checkoutAttemptRef.current = parsedAttempt;
        setCheckoutAttempt(parsedAttempt);
        setBillingCycle(parsedAttempt.billingCycle);
        setOrderMessage({
          type: "info",
          message:
            "A previous checkout is unresolved. Resume the same plan to avoid creating a duplicate order.",
        });
      }
    } catch (storageError) {
      checkoutStorageAvailable.current = false;
      console.error("Unable to restore checkout request:", storageError);
      setOrderMessage({
        type: "error",
        message:
          "A saved checkout request could not be read. Do not start another checkout until it is resolved.",
      });
    } finally {
      setCheckoutAttemptReady(true);
    }
  }, [authLoading, user?._id]);

  useEffect(() => {
    const fetchSubscription = async () => {
      if (!user?._id) {
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError("");

        const response = await axiosInstance.get(
          "/subscription/details"
        );

        setSubscription(response.data.subscription);
        setQuota(response.data.quota);
      } catch (err: any) {
        console.error("Subscription error:", err);
        setError(
          err.response?.data?.message ||
            "Unable to load subscription details."
        );
      } finally {
        setLoading(false);
      }
    };

    fetchSubscription();
  }, [user?._id]);

  useEffect(() => {
  const fetchPaymentHistory = async () => {
    if (!user?._id) return;

    try {
      const response = await axiosInstance.get("/payment/history");

      setPaymentHistory(response.data.payments || []);
    } catch (error) {
      console.error("Payment history error:", error);
    }
  };

  fetchPaymentHistory();
}, [user?._id]);

useEffect(() => {
  let cancelled = false;

  const fetchSubscriptionHistory = async () => {
    if (!user?._id) {
      setSubscriptionHistoryLoading(false);
      return;
    }

    setSubscriptionHistoryLoading(true);
    setSubscriptionHistoryError("");

    try {
      const response = await axiosInstance.get("/subscription/history", {
        params: { page: subscriptionHistoryPage, limit: 10 },
      });
      if (cancelled) return;

      if (!Array.isArray(response.data?.subscriptions)) {
        throw new Error("Subscription history response is invalid.");
      }

      setSubscriptionHistory(response.data.subscriptions);
      setSubscriptionHistoryPagination(response.data.pagination || null);
    } catch (historyError: any) {
      if (cancelled) return;
      console.error("Subscription history error:", historyError);
      setSubscriptionHistoryError(
        historyError.response?.data?.message ||
          "Unable to load subscription history."
      );
    } finally {
      if (!cancelled) setSubscriptionHistoryLoading(false);
    }
  };

  void fetchSubscriptionHistory();
  return () => {
    cancelled = true;
  };
}, [user?._id, subscriptionHistoryPage, subscriptionHistoryRefresh]);

const refreshBillingInfo = async () => {
  try {
    const [subscriptionResponse, historyResponse] = await Promise.all([
      axiosInstance.get("/subscription/details"),
      axiosInstance.get("/payment/history"),
    ]);
    if (!componentMounted.current) return;
    setSubscription(subscriptionResponse.data.subscription);
    setQuota(subscriptionResponse.data.quota);
    setPaymentHistory(historyResponse.data.payments || []);
    setSubscriptionHistoryRefresh((refresh) => refresh + 1);
  } catch {
    if (!componentMounted.current) return;
    setError(
      "Payment was verified, but billing details could not refresh. Reload this page to confirm your plan."
    );
    console.error("Unable to refresh billing information.");
  }
};

const applyTerminalCheckoutStatus = async (
  attempt: CheckoutAttempt,
  payment: any
) => {
  if (payment.clientRequestId !== attempt.idempotencyKey) return false;

  if (payment.paymentStatus === "success" && payment.isVerified) {
    setPaymentProof(null);
    const cleared = clearCheckoutAttempt(attempt.idempotencyKey);
    setOrderMessage({
      type: "success",
      message: cleared
        ? "Payment verified. Your subscription details are being refreshed."
        : "Payment verified. Your subscription details are being refreshed, but the saved checkout request could not be cleared.",
    });
    await refreshBillingInfo();
    return true;
  }

  if (
    payment.paymentStatus === "failed" ||
    payment.paymentStatus === "cancelled"
  ) {
    setPaymentProof(null);
    const cleared = clearCheckoutAttempt(attempt.idempotencyKey);
    const failed = payment.paymentStatus === "failed";
    setOrderMessage({
      type: failed ? "error" : "info",
      message: `${failed ? "Payment failed." : "Checkout was cancelled."} ${
        cleared
          ? "No subscription was activated."
          : "The result is final, but the saved checkout request could not be cleared."
      }`,
    });
    return true;
  }

  return false;
};

const refreshStoredCheckoutStatus = async (attempt: CheckoutAttempt) => {
  try {
    const response = await axiosInstance.get("/payment/history");
    if (!componentMounted.current) return false;

    const payments = response.data?.payments;
    if (!Array.isArray(payments)) {
      throw new Error("Payment history response is invalid.");
    }
    setPaymentHistory(payments);
    const payment = payments.find(
      (entry: any) => entry.clientRequestId === attempt.idempotencyKey
    );
    return payment
      ? await applyTerminalCheckoutStatus(attempt, payment)
      : false;
  } catch (statusError) {
    if (componentMounted.current) {
      console.error("Unable to reconcile saved checkout request:", statusError);
    }
    return false;
  }
};

useEffect(() => {
  if (authLoading || !user?._id) return;
  const attempt = checkoutAttemptRef.current;
  if (attempt) void refreshStoredCheckoutStatus(attempt);
}, [authLoading, user?._id]);

const pollVerificationStatus = async (proof: PaymentProof) => {
  if (verificationPolling.current || !componentMounted.current) return;

  verificationPolling.current = true;
  const generation = ++verificationPollGeneration.current;
  try {
    for (let attempt = 0; attempt < maxVerificationPollAttempts; attempt += 1) {
      await new Promise<void>((resolve) => {
        verificationPollResolver.current = resolve;
        verificationPollTimer.current = window.setTimeout(() => {
          verificationPollTimer.current = null;
          verificationPollResolver.current = null;
          resolve();
        }, verificationPollIntervalMs);
      });

      if (
        !componentMounted.current ||
        generation !== verificationPollGeneration.current
      ) {
        return;
      }

      try {
        const response = await axiosInstance.get("/payment/history", {
          timeout: verificationPollRequestTimeoutMs,
        });
        if (
          !componentMounted.current ||
          generation !== verificationPollGeneration.current
        ) {
          return;
        }

        const payments = response.data?.payments;
        if (!Array.isArray(payments)) {
          throw new Error("Payment history response is invalid.");
        }
        setPaymentHistory(payments);

        const payment = payments.find(
          (entry: any) =>
            entry.razorpayOrderId === proof.razorpay_order_id
        );
        const attempt = checkoutAttemptRef.current;
        if (
          payment &&
          attempt &&
          (await applyTerminalCheckoutStatus(attempt, payment))
        ) {
          return;
        }
      } catch (pollError) {
        if (attempt === maxVerificationPollAttempts - 1) {
          console.error("Payment verification status polling failed:", pollError);
        }
      }
    }

    if (
      componentMounted.current &&
      generation === verificationPollGeneration.current
    ) {
      setOrderMessage({
        type: "info",
        message:
          "Payment verification is still in progress. Your subscription will activate only after confirmation. Retry verification below.",
      });
    }
  } finally {
    if (generation === verificationPollGeneration.current) {
      if (verificationPollTimer.current !== null) {
        window.clearTimeout(verificationPollTimer.current);
        verificationPollTimer.current = null;
      }
      verificationPollResolver.current = null;
      verificationPolling.current = false;
    }
  }
};

const verifyCheckoutPayment = async (proof: PaymentProof) => {
  if (
    verificationRequestInFlight.current ||
    verificationPolling.current
  ) {
    return;
  }
  verificationRequestInFlight.current = true;
  setPaymentProof(proof);
  setIsVerifyingPayment(true);
  try {
    const response = await axiosInstance.post("/payment/verify", proof);
    if (!componentMounted.current) return;
    if (!response.data?.success || !response.data?.subscription) {
      throw new Error("Server did not confirm the subscription.");
    }
    setPaymentProof(null);
    const attempt = checkoutAttemptRef.current;
    if (attempt) clearCheckoutAttempt(attempt.idempotencyKey);
    const verifiedSubscription = response.data.subscription;
    setOrderMessage({
      type: "success",
      message:
        verifiedSubscription.status === "scheduled"
          ? `Payment verified. Your ${verifiedSubscription.plan} plan is scheduled to start on ${formatDate(verifiedSubscription.startDate)}. Your current plan remains active until then.`
          : "Payment verified. Your subscription is now active.",
    });
    await refreshBillingInfo();
  } catch (verificationError: any) {
    if (!componentMounted.current) return;
    const message = verificationError.response?.data?.message;
    if (
      verificationError.response?.status === 409 &&
      /verification .*in progress|verification is still being finalized/i.test(
        message || ""
      )
    ) {
      setOrderMessage({
        type: "info",
        message: "Payment verification is in progress. Checking for confirmation...",
      });
      await pollVerificationStatus(proof);
      return;
    }
    setOrderMessage({
      type: "info",
      message:
        message ||
        "Payment may have completed, but the server has not verified it. Your plan will not activate until verification succeeds. Retry verification below.",
    });
  } finally {
    verificationRequestInFlight.current = false;
    if (componentMounted.current) {
      setIsVerifyingPayment(false);
      setCreatingOrderPlan(null);
    }
  }
};

const finishCheckout = async (
  orderId: string,
  status: "failed" | "cancelled"
) => {
  try {
    const response = await axiosInstance.post("/payment/checkout-status", {
      orderId,
      status,
    });
    const finalStatus = response.data?.paymentStatus;
    if (finalStatus !== "failed" && finalStatus !== "cancelled" && finalStatus !== "success") {
      throw new Error("Server did not confirm the checkout outcome.");
    }

    if (finalStatus === "success") {
      const attempt = checkoutAttemptRef.current;
      if (attempt) await refreshStoredCheckoutStatus(attempt);
      return;
    }

    const attempt = checkoutAttemptRef.current;
    if (attempt) clearCheckoutAttempt(attempt.idempotencyKey);
    setOrderMessage({
      type: finalStatus === "failed" ? "error" : "info",
      message:
        finalStatus === "failed"
          ? "Payment failed. No subscription was activated."
          : "Checkout was cancelled. No subscription was activated.",
    });
  } catch (statusError: any) {
    setOrderMessage({
      type: "info",
      message:
        statusError.response?.data?.message ||
        "Checkout ended. Payment status could not be updated; no plan was activated.",
    });
  } finally {
    setCreatingOrderPlan(null);
    try {
      const historyResponse = await axiosInstance.get("/payment/history");
      setPaymentHistory(historyResponse.data.payments || []);
    } catch {
      setOrderMessage((current) =>
        current
          ? {
              ...current,
              message: `${current.message} Billing history could not refresh.`,
            }
          : current
      );
    }
  }
};

const handleCreateOrder = async (plan: string) => {
  if (orderRequestInFlight.current) return;
  if (!checkoutAttemptReady) {
    setOrderMessage({
      type: "info",
      message: "Please wait while the saved checkout request is restored.",
    });
    return;
  }
  if (paymentProof) {
    setOrderMessage({
      type: "info",
      message:
        "This payment is awaiting verification. Retry verification instead of starting another checkout.",
    });
    return;
  }
  const RazorpayCheckout = window.Razorpay;
  if (!checkoutReady || !RazorpayCheckout) {
    setOrderMessage({
      type: "error",
      message: "Razorpay Checkout is unavailable. Please refresh and try again.",
    });
    return;
  }

  let attempt = checkoutAttemptRef.current;
  if (
    attempt &&
    (attempt.plan !== plan || attempt.billingCycle !== billingCycle)
  ) {
    setOrderMessage({
      type: "info",
      message: `Resume the unresolved ${attempt.plan} ${attempt.billingCycle} checkout before starting a different plan.`,
    });
    return;
  }
  if (!attempt) {
    try {
      attempt = {
        idempotencyKey: window.crypto.randomUUID(),
        plan,
        billingCycle,
      };
    } catch (uuidError) {
      console.error("Unable to create checkout request ID:", uuidError);
      setOrderMessage({
        type: "error",
        message: "Unable to securely prepare checkout. Please try again.",
      });
      return;
    }
    if (!persistCheckoutAttempt(attempt)) return;
  }

  orderRequestInFlight.current = true;
  setCreatingOrderPlan(plan);
  setOrderMessage(null);
  let orderId: string | null = null;
  let checkoutOpened = false;
  try {
    const response = await axiosInstance.post(
      "/payment/create-order",
      { plan, billingCycle: attempt.billingCycle },
      { headers: { "Idempotency-Key": attempt.idempotencyKey } }
    );
    const order = response.data?.order;
    const keyId = response.data?.keyId;
    if (
      typeof order?.id !== "string" ||
      typeof order.amount !== "number" ||
      typeof order.currency !== "string" ||
      typeof keyId !== "string" ||
      !keyId.startsWith("rzp_test_")
    ) {
      throw new Error("Server returned an invalid Test Mode checkout order.");
    }
    orderId = order.id;
    checkoutHandled.current = false;

    const checkout = new RazorpayCheckout({
      key: keyId,
      amount: order.amount,
      currency: order.currency,
      name: "YourTube",
      description: `${response.data.plan} subscription (${response.data.billingCycle})`,
      order_id: order.id,
      prefill: {
        name: user?.name || undefined,
        email: user?.email || undefined,
      },
      theme: { color: "#2563eb" },
      handler: (result) => {
        if (checkoutHandled.current) return;
        checkoutHandled.current = true;
        void verifyCheckoutPayment({
          razorpay_order_id: result.razorpay_order_id,
          razorpay_payment_id: result.razorpay_payment_id,
          razorpay_signature: result.razorpay_signature,
        });
      },
      modal: {
        ondismiss: () => {
          if (checkoutHandled.current) return;
          checkoutHandled.current = true;
          void finishCheckout(order.id, "cancelled");
        },
      },
    });
    checkout.on("payment.failed", () => {
      if (checkoutHandled.current) return;
      checkoutHandled.current = true;
      void finishCheckout(order.id, "failed");
    });
    checkout.open();
    checkoutOpened = true;
  } catch (orderError: any) {
    if (orderId && !checkoutOpened) {
      await finishCheckout(orderId, "cancelled");
    }
    if (orderError.response?.status === 409) {
      const resolved = await refreshStoredCheckoutStatus(attempt);
      if (!resolved) {
        setOrderMessage({
          type: "info",
          message:
            orderError.response?.data?.message ||
            "This checkout request is still unresolved. Retry the same plan later; do not start a new checkout.",
        });
      }
    } else {
      setOrderMessage({
        type: "error",
        message:
          orderError.response?.data?.message ||
          orderError.message ||
          "Unable to start Razorpay Checkout. The saved request ID will be reused on retry.",
      });
    }
  } finally {
    orderRequestInFlight.current = false;
    if (!checkoutOpened && !orderId) setCreatingOrderPlan(null);
  }
};
const handleCancelSubscription = async () => {
  const confirmed = window.confirm(
    "Are you sure you want to cancel your subscription?"
  );

  if (!confirmed) return;

  try {
    setCancelLoading(true);

    const response = await axiosInstance.post(
      "/subscription/cancel",
      { reason: "Cancelled by user" }
    );

    alert(response.data.message);

    const updated = await axiosInstance.get("/subscription/details");
    setSubscription(updated.data.subscription);
    setSubscriptionHistoryRefresh((refresh) => refresh + 1);
  } catch (error: any) {
    alert(
      error.response?.data?.message || "Cancellation failed."
    );
  } finally {
    setCancelLoading(false);
  }
};
// Download Invoice PDF
const handleDownloadInvoice = async (paymentId: string) => {
  try {
    const response = await axiosInstance.get(
      `/payment/invoice/${paymentId}`,
      {
        responseType: "blob",
      }
    );

    const blob = new Blob([response.data], {
      type: "application/pdf",
    });

    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `Invoice-${paymentId}.pdf`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
      window.URL.revokeObjectURL(url);
    }, 1000);

  } catch (error) {
    console.error("Invoice download error:", error);
    alert("Unable to download invoice.");
  }
};
  if (loading) {
    return (
      <div className="p-8 text-center">
        Loading subscriptions...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="p-8 text-center">
        Please login to view your subscription.
      </div>
    );
  }

  return (
    <>
    <Script
      src="https://checkout.razorpay.com/v1/checkout.js"
      strategy="afterInteractive"
      onLoad={() => setCheckoutReady(true)}
      onError={() => {
        setCheckoutReady(false);
        setOrderMessage({
          type: "error",
          message: "Unable to load Razorpay Checkout.",
        });
      }}
    />
    <main className="min-h-screen bg-gray-50 p-6">
      <div className="mx-auto max-w-7xl">

        {/* Page Heading */}
        <h1 className="mb-2 text-3xl font-bold text-gray-900">
          Subscription Management
        </h1>

        <p className="mb-8 text-gray-700">
          Manage your membership, track usage and explore available plans.
        </p>

        {error && (
          <div className="mb-5 rounded-lg bg-red-100 p-4 text-red-700">
            {error}
          </div>
        )}

        {/* Current Subscription */}
        {subscription && (
          <section className="mb-8 rounded-2xl bg-white p-6 shadow">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-2xl font-bold">
                  Your Current Subscription
                </h2>
                <p className="mt-1 text-gray-700">
                  Subscription overview and account details
                </p>
              </div>

              <span className="rounded-full bg-green-100 px-4 py-2 text-sm font-semibold text-green-700">
                {subscription.status?.toUpperCase()}
              </span>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">

              <div className="rounded-xl bg-blue-50 p-5">
                <p className="text-sm text-gray-700">
                  Current Plan
                </p>
                <h3 className="mt-2 text-2xl font-bold text-blue-700">
                  {subscription.plan}
                </h3>
              </div>

              <div className="rounded-xl bg-purple-50 p-5">
                <p className="text-sm text-gray-700">
                  Remaining Validity
                </p>
                <h3 className="mt-2 text-2xl font-bold text-purple-700">
                  {subscription.remainingValidityDays !== null
                    ? `${subscription.remainingValidityDays} Days`
                    : "No Expiry"}
                </h3>
              </div>

              <div className="rounded-xl bg-green-50 p-5">
                <p className="text-sm text-gray-700">
                  Start Date
                </p>
                <h3 className="mt-2 text-lg font-bold text-green-700">
                  {formatDate(subscription.startDate)}
                </h3>
              </div>

              <div className="rounded-xl bg-orange-50 p-5">
                <p className="text-sm text-gray-700">
                  Plan Expiry Date
                </p>
                <h3 className="mt-2 text-lg font-bold text-orange-700">
                  {formatDate(subscription.expiryDate)}
                </h3>
              </div>

            </div>
{/* Cancellation Status / Button */}
{subscription.plan !== "Free" && (
  <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-5">
    {subscription.cancelAtPeriodEnd ? (
      <div>
        <p className="font-semibold text-red-700">
          Cancellation Scheduled
        </p>
        <p className="mt-1 text-sm text-red-600">
          Your plan remains active until{" "}
          {formatDate(subscription.expiryDate)}.
        </p>
      </div>
    ) : (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-semibold text-gray-900">
            Cancel Subscription
          </h3>
          <p className="text-sm text-gray-700">
            Your paid benefits will continue until the expiry date.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCancelSubscription}
          disabled={cancelLoading}
          className="rounded-lg bg-red-600 px-5 py-3 font-semibold text-white disabled:opacity-50"
        >
          {cancelLoading ? "Processing..." : "Cancel Subscription"}
        </button>
      </div>
    )}
  </div>
)}
            {/* Download Quota */}
            {quota && (
              <div className="mt-7">
                <h3 className="mb-4 text-xl font-semibold">
                  Download Usage
                </h3>

                <div className="grid gap-5 md:grid-cols-2">

                  <div className="rounded-xl border p-5">
                    <h4 className="mb-3 font-medium">Daily Downloads</h4>
                    <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-700">
                      <span>Used: <strong>{dailyUsage.used}</strong></span>
                      <span>Remaining: <strong>{dailyUsage.remaining}</strong></span>
                      <span>Total quota: <strong>{dailyUsage.total}</strong></span>
                    </div>

                    <div
                      className="h-3 overflow-hidden rounded-full bg-gray-200"
                      role="progressbar"
                      aria-label="Daily downloads used"
                      aria-valuemin={0}
                      aria-valuemax={dailyUsage.total || 1}
                      aria-valuenow={Math.min(dailyUsage.used, dailyUsage.total)}
                      aria-valuetext={`${dailyUsage.used} used, ${dailyUsage.remaining} remaining, ${dailyUsage.total} total`}
                    >
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{ width: `${dailyUsage.percentage}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border p-5">
                    <h4 className="mb-3 font-medium">Monthly Downloads</h4>
                    <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-700">
                      <span>Used: <strong>{monthlyUsage.used}</strong></span>
                      <span>Remaining: <strong>{monthlyUsage.remaining}</strong></span>
                      <span>Total quota: <strong>{monthlyUsage.total}</strong></span>
                    </div>

                    <div
                      className="h-3 overflow-hidden rounded-full bg-gray-200"
                      role="progressbar"
                      aria-label="Monthly downloads used"
                      aria-valuemin={0}
                      aria-valuemax={monthlyUsage.total || 1}
                      aria-valuenow={Math.min(monthlyUsage.used, monthlyUsage.total)}
                      aria-valuetext={`${monthlyUsage.used} used, ${monthlyUsage.remaining} remaining, ${monthlyUsage.total} total`}
                    >
                      <div
                        className="h-full rounded-full bg-green-600"
                        style={{ width: `${monthlyUsage.percentage}%` }}
                      />
                    </div>
                  </div>

                </div>
              </div>
            )}
          </section>
        )}

        {/* Plan Comparison */}
        <section>
          <h2 className="mb-2 text-2xl font-bold">
            Choose Your Plan
          </h2>

          <p className="mb-6 text-gray-700">
            Compare membership plans and their benefits.
          </p>

          <div className="mb-6 max-w-xs">
            <label
              htmlFor="billing-cycle"
              className="mb-2 block font-medium text-gray-700"
            >
              Billing cycle
            </label>
            <select
              id="billing-cycle"
              value={billingCycle}
              disabled={creatingOrderPlan !== null || checkoutAttempt !== null}
              onChange={(event) => {
                const cycle = event.target.value;
                if (
                  cycle === "monthly" ||
                  cycle === "quarterly" ||
                  cycle === "yearly"
                ) {
                  setBillingCycle(cycle);
                }
              }}
              className="w-full rounded-lg border border-gray-300 bg-white p-3"
            >
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly (3 months)</option>
              <option value="yearly">Yearly (12 months)</option>
            </select>
          </div>

          {orderMessage && (
            <div
              role="status"
              className={`mb-6 rounded-lg p-4 ${
                orderMessage.type === "success"
                  ? "bg-green-100 text-green-700"
                  : orderMessage.type === "error"
                    ? "bg-red-100 text-red-700"
                    : "bg-blue-100 text-blue-700"
              }`}
            >
              <p>{orderMessage.message}</p>
              {paymentProof && (
                <button
                  type="button"
                  onClick={() => void verifyCheckoutPayment(paymentProof)}
                  disabled={isVerifyingPayment}
                  className="mt-3 rounded bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {isVerifyingPayment ? "Verifying..." : "Retry verification"}
                </button>
              )}
            </div>
          )}

          {!checkoutReady && (
            <p className="mb-4 text-sm text-gray-500">
              Loading secure Test Mode checkout...
            </p>
          )}

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">

            {plans.map((plan) => (
              <div
                key={plan.name}
                className={`rounded-2xl border bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:shadow-lg ${
                  subscription?.plan === plan.name
                    ? "border-blue-500 ring-2 ring-blue-200"
                    : "border-gray-200"
                }`}
              >
                <h3 className="text-2xl font-bold">
                  {plan.name}
                </h3>

                <p className="my-4 text-3xl font-bold">
                  ₹{plan.price * billingCycleMonths[billingCycle]}
                  <span className="text-sm font-normal text-gray-700">
                    {plan.name === "Free"
                      ? " / no charge"
                      : ` / ${billingCycleLabels[billingCycle]}`}
                  </span>
                </p>

                <div className="mb-5 space-y-3 text-sm text-gray-700">
                  <p>
                    Daily Downloads:{" "}
                    <strong>{plan.daily}</strong>
                  </p>

                  <p>
                    Monthly Downloads:{" "}
                    <strong>{plan.monthly}</strong>
                  </p>
                </div>

                <hr className="mb-5" />

                <h4 className="mb-3 font-semibold">
                  Plan Features
                </h4>

                <ul className="space-y-3 text-sm text-gray-700">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <span className="font-bold text-green-600">
                        ✓
                      </span>
                      {feature}
                    </li>
                  ))}
                </ul>

                {plan.name === "Free" ? (
                  <button
                    disabled
                    className="mt-6 w-full cursor-not-allowed rounded-lg bg-gray-300 p-3 font-semibold text-gray-700"
                  >
                    {subscription?.plan === "Free" ? "Current Plan" : "Free Plan"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleCreateOrder(plan.name)}
                    disabled={
                      creatingOrderPlan !== null ||
                      !checkoutReady ||
                      !checkoutAttemptReady ||
                      (!!checkoutAttempt && checkoutAttempt.plan !== plan.name)
                    }
                    className="mt-6 w-full rounded-lg bg-blue-600 p-3 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creatingOrderPlan === plan.name
                      ? "Checkout in progress..."
                      : checkoutAttempt?.plan === plan.name
                        ? "Resume saved checkout"
                        : subscription?.plan === plan.name
                          ? "Renew Current Plan"
                          : "Pay with Razorpay"}
                  </button>
                )}
              </div>
            ))}

          </div>
        </section>

        <section className="mt-8 rounded-2xl bg-white p-6 shadow">
          <h2 className="mb-5 text-2xl font-bold text-gray-900">
            Subscription History
          </h2>

          {subscriptionHistoryLoading ? (
            <p role="status" className="rounded-lg bg-gray-50 p-5 text-center text-gray-500">
              Loading subscription history...
            </p>
          ) : subscriptionHistoryError ? (
            <div role="alert" className="rounded-lg bg-red-100 p-5 text-red-700">
              <p>{subscriptionHistoryError}</p>
              <button
                type="button"
                onClick={() =>
                  setSubscriptionHistoryRefresh((refresh) => refresh + 1)
                }
                className="mt-3 rounded-lg bg-red-700 px-4 py-2 font-semibold text-white hover:bg-red-800"
              >
                Try again
              </button>
            </div>
          ) : subscriptionHistory.length === 0 ? (
            <p className="rounded-lg bg-gray-50 p-5 text-center text-gray-500">
              No subscription history yet. Your plan activity will appear here.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-100">
                    <tr>
                      <th className="p-3">Plan</th>
                      <th className="p-3">Billing cycle</th>
                      <th className="p-3">Start date</th>
                      <th className="p-3">Expiry date</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Cancellation details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptionHistory.map((entry) => {
                      const status = getSubscriptionHistoryStatus(entry);
                      return (
                        <tr key={entry._id} className="border-b">
                          <td className="p-3 font-medium">{entry.plan}</td>
                          <td className="p-3">
                            {entry.billingCycle || "Not available"}
                          </td>
                          <td className="p-3">{formatDate(entry.startDate)}</td>
                          <td className="p-3">{formatDate(entry.expiryDate)}</td>
                          <td className="p-3">
                            <span
                              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${status.className}`}
                            >
                              {status.label}
                            </span>
                          </td>
                          <td className="p-3">
                            {entry.cancelledAt || entry.cancellationReason ? (
                              <div>
                                {entry.cancelledAt && (
                                  <p>{formatDate(entry.cancelledAt)}</p>
                                )}
                                {entry.cancellationReason && (
                                  <p className="mt-1 text-gray-500">
                                    {entry.cancellationReason}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {subscriptionHistoryPagination &&
                subscriptionHistoryPagination.totalPages > 1 && (
                  <div className="mt-4 flex items-center justify-between gap-4 text-sm text-gray-600">
                    <span>
                      Page {subscriptionHistoryPagination.page} of{" "}
                      {subscriptionHistoryPagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSubscriptionHistoryPage((page) => page - 1)
                        }
                        disabled={subscriptionHistoryPage <= 1}
                        className="rounded-lg border px-3 py-2 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSubscriptionHistoryPage((page) => page + 1)
                        }
                        disabled={
                          subscriptionHistoryPage >=
                          subscriptionHistoryPagination.totalPages
                        }
                        className="rounded-lg border px-3 py-2 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
            </>
          )}
        </section>

{/* Billing History */}
<section className="mt-8 rounded-2xl bg-white p-6 shadow">
  <h2 className="mb-5 text-2xl font-bold text-gray-900">
    Billing History
  </h2>

  {paymentHistory.length === 0 ? (
    <p className="rounded-lg bg-gray-50 p-5 text-center text-gray-500">
      No payment history available yet.
    </p>
  ) : (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-gray-100">
          <tr>
            <th className="p-3">Date</th>
            <th className="p-3">Plan</th>
            <th className="p-3">Duration</th>
            <th className="p-3">Amount</th>
            <th className="p-3">Status</th>
            <th className="p-3">Invoice</th>
          </tr>
        </thead>

        <tbody>
          {paymentHistory.map((payment) => (
            <tr key={payment._id} className="border-b">
              <td className="p-3">
                {formatDate(payment.paymentDate || payment.createdAt)}
              </td>

              <td className="p-3">{payment.plan}</td>

              <td className="p-3">{payment.billingCycle}</td>

              <td className="p-3">
                ₹{payment.amount}
              </td>

              <td className="p-3">
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  payment.paymentStatus === "success"
                    ? "bg-green-100 text-green-700"
                    : payment.paymentStatus === "failed"
                    ? "bg-red-100 text-red-700"
                    : "bg-yellow-100 text-yellow-700"
                }`}>
                  {payment.paymentStatus.toUpperCase()}
                </span>
              </td>

              <td className="p-3">
  {payment.paymentStatus === "success" && payment.isVerified ? (
    <button
      type="button"
      onClick={() => handleDownloadInvoice(payment._id)}
      className="rounded-lg bg-blue-600 px-3 py-2 text-white hover:bg-blue-700"
    >
      Download PDF
    </button>
  ) : (
    <span className="text-gray-400">Not Available</span>
  )}
</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )}
</section>
        {/* Payment Information */}
        <section className="mt-8 rounded-xl border border-yellow-200 bg-yellow-50 p-5">
          <h3 className="font-bold text-yellow-800">
            Payment & Renewal Information
          </h3>

          <p className="mt-2 text-sm text-yellow-800">
            Payments use Razorpay Test Mode. A paid plan activates only after
            the server verifies the captured payment. Test payments do not
            collect real funds.
          </p>
        </section>

      </div>
    </main>
    </>
  );
}
