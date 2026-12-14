import crypto from "crypto";
import Razorpay from "razorpay";
import Payment from "../Modals/Payment.js";
import Subscription, { PLAN_LIMITS } from "../Modals/Subscription.js";
import PDFDocument from "pdfkit";

const PLAN_PRICES = {
  Bronze: 99,
  Silver: 199,
  Gold: 299,
};

const BILLING_CYCLES = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const getRazorpay = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new Error("Razorpay credentials are not configured");
  }

  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });
};

// CREATE RAZORPAY ORDER
export const createPaymentOrder = async (req, res) => {
  try {
    const { plan, billingCycle = "monthly" } = req.body;

    if (!PLAN_PRICES[plan]) {
      return res.status(400).json({
        success: false,
        message: "Invalid paid subscription plan",
      });
    }

    if (!BILLING_CYCLES[billingCycle]) {
      return res.status(400).json({
        success: false,
        message: "Invalid billing cycle",
      });
    }

    const amount = PLAN_PRICES[plan] * BILLING_CYCLES[billingCycle];

    const razorpay = getRazorpay();

    const order = await razorpay.orders.create({
      amount: amount * 100,
      currency: "INR",
      receipt: `sub_${req.user._id}_${Date.now()}`,
      notes: {
        userId: String(req.user._id),
        plan,
        billingCycle,
      },
    });

    await Payment.create({
      userId: req.user._id,
      plan,
      billingCycle,
      amount,
      currency: "INR",
      paymentStatus: "pending",
      razorpayOrderId: order.id,
    });

    return res.status(201).json({
      success: true,
      message: "Payment order created successfully",
      order,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error("Create payment order error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create payment order",
    });
  }
};

// VERIFY PAYMENT AND ACTIVATE SUBSCRIPTION
export const verifyPayment = async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment details are incomplete",
      });
    }

    if (!process.env.RAZORPAY_KEY_SECRET) {
      throw new Error("Razorpay secret is not configured");
    }

    // Find payment belonging to the logged-in user
    const payment = await Payment.findOne({
      razorpayOrderId: razorpay_order_id,
      userId: req.user._id,
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment order not found",
      });
    }

    // Prevent duplicate verification
    if (payment.paymentStatus === "success" && payment.isVerified) {
      const existingSubscription = payment.subscriptionId
        ? await Subscription.findById(payment.subscriptionId)
        : null;

      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        subscription: existingSubscription,
      });
    }

    // Verify Razorpay signature
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    const expectedBuffer = Buffer.from(expectedSignature, "hex");
    const receivedBuffer = Buffer.from(razorpay_signature, "hex");

    const signaturesMatch =
      expectedBuffer.length === receivedBuffer.length &&
      expectedBuffer.length > 0 &&
      crypto.timingSafeEqual(expectedBuffer, receivedBuffer);

    if (!signaturesMatch) {
      payment.paymentStatus = "failed";
      payment.failureReason = "Invalid payment signature";
      await payment.save();

      return res.status(400).json({
        success: false,
        message: "Payment signature verification failed",
      });
    }

    // Verify actual payment with Razorpay
    const razorpay = getRazorpay();

    const razorpayPayment = await razorpay.payments.fetch(
      razorpay_payment_id
    );

    if (
      razorpayPayment.order_id !== razorpay_order_id ||
      razorpayPayment.status !== "captured" ||
      razorpayPayment.amount !== payment.amount * 100 ||
      razorpayPayment.currency !== payment.currency
    ) {
      payment.paymentStatus = "failed";
      payment.failureReason = "Payment details mismatch or payment not captured";
      await payment.save();

      return res.status(400).json({
        success: false,
        message: "Payment verification failed. Payment is not captured or details do not match.",
      });
    }

    // Prevent reuse of an already verified payment ID
    const alreadyUsed = await Payment.findOne({
      razorpayPaymentId: razorpay_payment_id,
      isVerified: true,
    });

    if (alreadyUsed && String(alreadyUsed._id) !== String(payment._id)) {
      return res.status(409).json({
        success: false,
        message: "This payment has already been used",
      });
    }

    // Validate stored plan and billing cycle
    const durationMonths = BILLING_CYCLES[payment.billingCycle];
    const planLimits = PLAN_LIMITS[payment.plan];

    if (!durationMonths || !planLimits) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription configuration",
      });
    }

    const now = new Date();

    // Get current active subscription
    const currentSubscription = await Subscription.findOne({
      userId: req.user._id,
      status: "active",
    }).sort({ createdAt: -1 });

    // Extend validity if the user already has an active subscription
    const validityStart =
      currentSubscription?.expiryDate &&
      currentSubscription.expiryDate > now
        ? currentSubscription.expiryDate
        : now;

    const expiryDate = new Date(validityStart);
    expiryDate.setMonth(expiryDate.getMonth() + durationMonths);

    // Expire previous active subscription
    await Subscription.updateMany(
      {
        userId: req.user._id,
        status: "active",
      },
      {
        $set: {
          status: "expired",
          cancelAtPeriodEnd: false,
        },
      }
    );

    // Create new subscription
    const newSubscription = await Subscription.create({
      userId: req.user._id,
      plan: payment.plan,
      status: "active",
      startDate: now,
      expiryDate,

      dailyDownloadLimit: planLimits.daily,
      monthlyDownloadLimit: planLimits.monthly,

      dailyDownloadsUsed: 0,
      monthlyDownloadsUsed: 0,

      dailyUsageDate: "",
      monthlyUsageMonth: "",

      cancelAtPeriodEnd: false,
    });

    // Update payment record after successful verification
    payment.razorpayPaymentId = razorpay_payment_id;
    payment.razorpaySignature = razorpay_signature;
    payment.paymentStatus = "success";
    payment.isVerified = true;
    payment.paymentDate = now;
    payment.subscriptionId = newSubscription._id;
    payment.invoiceNumber = `INV-${Date.now()}`;

    await payment.save();

    return res.status(200).json({
      success: true,
      message: "Payment verified and subscription activated successfully",
      subscription: newSubscription,
    });
  } catch (error) {
    console.error("Payment verification error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify payment",
    });
  }
};

// GET USER PAYMENT HISTORY
export const getPaymentHistory = async (req, res) => {
  try {
    const payments = await Payment.find({
      userId: req.user._id,
    })
      .sort({ createdAt: -1 })
      .select("-razorpaySignature");

    return res.status(200).json({
      success: true,
      payments,
    });
  } catch (error) {
    console.error("Payment history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch payment history",
    });
  }
};

// DOWNLOAD SUBSCRIPTION INVOICE
export const downloadInvoice = async (req, res) => {
  try {
    const payment = await Payment.findOne({
      _id: req.params.paymentId,
      userId: req.user._id,
      paymentStatus: "success",
      isVerified: true,
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Verified invoice not found",
      });
    }

    const doc = new PDFDocument({
      margin: 50,
      size: "A4",
    });

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=Invoice-${payment.invoiceNumber || payment._id}.pdf`
    );

    doc.pipe(res);

    // Invoice heading
    doc
      .fontSize(24)
      .font("Helvetica-Bold")
      .text("SUBSCRIPTION INVOICE", {
        align: "center",
      });

    doc.moveDown(2);

    // Invoice details
    doc.fontSize(12).font("Helvetica");

    doc.text(`Invoice Number: ${payment.invoiceNumber || "N/A"}`);

    doc.text(
      `Payment Date: ${
        payment.paymentDate
          ? new Date(payment.paymentDate).toLocaleDateString("en-IN")
          : "N/A"
      }`
    );

    doc.text(
      `Billing Cycle: ${payment.billingCycle || "N/A"}`
    );

    doc.moveDown();

    // Subscription details
    doc.font("Helvetica-Bold").text("SUBSCRIPTION DETAILS");

    doc.font("Helvetica");

    doc.text(`Plan: ${payment.plan}`);
    doc.text(`Amount: Rs. ${payment.amount}`);
    doc.text(`Currency: ${payment.currency}`);
    doc.text(`Payment Status: ${payment.paymentStatus}`);

    doc.moveDown();

    // Transaction details
    doc.font("Helvetica-Bold").text("TRANSACTION DETAILS");

    doc.font("Helvetica");

    doc.text(
      `Transaction ID: ${payment.razorpayPaymentId || "N/A"}`
    );

    doc.text(
      `Order ID: ${payment.razorpayOrderId || "N/A"}`
    );

    doc.moveDown(3);

    doc
      .font("Helvetica-Bold")
      .text("Thank you for your subscription!", {
        align: "center",
      });

    doc
      .font("Helvetica")
      .fontSize(9)
      .text("This is a computer-generated invoice.", {
        align: "center",
      });

    doc.end();
  } catch (error) {
    console.error("Invoice generation error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Unable to generate invoice",
      });
    }
  }
};