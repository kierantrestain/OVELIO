// Widget settings for an allowed website: greeting, offline message and whether the team is available.
import { respondError } from '@/server/http';
import { publicChatConfig, publicChatPreflight } from '@/server/crm/chat-public';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function OPTIONS(request: Request) {
  return publicChatPreflight(request);
}

export async function GET(request: Request) {
  try { return await publicChatConfig(request); }
  catch (error) { return respondError('public-chat', error); }
}
