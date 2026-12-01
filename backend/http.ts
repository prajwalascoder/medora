import { ZodType } from "zod";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export function fail(status: number, code: string, message: string, details?: unknown): never {
  throw new ApiError(status, code, message, details);
}
export const missing = () => fail(404, "NOT_FOUND", "Resource unavailable.");
export const privateHeaders = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"};
export function reply(data: unknown, status = 200) {
  return Response.json(data, {status, headers: privateHeaders});
}
export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail(400, "INVALID_INPUT", "Check the request fields.",
    parsed.error.issues.map(issue => ({path: issue.path, message: issue.message})));
  return parsed.data;
}
export async function body<T>(request: Request, schema: ZodType<T>) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    fail(415, "JSON_REQUIRED", "Send application/json.");
  const reader = request.body?.getReader();
  if (!reader) fail(400, "MISSING_BODY", "A request body is required.");
  const decoder = new TextDecoder();
  let source = "", size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.length;
    if (size > 64_000) {
      await reader.cancel();
      fail(413, "BODY_TOO_LARGE", "Request body exceeds the limit.");
    }
    source += decoder.decode(next.value, {stream:true});
  }
  let value: unknown;
  try { value = JSON.parse(source + decoder.decode()); }
  catch { fail(400, "INVALID_JSON", "Send a valid JSON value."); }
  return parse(schema, value);
}
