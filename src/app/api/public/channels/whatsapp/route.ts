// WhatsApp Cloud API webhook (src/server/channels/webhooks.ts). In the Meta app dashboard, set the callback URL to
// <APP_ORIGIN>/api/public/channels/whatsapp with the verify token saved in Settings › SMS & WhatsApp, and subscribe
// to the "messages" field. GET answers Meta's verification handshake; POST carries signed messages and statuses.
import { rateLimit } from '@/server/auth';
import { respondError } from '@/server/http';
import { receiveWhatsApp, verifyWhatsAppSubscription } from '@/server/channels/webhooks';
import { drainAfterResponse } from '@/server/platform/after';
import { clientIp, hashIp } from '@/server/sites/public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    await rateLimit('public:whatsapp-verify-ip:' + hashIp(clientIp(request)), 30, 60);
    return await verifyWhatsAppSubscription(request);
  } catch (error) {
    return respondError('whatsapp-verify', error);
  }
}

export async function POST(request: Request) {
  try {
    await rateLimit('public:whatsapp-ip:' + hashIp(clientIp(request)), 600, 60);
    const response = await receiveWhatsApp(request);
    drainAfterResponse();
    return response;
  } catch (error) {
    return respondError('whatsapp-webhook', error);
  }
}
