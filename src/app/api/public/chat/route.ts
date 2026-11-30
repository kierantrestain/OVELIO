// Starts a website live chat. The response carries the visitor's conversation token once; only its hash is stored.
import { drainAfterResponse } from '@/server/platform/after';
import { publicChatPreflight, publicChatRoute, startChat } from '@/server/crm/chat-public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function OPTIONS(request: Request) {
  return publicChatPreflight(request);
}

export async function POST(request: Request) {
  const response = await publicChatRoute(request, context => startChat(request, context));
  if (response.ok) drainAfterResponse();
  return response;
}
