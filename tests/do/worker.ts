export { PageDocument, WorkspacePresence } from "../../src/server/durable-objects";
export { MailStream } from "../../src/server/durable-objects/mail-stream";

export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const url = new URL(request.url);
    const pageId = url.searchParams.get("pageId") ?? "page-1";
    const stub = env.PAGE_DOC.get(env.PAGE_DOC.idFromName(pageId));
    return stub.fetch(request);
  },
};
