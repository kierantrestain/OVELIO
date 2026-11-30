// Visitor messages for one live chat. The conversation token travels in a header, never in the URL.
import { rateLimit } from '@/server/auth';
import { respondError } from '@/server/http';
import { drainAfterResponse } from '@/server/platform/after';
import { pollChat, publicChatPreflight, publicChatRoute, sendChat } from '@/server/crm/chat-public';
import { clientIp, hashIp } from '@/server/sites/public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function OPTIONS(request: Request) {
  return publicChatPreflight(request);
}

export function GET(request: Request) {
  return publicChatRoute(request, context => pollChat(request, context));
}

export async function POST(request: Request) {
  try {
    // SEC-04: a coarse per-sender limit before any lookup; the chat handler applies its finer limits after.
    await rateLimit('public:chat-send-ip:' + hashIp(clientIp(request)), 120, 60);
  } catch (error) {
    return respondError('chat-send', error);
  }
  const response = await publicChatRoute(request, context => sendChat(request, context));
  if (response.ok) drainAfterResponse();
  return response;
}
