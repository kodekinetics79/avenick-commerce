import { notFound } from "next/navigation";
import { ZatcaError } from "@avenick/database";

/** A missing invoice and another supplier's one are the same page: not found. */
export async function orNotFound<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof ZatcaError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
}
