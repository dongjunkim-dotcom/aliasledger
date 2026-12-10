export interface Env {
  FORWARD_TO: string;
  ALIASLEDGER_INGEST_URL?: string;
  ALIASLEDGER_INGEST_TOKEN?: string;
}

interface ForwardableEmailMessage {
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  forward(rcptTo: string): Promise<unknown>;
}

const MAX_BYTES = 128 * 1024;

async function readEmail(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 5000);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new Error('Email read timed out');
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) throw new Error('Email exceeds ingest limit');
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder().decode(bytes);
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    if (!env.FORWARD_TO?.trim()) throw new Error('FORWARD_TO is required');
    await message.forward(env.FORWARD_TO);
    if (!env.ALIASLEDGER_INGEST_URL || !env.ALIASLEDGER_INGEST_TOKEN) return;
    try {
      const endpoint = new URL(env.ALIASLEDGER_INGEST_URL);
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password)
        throw new Error('HTTPS ingest URL required');
      if (message.rawSize > MAX_BYTES) throw new Error('Email exceeds ingest limit');
      const rawEml = await readEmail(message.raw);
      const response = await fetch(endpoint.href, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + env.ALIASLEDGER_INGEST_TOKEN,
        },
        body: JSON.stringify({ rawEml, to: message.to }),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error('Ingest rejected');
    } catch {
      console.error('AliasLedger ingest failed; original email was forwarded');
    }
  },
};
