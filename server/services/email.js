const getResendConfig = () => {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!apiKey || !from) {
    throw new Error("OTP_EMAIL_NOT_CONFIGURED");
  }

  return { apiKey, from };
};

export const assertEmailDeliveryConfigured = () => {
  getResendConfig();
};

const sendEmail = async ({ to, subject, text }) => {
  const { apiKey, from } = getResendConfig();

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
    }),
  });

  const result = await response.json();

  if (!response.ok) {
    console.error("Resend email delivery failed:", result);
    throw new Error("EMAIL_DELIVERY_FAILED");
  }

  return result;
};

export const sendLoginOtp = async (email, otp) => {
  await sendEmail({
    to: email,
    subject: "Your YourTube security verification code",
    text: `Your YourTube verification code is ${otp}. It expires in 10 minutes. If you did not try to sign in, you can ignore this email.`,
  });
};

const formatEmailDate = (date) => {
  if (!date) return "Not available";

  const parsedDate = new Date(date);

  if (Number.isNaN(parsedDate.getTime())) {
    return "Not available";
  }

  return parsedDate.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  });
};

export const sendPaymentNotification = async (email, details) => {
  const subjects = {
    success: "Your YourTube subscription payment is confirmed",
    failed: "Your YourTube subscription payment failed",
    cancelled: "Your YourTube subscription checkout was cancelled",
  };

  const subject = subjects[details.type];

  if (!subject) {
    throw new TypeError("Invalid payment notification type.");
  }

  const lines = [
    details.type === "success"
      ? "Your payment has been verified successfully."
      : details.type === "failed"
        ? "Your subscription payment was not completed. No plan change was applied."
        : "Your subscription checkout was cancelled. No plan change was applied.",
    "",
    `Plan: ${details.plan}`,
    `Billing cycle: ${details.billingCycle}`,
    `Amount: ${details.currency} ${details.amount}`,
    `Transaction ID: ${details.transactionId || "Not available"}`,
    `Payment date: ${formatEmailDate(details.paymentDate)}`,
  ];

  if (details.type === "success") {
    if (details.subscriptionStatus === "scheduled") {
      lines.push(
        `Subscription status: Scheduled to start ${formatEmailDate(details.subscriptionStartDate)}`
      );
    } else if (details.subscriptionStatus) {
      lines.push(`Subscription status: ${details.subscriptionStatus}`);
    }

    lines.push(
      `Subscription expiry: ${formatEmailDate(details.subscriptionExpiry)}`
    );

    if (details.invoiceNumber) {
      lines.push(`Invoice number: ${details.invoiceNumber}`);
    }
  }

  await sendEmail({
    to: email,
    subject,
    text: lines.join("\n"),
  });
};