// Stripe webhook endpoint. Point a Stripe webhook at <APP_ORIGIN>/api/public/stripe/webhook with the events
// checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed,
// payment_intent.payment_failed and charge.refunded, and set STRIPE_WEBHOOK_SECRET to its signing secret.
import { rateLimit } from '@/server/auth';
import { respondError } from '@/server/http';
import { drainAfterResponse } from '@/server/platform/after';
import { receiveStripeWebhook } from '@/server/revenue/stripe';
import { clientIp, hashIp } from '@/server/sites/public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    // SEC-04: like every public write, limited per sender before the body is read. Stripe retries a 429 later.
    await rateLimit('public:stripe-ip:' + hashIp(clientIp(request)), 600, 60);
  } catch (error) {
    return respondError('stripe-webhook', error);
  }
  const response = await receiveStripeWebhook(request);
  drainAfterResponse();
  return response;
}
