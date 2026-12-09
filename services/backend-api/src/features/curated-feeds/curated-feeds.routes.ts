import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import {
  getCuratedFeedsHandler,
  previewCuratedFeedHandler,
} from "./curated-feeds.handlers";
import {
  GetCuratedFeedsQuerySchema,
  PreviewCuratedFeedParamsSchema,
  type GetCuratedFeedsQuery,
  type PreviewCuratedFeedParams,
} from "./curated-feeds.schemas";
import { requireAuthHook } from "../../infra/auth";

export async function curatedFeedsRoutes(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, { global: false });

  app.get("/discovery-hints", {
    preHandler: [requireAuthHook],
    handler: async (request, reply) => {
      const hints =
        await request.container.feedFetcherApiService.getDiscoveryHints();
      return reply.send({ result: { hints } });
    },
  });

  app.get<{ Querystring: GetCuratedFeedsQuery }>("/", {
    preHandler: [requireAuthHook],
    schema: { querystring: GetCuratedFeedsQuerySchema },
    config: {
      rateLimit: {
        max: 60,
        timeWindow: "1 minute",
        allowList: (request) => {
          const { q, category } = request.query as GetCuratedFeedsQuery;
          return !!category && !q;
        },
      },
    },
    handler: getCuratedFeedsHandler,
  });

  app.post<{ Params: PreviewCuratedFeedParams }>("/:id/preview", {
    preHandler: [requireAuthHook],
    schema: { params: PreviewCuratedFeedParamsSchema },
    config: {
      rateLimit: {
        max: 60,
        timeWindow: "1 minute",
      },
    },
    handler: previewCuratedFeedHandler,
  });
}
