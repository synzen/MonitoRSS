import type { FastifyInstance } from "fastify";
import { requireAuthHook } from "../../infra/auth";
import { withExceptionFilter } from "../../shared/filters/exception-filter";
import {
  handleGetProductsHandler,
  handlePaddleWebhookHandler,
  handleChangePaymentMethodHandler,
  handleUpdatePreviewHandler,
  handleUpdateSubscriptionHandler,
  handleCancelSubscriptionHandler,
  handleResumeSubscriptionHandler,
} from "./supporter-subscriptions.handlers";
import {
  GetProductsQuerySchema,
  UpdatePreviewBodySchema,
} from "./supporter-subscriptions.schemas";
import { UPDATE_PREVIEW_EXCEPTION_ERROR_CODES } from "./supporter-subscriptions.exception-codes";
import premiumFeedPolicy from "../../shared/premium-feed-policy.json";
import { resolvePremiumFeedIntervalSeconds } from "../../shared/utils/premium-feed-rates";

export async function supporterSubscriptionsRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get("/premium-feed-policy", async (request) => {
    const config = request.container.config;
    const providerMinimumIntervalSeconds = config.BACKEND_API_PREMIUM_FEEDS_MIN_REFRESH_RATE_SECONDS;
    return {
      data: {
        ...premiumFeedPolicy,
        providerMinimumIntervalSeconds,
        freeMinimumIntervalSeconds: resolvePremiumFeedIntervalSeconds(
          config.BACKEND_API_DEFAULT_REFRESH_RATE_MINUTES * 60,
          providerMinimumIntervalSeconds,
          premiumFeedPolicy.freePersonal.minimumIntervalSeconds,
        ),
        personalMinimumIntervalSeconds: resolvePremiumFeedIntervalSeconds(
          premiumFeedPolicy.paidPlanMinimumIntervalSeconds,
          providerMinimumIntervalSeconds,
          premiumFeedPolicy.personal.minimumIntervalSeconds,
        ),
        workspaceMinimumIntervalSeconds: resolvePremiumFeedIntervalSeconds(
          premiumFeedPolicy.paidPlanMinimumIntervalSeconds,
          providerMinimumIntervalSeconds,
        ),
      },
    };
  });

  app.get("/", {
    schema: {
      querystring: GetProductsQuerySchema,
    },
    handler: handleGetProductsHandler,
  });

  app.get("/change-payment-method", {
    preHandler: [requireAuthHook],
    handler: handleChangePaymentMethodHandler,
  });

  app.post("/update-preview", {
    schema: {
      body: UpdatePreviewBodySchema,
    },
    preHandler: [requireAuthHook],
    handler: withExceptionFilter(
      UPDATE_PREVIEW_EXCEPTION_ERROR_CODES,
      handleUpdatePreviewHandler,
    ),
  });

  app.post("/update", {
    schema: {
      body: UpdatePreviewBodySchema,
    },
    preHandler: [requireAuthHook],
    handler: withExceptionFilter(
      UPDATE_PREVIEW_EXCEPTION_ERROR_CODES,
      handleUpdateSubscriptionHandler,
    ),
  });

  app.get("/cancel", {
    preHandler: [requireAuthHook],
    handler: handleCancelSubscriptionHandler,
  });

  app.get("/resume", {
    preHandler: [requireAuthHook],
    handler: handleResumeSubscriptionHandler,
  });

  app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );

    webhookScope.post("/paddle-webhook", {
      handler: handlePaddleWebhookHandler,
    });
  });
}
