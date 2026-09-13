declare module "*.open-next/worker.js" {
  const handler: { fetch: ExportedHandlerFetchHandler<any> };
  export default handler;
  export const DOQueueHandler: any;
}
