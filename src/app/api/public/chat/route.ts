// Starts a website live chat. The response carries the visitor's conversation token once; only its hash is stored.
import { rateLimit } from '@/server/auth';
import { respondError } from '@/server/http';
import { drainAfterResponse } from '@/server/platform/after';
import { publicChatPreflight, publicChatRoute, startChat } from '@/server/crm/chat-public';
import { clientIp, hashIp } from '@/server/sites/public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function OPTIONS(request: Request) {
  return publicChatPreflight(request);
}

export async function POST(request: Request) {
  try {
    // SEC-04: a coarse per-sender limit before any lookup; the chat handler applies its finer limits after.
    await rateLimit('public:chat-start-ip:' + hashIp(clientIp(request)), 30, 60);
  } catch (error) {
    return respondError('chat-start', error);
  }
  const response = await publicChatRoute(request, context => startChat(request, context));
  if (response.ok) drainAfterResponse();
  return response;
}
