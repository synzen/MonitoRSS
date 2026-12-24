import { z } from "zod";

export const RequestBudgetSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("unlimited") }),
  z.object({
    mode: z.literal("limited"),
    key: z.string().min(1).max(256),
    limits: z
      .array(
        z.object({
          count: z.number().int().positive(),
          windowSeconds: z.number().int().positive().max(86400),
        }),
      )
      .min(1)
      .max(8),
  }),
]);

export type RequestBudget = z.infer<typeof RequestBudgetSchema>;
