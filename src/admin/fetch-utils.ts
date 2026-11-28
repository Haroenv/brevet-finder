import { mkdirSync, writeFileSync } from 'node:fs';

export const DEBUG_DIR = 'debug-responses';

type Kind = 'http' | 'json' | 'content';

function saveBody(res: Response, body: string) {
  const name = (res.url || 'unknown').replace(/^https?:\/\//, '').replace(/[^\w.-]+/g, '_').slice(0, 120);
  const file = `${DEBUG_DIR}/${Date.now()}-${name}.txt`;
  try {
    mkdirSync(DEBUG_DIR, { recursive: true });
    writeFileSync(file, body);
    return file;
  } catch {
    return '<not saved>';
  }
}

/**
 * A response was received but isn't usable: non-2xx status (`http`), invalid
 * JSON (`json`) or a page without the expected content (`content`). The
 * message has the status, final url, headers and a body excerpt; the full
 * body is saved in `debug-responses/`, which CI uploads as an artifact.
 */
export class ResponseError extends Error {
  kind: Kind;
  constructor(kind: Kind, reason: string, res: Response, body: string, options?: ErrorOptions) {
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => (headers[key] = value));
    super(
      [
        `[${kind}] ${reason}`,
        `  response: ${res.status} ${res.statusText} ${res.url}${res.redirected ? ' (redirected)' : ''}`,
        `  headers: ${JSON.stringify(headers)}`,
        `  body (${body.length} chars): ${JSON.stringify(body.slice(0, 500))}`,
        `  full body: ${saveBody(res, body)}`,
      ].join('\n'),
      options,
    );
    this.name = 'ResponseError';
    this.kind = kind;
  }
}

export async function checkOk(res: Response) {
  if (!res.ok) {
    const body = await res.text().catch((e) => `<unable to read body: ${e}>`);
    throw new ResponseError('http', `HTTP ${res.status}`, res, body);
  }
  return res;
}

export async function readJson<T = any>(res: Response): Promise<T> {
  const body = await res.text();
  try {
    return JSON.parse(body);
  } catch (error) {
    throw new ResponseError('json', 'Invalid JSON', res, body, { cause: error });
  }
}

/**
 * Formats any error thrown while fetching a source, including the error
 * class, `code` (eg. ECONNRESET, ConnectionRefused, TimeoutError for
 * network failures), the url Bun attaches as `path`, and the `cause` chain.
 */
export function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { code, path } = error as { code?: unknown; path?: unknown };
  const head = `${error.name}${code ? ` (${code})` : ''}: ${error.message}${path ? ` [${path}]` : ''}`;
  return error.cause === undefined ? head : `${head}\n  caused by ${formatError(error.cause)}`;
}
