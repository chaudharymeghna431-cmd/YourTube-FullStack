import { useEffect, useState } from "react";
import axiosInstance from "@/lib/axiosinstance";
import { useUser } from "@/lib/AuthContext";

const plans = [
  {
    name: "Free",
    price: "₹0",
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
    price: "₹99",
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
    price: "₹199",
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
    price: "₹299",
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

const formatDate = (date: string | null) => {
  if (!date) return "Not applicable";

  return new Date(date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

export default function Subscriptions() {
  const { user } = useUser();

  const [subscription, setSubscription] = useState<any>(null);
  const [quota, setQuota] = useState<any>(null);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
    <main className="min-h-screen bg-gray-50 p-6">
      <div className="mx-auto max-w-7xl">

        {/* Page Heading */}
        <h1 className="mb-2 text-3xl font-bold text-gray-900">
          Subscription Management
        </h1>

        <p className="mb-8 text-gray-600">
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
                <p className="mt-1 text-gray-500">
                  Subscription overview and account details
                </p>
              </div>

              <span className="rounded-full bg-green-100 px-4 py-2 text-sm font-semibold text-green-700">
                {subscription.status?.toUpperCase()}
              </span>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">

              <div className="rounded-xl bg-blue-50 p-5">
                <p className="text-sm text-gray-600">
                  Current Plan
                </p>
                <h3 className="mt-2 text-2xl font-bold text-blue-700">
                  {subscription.plan}
                </h3>
              </div>

              <div className="rounded-xl bg-purple-50 p-5">
                <p className="text-sm text-gray-600">
                  Remaining Validity
                </p>
                <h3 className="mt-2 text-2xl font-bold text-purple-700">
                  {subscription.remainingValidityDays !== null
                    ? `${subscription.remainingValidityDays} Days`
                    : "No Expiry"}
                </h3>
              </div>

              <div className="rounded-xl bg-green-50 p-5">
                <p className="text-sm text-gray-600">
                  Start Date
                </p>
                <h3 className="mt-2 text-lg font-bold text-green-700">
                  {formatDate(subscription.startDate)}
                </h3>
              </div>

              <div className="rounded-xl bg-orange-50 p-5">
                <p className="text-sm text-gray-600">
                  Next Renewal Date
                </p>
                <h3 className="mt-2 text-lg font-bold text-orange-700">
                  {formatDate(subscription.nextRenewalDate)}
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
          <p className="text-sm text-gray-600">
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
                    <div className="mb-3 flex justify-between">
                      <span className="font-medium">
                        Daily Downloads
                      </span>
                      <span className="font-bold">
                        {quota.dailyRemaining} / {quota.dailyLimit}
                      </span>
                    </div>

                    <div className="h-3 overflow-hidden rounded-full bg-gray-200">
                      <div
                        className="h-full rounded-full bg-blue-600"
                        style={{
                          width: `${
                            quota.dailyLimit
                              ? (quota.dailyUsed / quota.dailyLimit) * 100
                              : 0
                          }%`,
                        }}
                      />
                    </div>

                    <p className="mt-2 text-sm text-gray-500">
                      {quota.dailyUsed} downloads used today
                    </p>
                  </div>

                  <div className="rounded-xl border p-5">
                    <div className="mb-3 flex justify-between">
                      <span className="font-medium">
                        Monthly Downloads
                      </span>
                      <span className="font-bold">
                        {quota.monthlyRemaining} / {quota.monthlyLimit}
                      </span>
                    </div>

                    <div className="h-3 overflow-hidden rounded-full bg-gray-200">
                      <div
                        className="h-full rounded-full bg-green-600"
                        style={{
                          width: `${
                            quota.monthlyLimit
                              ? (quota.monthlyUsed / quota.monthlyLimit) * 100
                              : 0
                          }%`,
                        }}
                      />
                    </div>

                    <p className="mt-2 text-sm text-gray-500">
                      {quota.monthlyUsed} downloads used this month
                    </p>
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

          <p className="mb-6 text-gray-600">
            Compare membership plans and their benefits.
          </p>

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
                  {plan.price}
                  <span className="text-sm font-normal text-gray-500">
                    {" "}/ month
                  </span>
                </p>

                <div className="mb-5 space-y-3 text-sm text-gray-600">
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

                <ul className="space-y-3 text-sm text-gray-600">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex gap-2">
                      <span className="font-bold text-green-600">
                        ✓
                      </span>
                      {feature}
                    </li>
                  ))}
                </ul>

                {subscription?.plan === plan.name ? (
                  <button
                    disabled
                    className="mt-6 w-full rounded-lg bg-green-600 p-3 font-semibold text-white"
                  >
                    Current Plan
                  </button>
                ) : (
                  <button
                    disabled
                    className="mt-6 w-full cursor-not-allowed rounded-lg bg-gray-300 p-3 font-semibold text-gray-700"
                  >
                    Payment Setup Pending
                  </button>
                )}
              </div>
            ))}

          </div>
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
            Subscription upgrades and renewals will be available after secure payment gateway integration. Subscription cancellation can be scheduled from your current subscription section.
          </p>
        </section>

      </div>
    </main>
  );
}
