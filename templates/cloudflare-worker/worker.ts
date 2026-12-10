/**
 * Optional Cloudflare Email Routing Worker for AliasLedger.
 *
 * Receives catch-all emails sent to <project>.<vendor>@yourdomain.com,
 * forwards the original email to your verified personal inbox, and posts
 * a structured JSON payload to your AliasLedger ingest endpoint.
 */

export interface Env {
  FORWARD_TO: string;
  ALIASLEDGER_INGEST_URL?: string;
  ALIASLEDGER_INGEST_TOKEN?: string;
}

interface ForwardableEmailMessage {
  readonly from: string;
  readonly to: string;
  readonly headers: Headers;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  forward(rcptTo: string, headers?: Headers): Promise<void>;
}

async function readStreamText(stream: ReadableStream<Uint8Array>, maxBytes = 256 * 1024): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
      total += Math.min(value.byteLength, remaining);
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

function extractBodyText(rawEmail: string): string {
  const normalized = rawEmail.replace(/\r\n/g, '\n');
  const splitIndex = normalized.indexOf('\n\n');
  if (splitIndex < 0) return '';
  return normalized.slice(splitIndex + 2).trim();
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    // Always forward first so the mailbox owner never misses a receipt or OTP.
    if (env.FORWARD_TO) {
      await message.forward(env.FORWARD_TO);
    }

    if (!env.ALIASLEDGER_INGEST_URL) {
      return;
    }

    try {
      const rawText = await readStreamText(message.raw);
      const payload = {
        from: message.headers.get('from') ?? message.from,
        to: message.to,
        subject: message.headers.get('subject') ?? '',
        date: message.headers.get('date') ?? new Date().toISOString(),
        messageId: message.headers.get('message-id') ?? undefined,
        text: extractBodyText(rawText),
      };

      const headers: Record<string, string> = {
        'content-type': 'application/json',
      };
      if (env.ALIASLEDGER_INGEST_TOKEN) {
        headers['authorization'] = `Bearer ${env.ALIASLEDGER_INGEST_TOKEN}`;
      }

      await fetch(env.ALIASLEDGER_INGEST_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
    } catch (error) {
      console.error('AliasLedger webhook forward failed:', error);
    }
  },
};
