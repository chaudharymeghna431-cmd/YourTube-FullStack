import nodemailer from "nodemailer";

let transporter;

export const assertEmailDeliveryConfigured = () => {
  const requiredSettings = [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASS",
    "SMTP_FROM",
  ];

  if (requiredSettings.some((setting) => !process.env[setting])) {
    throw new Error("OTP_EMAIL_NOT_CONFIGURED");
  }
  const port = Number(process.env.SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("OTP_EMAIL_NOT_CONFIGURED");
  }
};

const getTransporter = () => {
  assertEmailDeliveryConfigured();

  if (!transporter) {
    const port = Number(process.env.SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("OTP_EMAIL_CONFIGURATION_INVALID");
    }

    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === "true",
      requireTLS: process.env.SMTP_SECURE !== "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }

  return transporter;
};

export const sendLoginOtp = async (email, otp) => {
  const mailTransporter = getTransporter();

  await mailTransporter.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: "Your YourTube security verification code",
    text: `Your YourTube verification code is ${otp}. It expires in 10 minutes. If you did not try to sign in, you can ignore this email.`,
  });
};

const formatEmailDate = (date) => {
  if (!date) return "Not available";
  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) return "Not available";
  return parsedDate.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  });
};

export const sendPaymentNotification = async (
  email,
  details,
  { transport = getTransporter() } = {}
) => {
  const subjects = {
    success: "Your YourTube subscription payment is confirmed",
    failed: "Your YourTube subscription payment failed",
    cancelled: "Your YourTube subscription checkout was cancelled",
  };
  const subject = subjects[details.type];
  if (!subject) throw new TypeError("Invalid payment notification type.");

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

  await transport.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject,
    text: lines.join("\n"),
  });
};
