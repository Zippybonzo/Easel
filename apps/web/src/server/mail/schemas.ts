import { z } from "zod";

/** Request bodies shared by the send, draft and schedule routes. */

export const personSchema = z.object({
  address: z.string().min(1).max(254),
  name: z.string().max(200).nullish(),
});

export const attachmentRefSchema = z.object({
  fileId: z.string().min(1).max(40),
  name: z.string().max(200),
  size: z.number().nonnegative(),
  type: z.string().max(120),
});

export const draftSchema = z.object({
  accountId: z.string().max(40).nullish(),
  threadId: z.string().max(40).nullish(),
  replyToMessageId: z.string().max(40).nullish(),
  to: z.array(personSchema).max(50),
  cc: z.array(personSchema).max(50),
  bcc: z.array(personSchema).max(50),
  subject: z.string().max(300),
  blocks: z.array(z.any()).max(2000),
  attachments: z.array(attachmentRefSchema).max(20).optional(),
});
