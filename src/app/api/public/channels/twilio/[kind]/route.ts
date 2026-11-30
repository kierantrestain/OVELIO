// Twilio Programmable Messaging webhooks (src/server/channels/webhooks.ts). In the Twilio console, set the number's
// "A message comes in" webhook to <APP_ORIGIN>/api/public/channels/twilio/inbound (HTTP POST). Delivery statuses arrive
// at /api/public/channels/twilio/status, which OVELIO names as the StatusCallback of every message it sends.
import { rateLimit } from '@/server/auth';
import { json, respondError } from '@/server/http';
import { receiveTwilio } from '@/server/channels/webhooks';
import { drainAfterResponse } from '@/server/platform/after';
import { clientIp, hashIp } from '@/server/sites/public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, context: { params: Promise<{ kind: string }> }) {
  try {
    await rateLimit('public:twilio-ip:' + hashIp(clientIp(request)), 600, 60);
    const { kind } = await context.params;
    if (kind !== 'inbound' && kind !== 'status') return json({ error: 'Unknown webhook.' }, 404);
    const response = await receiveTwilio(kind, request);
    drainAfterResponse();
    return response;
  } catch (error) {
    return respondError('twilio-webhook', error);
  }
}
