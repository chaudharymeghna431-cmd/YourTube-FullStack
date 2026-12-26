# Razorpay Test Mode checkout

Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the ignored `server/.env`.
Use credentials from the Razorpay Test Mode dashboard; the backend rejects key
IDs without the `rzp_test_` prefix. Do not add either value to frontend
environment variables, source files, logs, or API responses. The authenticated
order endpoint returns only the public Key ID needed by Checkout.

The subscription page sends the selected paid plan and billing cycle to the
backend. The backend determines the INR amount, creates an order, and records
the order and billing details. A subscription is activated only after the
backend validates the Razorpay HMAC signature and confirms the captured payment
and amount with Razorpay's API.

Order creation uses an authenticated idempotency key. Checkout failures and
dismissals update payment history but never activate a subscription. If
verification is temporarily unavailable after payment, the page allows the
server verification request to be retried.

This integration is Test Mode only. It does not collect real funds or enable
live credentials. Verification finalization uses a MongoDB transaction, so the
configured database must be a replica set or sharded cluster; a standalone
MongoDB server will reject activation rather than partially changing a
subscription.
