export type RequestBudget =
  | { mode: "unlimited" }
  | {
      mode: "limited";
      key: string;
      limits: Array<{ count: number; windowSeconds: number }>;
    };
