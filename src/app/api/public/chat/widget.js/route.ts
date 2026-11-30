// Embed script: <script src="https://<ovelio>/api/public/chat/widget.js" async></script>
import { chatWidgetScript } from '@/server/crm/chat-widget';

export const dynamic = 'force-static';

export function GET() {
  return new Response(chatWidgetScript(), {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' },
  });
}
