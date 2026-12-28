import { listPersonalRfqSellers } from "@avenick/database";
import { redirect } from "next/navigation";

import { PersonalRfqForm } from "./personal-rfq-form";
import { getPersonalRfqActor, getPersonalRfqProductSeed } from "../personal-rfq";

export const dynamic = "force-dynamic";

export default async function NewPersonalRfqPage(props: {
  searchParams: Promise<{ product?: string }>;
}) {
  const actor = await getPersonalRfqActor();
  if (!actor) redirect("/login?callbackUrl=/quotes/new");

  const { product } = await props.searchParams;
  const seed = await getPersonalRfqProductSeed(product);
  const sellers = await listPersonalRfqSellers();
  return <PersonalRfqForm buyerId={actor.userId} product={seed} sellers={sellers} />;
}
