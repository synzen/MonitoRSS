import { useQuery } from "@tanstack/react-query";
import { array, object, string } from "yup";
import fetchRest from "../../../utils/fetchRest";

const hintSchema = object({
  name: string().required(),
  keywords: array(string().required()).required(),
  hosts: array(string().required()).required(),
  postPathPrefixes: array(string().required()).optional(),
  postPathContains: array(string().required()).optional(),
  description: string().required(),
  example: string().url().required(),
}).required();
const responseSchema = object({
  result: object({ hints: array(hintSchema).required() }).required(),
}).required();

export type DiscoveryHint = {
  name: string;
  keywords: string[];
  hosts: string[];
  postPathPrefixes?: string[];
  postPathContains?: string[];
  description: string;
  example: string;
};

export function useDiscoveryHints() {
  const query = useQuery({
    queryKey: ["discovery-hints"],
    queryFn: () =>
      fetchRest("/api/v1/curated-feeds/discovery-hints", {
        validateSchema: responseSchema,
      }) as Promise<{ result: { hints: DiscoveryHint[] } }>,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return query.data?.result.hints ?? [];
}
