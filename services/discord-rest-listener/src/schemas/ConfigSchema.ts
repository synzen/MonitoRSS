import * as z from 'zod'

export const ConfigSchema = z.object({
  token: z.string(),
  databaseURI: z.string(),
  maxRequestsPerSecond: z.number(),
  rabbitmqUri: z.string(),
  discordClientId: z.string(),
  exitOnGlobalBlock: z.boolean().default(false),
  rejectJobsAfterDurationMs: z.number().optional(),
  monitoredChannelIds: z.array(z.string()).optional(),
  otlp: z.object({
    endpoint: z.string().optional(),
    headers: z.string().optional(),
    service: z.string().optional(),
  }).optional(),
})

export type ConfigType = z.infer<typeof ConfigSchema>
