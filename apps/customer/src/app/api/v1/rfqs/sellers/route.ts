import { BUYER_ROLES } from "../../_lib/principal";
import { PersonalRfqSellersSchema } from "@avenick/contracts";
import { listPersonalRfqSellers } from "@avenick/database";
import { route } from "../../_lib/handler";
import { V1_RATE_LIMITS } from "../../_lib/rate-limit";

/** Public marketplace identities only; never company supplier-directory rows. */
export const GET = route({
  route: "/api/v1/rfqs/sellers", auth: "required",
  roles: BUYER_ROLES, allowBearer: true,
  response: PersonalRfqSellersSchema,
  rateLimit: { rule: V1_RATE_LIMITS.accountRead },
  handle: async () => ({ data: await listPersonalRfqSellers() }),
});
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
