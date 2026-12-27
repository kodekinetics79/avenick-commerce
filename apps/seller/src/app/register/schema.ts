import { z } from "zod";
import { RegisterSellerSchema } from "@avenick/types/schemas";

// Persistence trims these required fields. Validate their stored values so
// whitespace cannot satisfy a minimum length and then disappear on insertion.
// Shared by the public form and HTTP boundary; passwords remain byte-for-byte.
export const SellerRegistrationSchema = RegisterSellerSchema.extend({
  businessNameEn: z.string().trim().pipe(RegisterSellerSchema.shape.businessNameEn),
  businessNameAr: z.preprocess(
    (value) => typeof value === "string" ? value.trim() : value,
    RegisterSellerSchema.shape.businessNameAr,
  ),
  crNumber: z.string().trim().pipe(RegisterSellerSchema.shape.crNumber),
  city: z.string().trim().pipe(RegisterSellerSchema.shape.city),
  firstName: z.string().trim().pipe(RegisterSellerSchema.shape.firstName),
  lastName: z.string().trim().pipe(RegisterSellerSchema.shape.lastName),
});
