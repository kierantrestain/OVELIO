// Visitor messages for one live chat. The conversation token travels in a header, never in the URL.
import { drainAfterResponse } from '@/server/platform/after';
import { pollChat, publicChatPreflight, publicChatRoute, sendChat } from '@/server/crm/chat-public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function OPTIONS(request: Request) {
  return publicChatPreflight(request);
}

export function GET(request: Request) {
  return publicChatRoute(request, context => pollChat(request, context));
}

export async function POST(request: Request) {
  const response = await publicChatRoute(request, context => sendChat(request, context));
  if (response.ok) drainAfterResponse();
  return response;
}
