import { z } from 'zod';

export const tetherForwardSchema = z.object({
  protocol: z.string(),
  bind_ip: z.string(),
  port: z.number().int(),
  public: z.boolean(),
});
export type TetherForward = z.infer<typeof tetherForwardSchema>;

export const tetherNodeSchema = z.object({
  uuid: z.string().min(1),
  name: z.string(),
  public_host: z.string(),
  node_id: z.string(),
  configured: z.boolean(),
  address: z.string(),
  bind: z.string(),
  pending_apply: z.boolean(),
  applied_at: z.string().nullable(),
  bundle_issued_at: z.string().nullable(),
  protocols: z.array(z.string()),
  reserved_ports: z.array(z.number().int()),
  live: z.record(z.string(), z.unknown()).nullable(),
  supports_proxies: z.boolean(),
});
export type TetherNode = z.infer<typeof tetherNodeSchema>;

export const tetherLinkSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  forwards: z.array(tetherForwardSchema),
});
export type TetherLink = z.infer<typeof tetherLinkSchema>;

export const tetherAuthoritySchema = z.object({
  cert_pem: z.string(),
  created: z.string(),
});

export const tetherOverviewSchema = z.object({
  authority: tetherAuthoritySchema.nullable(),
  nodes: z.array(tetherNodeSchema),
  links: z.array(tetherLinkSchema),
  protocols: z.array(z.string()),
});
export type TetherOverview = z.infer<typeof tetherOverviewSchema>;

export const tetherBundleSchema = z.object({
  node_id: z.string(),
  ca_pem: z.string(),
  cert_pem: z.string(),
  key_pem: z.string(),
  yaml: z.string(),
  ca_path: z.string(),
  cert_path: z.string(),
  key_path: z.string(),
});
export type TetherBundle = z.infer<typeof tetherBundleSchema>;

export const tetherViaRoutesSchema = z.object({
  routes: z.array(
    z.object({
      entry_node: z.string(),
      host: z.string(),
      port: z.number().int(),
      protocol: z.string(),
    }),
  ),
});
export type TetherViaRoute = z.infer<typeof tetherViaRoutesSchema>['routes'][number];
